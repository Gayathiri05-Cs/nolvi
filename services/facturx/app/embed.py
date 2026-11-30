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
RDF_OPEN_TAG = "<rdf:RDF>"


def _xmp_for_pdfa(facturx_pdf: bytes) -> bytes:
    """Rewrite the XMP packet of factur-x 7.10 into the shape veraPDF's XMP parser accepts.

    factur-x 7.10 builds its XMP with lxml instead of the 5.1 template, and two details
    make veraPDF -f 3b reject the metadata stream (ISO 19005-3 6.6.2.1 and 6.6.4, no
    PDF/A identification found):
    - `rdf:Description` elements lack the `rdf:about=""` attribute XMP requires;
    - `rdf:RDF` carries no attribute at all (the namespace is declared on `x:xmpmeta`),
      and Adobe's XMPCore parser refuses that ("Invalid attributes of rdf:RDF element").
      The `xmlns:rdf` declaration is repeated on `rdf:RDF`, as the 5.1 template did.
    Rewriting the file through pypdf also writes each object once.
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
    serialized = etree.tostring(xmpmeta, encoding="unicode")
    if serialized.count(RDF_OPEN_TAG) != 1:
        raise ValueError("Unexpected XMP from factur-x: expected one bare <rdf:RDF> element")
    serialized = serialized.replace(RDF_OPEN_TAG, f'<rdf:RDF xmlns:rdf="{RDF_NAMESPACE}">')
    stream.set_data(packet[:start] + serialized.encode("utf-8") + packet[end:])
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
    return _xmp_for_pdfa(facturx_pdf)
