"""EN16931 (and French CTC) schematron validation, run in-process with saxonche.

factur-x >= 6 no longer runs the schematron itself: it posts the XML to an external
Saxon HTTP server and, when none answers, only logs a warning and skips the check.
This module keeps the previous behaviour (factur-x 5.1): the compiled XSLT schematrons
shipped inside the `factur-x` package are executed locally with saxonche, without any
network access (the code lists `FACTUR-X_EN16931_codedb.xml` sit next to the XSLT and
resolve from the stylesheet's own location).

Fail closed: a Saxon error, a timeout, an empty result, an unreadable SVRL report or a
report in which no rule fired raises; it is never treated as "valid".

Threading: SaxonC (GraalVM) aborts the process when it is entered from a thread that did
not initialise it (akretion/pyfrctc#3), and FastAPI runs the build in a thread pool. All
Saxon work therefore runs on ONE dedicated thread. Every Saxon object is created and
released on that thread within one call (no processor or stylesheet cache), errors
included: a Saxon failure is turned into a plain message on that thread, so no traceback
keeps a Saxon object alive for another thread to finalise (that aborts the process too).
The service runs a single uvicorn process (no fork), which this design relies on.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeoutError
from importlib import resources
from typing import Any

from lxml import etree

LEVEL = "en16931"
CHECKS_BY_OPTION: dict[str, tuple[str, ...]] = {
    "base": ("base",),
    "fr-ctc": ("base", "fr-ctc"),
}
SVRL_NAMESPACE = "http://purl.oclc.org/dsdl/svrl"
# Compiling and running one schematron takes well under a few seconds; a call stuck far
# beyond that means Saxon hangs, and the invoice is refused rather than blocking forever.
SCHEMATRON_TIMEOUT_SECONDS = 120
BYTE_ORDER_MARK = "﻿"

_saxon_thread = ThreadPoolExecutor(max_workers=1, thread_name_prefix="saxon")


class SchematronError(Exception):
    """The CII XML violates the schematron, or the schematron could not be evaluated."""


def _stylesheet_path(check_type: str) -> str:
    from facturx.facturx import CII_FR_CTC_schematron, FACTURX_LEVEL2schematron

    relative = FACTURX_LEVEL2schematron[LEVEL] if check_type == "base" else CII_FR_CTC_schematron
    return str(resources.files("facturx").joinpath("xsd_and_schematron", relative))


def _run_saxon(stylesheet_path: str, xml_text: str) -> str:
    from saxonche import PySaxonProcessor  # lazy: native runtime, container-only in production

    with PySaxonProcessor(license=False) as processor:
        executable = processor.new_xslt30_processor().compile_stylesheet(stylesheet_file=stylesheet_path)
        result = executable.transform_to_string(xdm_node=processor.parse_xml(xml_text=xml_text))
        del executable
    return result or ""


def _transform_on_saxon_thread(stylesheet_path: str, xml_text: str) -> tuple[bool, str]:
    """Run on the saxon thread; return (True, report) or (False, error message), never raise."""
    try:
        return True, _run_saxon(stylesheet_path, xml_text)
    except Exception as error:  # noqa: BLE001 - re-raised as SchematronError by the caller
        # The message is built here so the traceback (and the Saxon objects its frames hold)
        # is released on this thread when the except block ends.
        return False, f"{type(error).__name__}: {error}"


def _failed_rules(svrl_report: str, check_type: str) -> list[str]:
    if not svrl_report:
        raise SchematronError(f"Schematron '{check_type}' produced no report")
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    try:
        root = etree.fromstring(svrl_report.encode("utf-8"), parser)
    except etree.XMLSyntaxError as error:
        raise SchematronError(f"Schematron '{check_type}' returned an unreadable SVRL report: {error}") from error
    if root.tag != f"{{{SVRL_NAMESPACE}}}schematron-output" or root.find(f".//{{{SVRL_NAMESPACE}}}fired-rule") is None:
        raise SchematronError(f"Schematron '{check_type}' returned a report in which no rule fired")
    messages = []
    for finding in root.iterfind(f".//{{{SVRL_NAMESPACE}}}failed-assert"):
        messages.append(_describe(finding, check_type))
    for finding in root.iterfind(f".//{{{SVRL_NAMESPACE}}}successful-report"):
        messages.append(_describe(finding, check_type))
    return messages


def _describe(finding: Any, check_type: str) -> str:
    text = finding.find(f"{{{SVRL_NAMESPACE}}}text")
    message = (text.text or "").strip() if text is not None else ""
    location = finding.get("location")
    return f"[{check_type}] {message}" + (f" (location: {location})" if location else "")


def _svrl_report(check_type: str, xml_text: str) -> str:
    future = _saxon_thread.submit(_transform_on_saxon_thread, _stylesheet_path(check_type), xml_text)
    try:
        succeeded, output = future.result(timeout=SCHEMATRON_TIMEOUT_SECONDS)
    except FutureTimeoutError as error:
        raise SchematronError(
            f"Schematron '{check_type}' did not answer within {SCHEMATRON_TIMEOUT_SECONDS} s"
        ) from error
    if not succeeded:
        raise SchematronError(f"Schematron '{check_type}' could not be evaluated: {output}")
    return output


def xml_check_schematron(xml: bytes | str, check_option: str = "base") -> bool:
    """Validate a Factur-X EN16931 CII against the schematron; return True or raise SchematronError.

    `check_option` "base" runs the EN16931 schematron, "fr-ctc" also runs the French CTC
    one, the same options as the `factur-x` library.
    """
    if check_option not in CHECKS_BY_OPTION:
        raise ValueError(f"Unknown schematron check option: {check_option!r}")
    xml_text = (xml.decode("utf-8") if isinstance(xml, bytes) else xml).lstrip(BYTE_ORDER_MARK)
    if not xml_text.strip():
        raise ValueError("The XML to validate is empty")
    if "<!DOCTYPE" in xml_text:
        raise ValueError("The XML to validate must not carry a DOCTYPE")

    errors: list[str] = []
    for check_type in CHECKS_BY_OPTION[check_option]:
        errors.extend(_failed_rules(_svrl_report(check_type, xml_text), check_type))
    if errors:
        numbered = "\n".join(f"{index}. {error}" for index, error in enumerate(errors, start=1))
        raise SchematronError(f"The CII XML is not valid against the schematron ({len(errors)} errors):\n{numbered}")
    return True
