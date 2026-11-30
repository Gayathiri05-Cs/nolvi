"""Local EN16931 schematron gate (`app.schematron`), which replaces the factur-x library check.

Since factur-x 6 the library delegates the schematron to an external Saxon server and
skips it silently without one. These tests prove the local gate really evaluates the
rules, never needs the network, fails closed, survives calls from several threads, and
blocks `embed_facturx` before any PDF is produced.
"""

from __future__ import annotations

import socket
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest

from app import schematron
from app.cii import build_cii_xml
from app.embed import embed_facturx
from app.models import InvoicePayload
from app.schematron import SchematronError, xml_check_schematron


def _negative_unit_price_xml(make_payload: Any) -> bytes:
    payload = make_payload("normal_deposit_deduction")
    payload["lines"][1]["quantity"] = "1"
    payload["lines"][1]["unitPrice"] = "-300.00"
    return build_cii_xml(InvoicePayload(**payload))


def test_valid_cii_passes_without_any_network_access(make_payload: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse_network(*_args: Any, **_kwargs: Any) -> None:
        raise AssertionError("the schematron gate must not open a network connection")

    monkeypatch.setattr(socket, "create_connection", refuse_network)
    monkeypatch.setattr(socket.socket, "connect", refuse_network)
    xml = build_cii_xml(InvoicePayload(**make_payload("services")))

    assert xml_check_schematron(xml, check_option="fr-ctc") is True


def test_business_rule_violation_raises_with_the_rule_id(make_payload: Any) -> None:
    with pytest.raises(SchematronError, match="BR-27"):
        xml_check_schematron(_negative_unit_price_xml(make_payload))


def test_embed_refuses_an_invalid_cii_before_producing_a_pdf(make_payload: Any) -> None:
    # The base PDF is never read: the gate runs first.
    with pytest.raises(SchematronError, match="BR-27"):
        embed_facturx(b"", _negative_unit_price_xml(make_payload))


def test_calls_from_several_threads_share_the_single_saxon_thread(make_payload: Any) -> None:
    xml = build_cii_xml(InvoicePayload(**make_payload("normal_multi")))

    with ThreadPoolExecutor(max_workers=4) as callers:
        results = list(callers.map(lambda _: xml_check_schematron(xml), range(8)))

    assert results == [True] * 8


def test_unreadable_svrl_report_fails_closed() -> None:
    with pytest.raises(SchematronError, match="unreadable SVRL"):
        schematron._failed_rules("<not-xml", "base")


def test_empty_saxon_result_fails_closed(make_payload: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    class SilentExecutable:
        def transform_to_string(self, **_kwargs: Any) -> str:
            return ""

    class SilentXslt:
        def compile_stylesheet(self, **_kwargs: Any) -> SilentExecutable:
            return SilentExecutable()

    class SilentProcessor:
        def __init__(self, **_kwargs: Any) -> None:
            pass

        def __enter__(self) -> SilentProcessor:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

        def new_xslt30_processor(self) -> SilentXslt:
            return SilentXslt()

        def parse_xml(self, **_kwargs: Any) -> object:
            return object()

    import saxonche

    monkeypatch.setattr(saxonche, "PySaxonProcessor", SilentProcessor)
    xml = build_cii_xml(InvoicePayload(**make_payload("normal_mono")))

    with pytest.raises(SchematronError, match="no report"):
        xml_check_schematron(xml)


@pytest.mark.parametrize("xml", [b"", "   ", "﻿"])
def test_empty_xml_is_rejected(xml: bytes | str) -> None:
    with pytest.raises(ValueError, match="empty"):
        xml_check_schematron(xml)


def test_unknown_check_option_is_rejected(make_payload: Any) -> None:
    xml = build_cii_xml(InvoicePayload(**make_payload("normal_mono")))

    with pytest.raises(ValueError, match="fr-chorus"):
        xml_check_schematron(xml, check_option="fr-chorus")
