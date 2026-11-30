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

from lxml import etree
from pypdf import PdfReader, PdfWriter

from app.schematron import xml_check_schematron

RDF_NAMESPACE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#"
XMPMETA_OPEN = b"<x:xmpmeta"
XMPMETA_CLOSE = b"</x:xmpmeta>"


def _with_rdf_about(facturx_pdf: bytes) -> bytes:
    """Give every `rdf:Description` of the XMP packet the `rdf:about=""` attribute XMP requires.

    factur-x 7.10 builds its XMP with lxml and leaves the attribute out (5.1 used a
    template that had it). veraPDF -f 3b then cannot parse the metadata stream
    (ISO 19005-3 6.6.2.1 and 6.6.4: no PDF/A identification found). Rewriting the
    file through pypdf also writes each object once.
    """
    writer = PdfWriter(clone_from=PdfReader(BytesIO(facturx_pdf)))
    stream = writer._root_object["/Metadata"].get_object()
    packet = stream.get_data()
    start = packet.index(XMPMETA_OPEN)
    end = packet.rindex(XMPMETA_CLOSE) + len(XMPMETA_CLOSE)
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    xmpmeta = etree.fromstring(packet[start:end], parser)
    about = f"{{{RDF_NAMESPACE}}}about"
    for description in xmpmeta.iter(f"{{{RDF_NAMESPACE}}}Description"):
        if description.get(about) is None:
            description.set(about, "")
    stream.set_data(packet[:start] + etree.tostring(xmpmeta, encoding="unicode").encode("utf-8") + packet[end:])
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
    facturx_pdf = generate_from_binary(
        base_pdfa,
        cii_xml,
        flavor="factur-x",
        level="en16931",
        afrelationship="Alternative",
        check_xsd=True,
        check_schematron=False,
    )
    return _with_rdf_about(facturx_pdf)
