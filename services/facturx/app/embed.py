"""Embed the CII XML into the base PDF/A-3b to produce a Factur-X file.

Thin wrapper over the `factur-x` library (Akretion). The library writes the
Factur-X XMP metadata, sets the `/AFRelationship`, and copies the base PDF's
`/OutputIntents` + `/ID` so the result stays PDF/A-3b. It does NOT convert a
non-PDF/A input to PDF/A — that is the base render's job (`app.render`).

Locked decisions (03-CONTEXT): profile EN16931 (Comfort), AFRelationship must be
`Alternative` (the lib defaults to `Data`), flavor `factur-x`.
"""

from __future__ import annotations

from io import BytesIO

from pypdf import PdfReader, PdfWriter

from app.schematron import xml_check_schematron


def _without_base_xmp(base_pdfa: bytes) -> bytes:
    """Return `base_pdfa` without its catalog `/Metadata` entry.

    factur-x 7 replaces an existing XMP stream in place, and on some WeasyPrint
    files the old stream is still written under the same object number: veraPDF
    then reads a metadata stream it cannot parse (ISO 19005-3 6.6.2.1 / 6.6.4).
    Without a base XMP, the library adds its Factur-X XMP as a fresh object.
    """
    writer = PdfWriter(clone_from=PdfReader(BytesIO(base_pdfa)))
    if "/Metadata" not in writer._root_object:
        return base_pdfa
    del writer._root_object["/Metadata"]
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def embed_facturx(base_pdfa: bytes, cii_xml: bytes) -> bytes:
    """Embed `cii_xml` into `base_pdfa` and return the Factur-X PDF/A-3b bytes.

    The CII must pass the EN16931 schematron (`app.schematron`, raises on a business
    rule violation) and the library's XSD check (`check_xsd=True`) before a file is
    produced: a structural gate ahead of veraPDF. The library's own schematron check
    stays off: since factur-x 6 it needs an external Saxon server and silently skips
    the rules without one.
    """
    from facturx import generate_from_binary  # lazy: heavy import, container-only

    xml_check_schematron(cii_xml)
    return generate_from_binary(
        _without_base_xmp(base_pdfa),
        cii_xml,
        flavor="factur-x",
        level="en16931",
        afrelationship="Alternative",
        check_xsd=True,
        check_schematron=False,
    )
