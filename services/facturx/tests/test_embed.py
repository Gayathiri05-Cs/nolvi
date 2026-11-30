"""`embed_facturx` against a base PDF that already carries an XMP stream (as WeasyPrint's PDF/A does).

factur-x 7 replaces such a stream in place and, on some files, leaves the old one in the body
under the same object number, which veraPDF cannot parse. The base XMP is dropped first.
"""

from __future__ import annotations

import re
from io import BytesIO
from typing import Any

from pypdf import PdfReader, PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject

from app.cii import build_cii_xml
from app.embed import embed_facturx
from app.models import InvoicePayload

BASE_XMP = b'<?xpacket begin="\xef\xbb\xbf"?><x:xmpmeta xmlns:x="adobe:ns:meta/"/><?xpacket end="w"?>'


def _base_pdf_with_xmp() -> bytes:
    writer = PdfWriter()
    writer.add_blank_page(595, 842)
    xmp = DecodedStreamObject()
    xmp.set_data(BASE_XMP)
    xmp.update({NameObject("/Type"): NameObject("/Metadata"), NameObject("/Subtype"): NameObject("/XML")})
    writer._root_object[NameObject("/Metadata")] = writer._add_object(xmp.flate_encode())
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def test_factur_x_xmp_is_a_single_indirect_object_with_the_pdfa_identification(make_payload: Any) -> None:
    xml = build_cii_xml(InvoicePayload(**make_payload("depot_paye")))

    pdf = embed_facturx(_base_pdf_with_xmp(), xml)

    reference = PdfReader(BytesIO(pdf)).trailer["/Root"].raw_get("/Metadata")
    xmp = reference.get_object().get_data()
    assert b"<pdfaid:part>3</pdfaid:part>" in xmp
    assert b"urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#" in xmp
    definitions = re.findall(rb"(?m)^%d 0 obj" % reference.idnum, pdf)
    assert len(definitions) == 1, f"object {reference.idnum} is written {len(definitions)} times"
