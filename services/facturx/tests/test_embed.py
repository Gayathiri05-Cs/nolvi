"""XMP of the Factur-X file produced by `embed_facturx`.

factur-x 7.10 writes `rdf:Description` elements without `rdf:about` and a bare `rdf:RDF`, and
veraPDF -f 3b rejects the metadata stream. `embed_facturx` fixes both; these tests check them,
the PDF/A identification, the trailer /ID and that each object is written once.
"""

from __future__ import annotations

import re
from io import BytesIO
from typing import Any

from lxml import etree
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, ByteStringObject, DecodedStreamObject, NameObject

from app.cii import build_cii_xml
from app.embed import embed_facturx
from app.models import InvoicePayload

BASE_ID = bytes(range(16))
RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
BASE_XMP = b'<?xpacket begin="\xef\xbb\xbf"?><x:xmpmeta xmlns:x="adobe:ns:meta/"/><?xpacket end="w"?>'


def _base_pdf_with_xmp() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(595, 842)
    xmp = DecodedStreamObject()
    xmp.set_data(BASE_XMP)
    xmp.update({NameObject("/Type"): NameObject("/Metadata"), NameObject("/Subtype"): NameObject("/XML")})
    writer._root_object[NameObject("/Metadata")] = writer._add_object(xmp.flate_encode())
    writer._ID = ArrayObject([ByteStringObject(BASE_ID), ByteStringObject(BASE_ID)])
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def _embed(make_payload: Any) -> bytes:
    return embed_facturx(_base_pdf_with_xmp(), build_cii_xml(InvoicePayload(**make_payload("depot_paye"))))


def test_every_rdf_description_has_rdf_about(make_payload: Any) -> None:
    xmp = PdfReader(BytesIO(_embed(make_payload))).trailer["/Root"]["/Metadata"].get_object().get_data()
    start, end = xmp.index(b"<x:xmpmeta"), xmp.rindex(b"</x:xmpmeta>") + len(b"</x:xmpmeta>")
    descriptions = list(etree.fromstring(xmp[start:end]).iter(f"{{{RDF}}}Description"))

    assert xmp.startswith('<?xpacket begin="\ufeff"'.encode("utf-8"))
    assert xmp.rstrip().endswith(b'<?xpacket end="w"?>')
    assert len(descriptions) >= 6
    assert all(description.get(f"{{{RDF}}}about") == "" for description in descriptions)


def test_rdf_rdf_repeats_its_namespace_declaration(make_payload: Any) -> None:
    xmp = PdfReader(BytesIO(_embed(make_payload))).trailer["/Root"]["/Metadata"].get_object().get_data()

    assert xmp.count(b"<rdf:RDF") == 1
    assert f'<rdf:RDF xmlns:rdf="{RDF}">'.encode() in xmp


def test_xmp_keeps_the_pdfa_identification_and_factur_x_extension(make_payload: Any) -> None:
    xmp = PdfReader(BytesIO(_embed(make_payload))).trailer["/Root"]["/Metadata"].get_object().get_data()

    assert b"<pdfaid:part>3</pdfaid:part>" in xmp
    assert b"<pdfaid:conformance>B</pdfaid:conformance>" in xmp
    assert b"urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#" in xmp
    assert b"<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>" in xmp


def test_rewrite_keeps_the_trailer_id_and_writes_each_object_once(make_payload: Any) -> None:
    pdf = _embed(make_payload)

    base_id = PdfReader(BytesIO(_base_pdf_with_xmp())).trailer["/ID"]
    assert PdfReader(BytesIO(pdf)).trailer["/ID"] == base_id
    numbers = re.findall(rb"(?m)^(\d+) 0 obj", pdf)
    assert len(numbers) == len(set(numbers))
