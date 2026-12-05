"""Signed and tampered PDFs for the signature check (#91).

Usage: python3 scripts/make-signature-check-fixtures.py
Needs pyHanko (it brings cryptography and asn1crypto). Writes
fixtures/signed/check-*.pdf.

Each file is one case the check must answer, and pyHanko must agree:

  check-ecdsa.pdf          signed with an ECDSA P-256 key        not changed
  check-pss.pdf            signed with RSA-PSS                   not changed
  check-timestamped.pdf    signature with an RFC 3161 timestamp  not changed
  check-doc-timestamp.pdf  signed, then a document timestamp     both kept
  check-twice.pdf          signed, then signed again             first: more added
  check-annotation.pdf     signed, then a comment added          more added (comments)
  check-content.pdf        signed, then the page drawn over      more added (other)
  check-redefined.pdf      signed, then its page text replaced   more added (other)
  check-byte.pdf           one byte of the signed bytes changed  changed
  check-signature.pdf      one byte of the RSA signature changed changed
  check-wrapped.pdf        byte range pointed around new bytes   can't check
  check-empty.pdf          a signature field with empty Contents can't check

The tampered ones start from fixtures/signed/signed.pdf. The signers and
the time authority are throwaway certificates made on each run and not
kept, so the files differ from run to run. Never trust them.
"""
import datetime
import io
import os
import re

from asn1crypto import keys as asn1_keys
from asn1crypto import x509 as asn1_x509
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
from pyhanko.pdf_utils import generic
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.sign import signers
from pyhanko.sign.timestamps.dummy_client import DummyTimeStamper
from pyhanko_certvalidator.registry import SimpleCertificateStore

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "fixtures", "signed")
BASE = os.path.join(OUT, "signed.pdf")
START = datetime.datetime(2025, 1, 1, tzinfo=datetime.timezone.utc)
SIGNED_AT = datetime.datetime(2026, 12, 1, 9, 30, tzinfo=datetime.timezone.utc)


def certificate(common_name, key, time_stamping=False):
    name = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, common_name),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Paperwren Tests"),
        ]
    )
    builder = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(START)
        .not_valid_after(START + datetime.timedelta(days=365 * 20))
    )
    if time_stamping:
        builder = builder.add_extension(
            x509.ExtendedKeyUsage([ExtendedKeyUsageOID.TIME_STAMPING]), critical=True
        )
    cert = builder.sign(key, hashes.SHA256())
    return asn1_x509.Certificate.load(cert.public_bytes(serialization.Encoding.DER))


def private(key):
    return asn1_keys.PrivateKeyInfo.load(
        key.private_bytes(
            serialization.Encoding.DER,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )


def signer(common_name, key, **options):
    return signers.SimpleSigner(
        signing_cert=certificate(common_name, key),
        signing_key=private(key),
        cert_registry=SimpleCertificateStore(),
        **options,
    )


def sign(data, who, field="Signature1", timestamper=None):
    out = io.BytesIO()
    signers.sign_pdf(
        IncrementalPdfFileWriter(io.BytesIO(data)),
        signers.PdfSignatureMetadata(
            field_name=field, reason="Testing the check", location="Lahore"
        ),
        signer=who,
        timestamper=timestamper,
        output=out,
    )
    return out.getvalue()


def update(data, change):
    """Append one incremental update made by `change(writer, page)`."""
    writer = IncrementalPdfFileWriter(io.BytesIO(data))
    page_ref = writer.root["/Pages"]["/Kids"].raw_get(0)
    change(writer, page_ref)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def add_comment(writer, page_ref):
    page = page_ref.get_object()
    note = writer.add_object(
        generic.DictionaryObject(
            {
                generic.NameObject("/Type"): generic.NameObject("/Annot"),
                generic.NameObject("/Subtype"): generic.NameObject("/Text"),
                generic.NameObject("/Rect"): generic.ArrayObject(
                    [generic.NumberObject(n) for n in (50, 50, 70, 70)]
                ),
                generic.NameObject("/Contents"): generic.TextStringObject(
                    "Added after signing"
                ),
            }
        )
    )
    annots = page.get("/Annots")
    if annots is None:
        page[generic.NameObject("/Annots")] = generic.ArrayObject([note])
        writer.update_container(page)
    else:
        annots.append(note)
        writer.update_container(annots)


def draw_over(writer, page_ref):
    page = page_ref.get_object()
    patch = writer.add_object(
        generic.StreamObject(stream_data=b"0 0 1 rg 40 40 300 120 re f\n")
    )
    contents = page.raw_get("/Contents")
    page[generic.NameObject("/Contents")] = generic.ArrayObject([contents, patch])
    writer.update_container(page)


def redefine_page_text(data):
    """The incremental saving attack: a later revision gives the signed
    page's content stream (same object number) new text."""
    ref = re.search(rb"/Contents (\d+) 0 R", data)
    number = int(ref.group(1))
    text = b"BT /F1 24 Tf 72 720 Td (Changed after signing) Tj ET\n"
    obj = b"%d 0 obj\n<< /Length %d >>\nstream\n%sendstream\nendobj\n" % (
        number,
        len(text),
        text,
    )
    prev = int(re.findall(rb"startxref\s+(\d+)", data)[-1])
    root = re.findall(rb"/Root\s+(\d+ \d+ R)", data)[-1]
    size = max(int(n) for n in re.findall(rb"/Size\s+(\d+)", data))
    body = data + obj
    xref_at = len(body)
    return body + (
        b"xref\n%d 1\n%010d 00000 n \n" % (number, len(data))
        + b"trailer\n<< /Size %d /Root %s /Prev %d >>\n" % (size, root, prev)
        + b"startxref\n%d\n%%%%EOF\n" % xref_at
    )


def byte_range(data):
    match = re.search(rb"/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]", data)
    return [int(n) for n in match.groups()]


def flip_signed_byte(data):
    """Change one digit of the text a page shows ("page 3 of 3" becomes
    "page 8 of 3"): inside the signed bytes, same length, still readable."""
    out = bytearray(data)
    at = data.index(b"test page 3 of 3") + len(b"test page ")
    out[at] = ord("8")
    return bytes(out)


def flip_signature_byte(data):
    """Change a hex digit near the end of the CMS: the RSA signature value,
    which this base has last (no unsigned attributes)."""
    _, a, b, _ = byte_range(data)
    hex_text = data[a + 1 : b - 1]
    der = bytes.fromhex(hex_text.decode())
    end = 4 + int.from_bytes(der[2:4], "big") if der[1] == 0x82 else len(der.rstrip(b"\0"))
    at = a + 1 + (end - 8) * 2
    out = bytearray(data)
    out[at] = ord("0") if data[at] != ord("0") else ord("1")
    return bytes(out)


def wrap(data):
    """Signature wrapping: a later copy of the signature dictionary names a
    byte range whose gap holds new bytes as well as the signature, and
    whose second part is a copy of the original second part."""
    _, a, b, length = byte_range(data)
    end = b + length
    extra = b"\n% bytes added inside the gap\n"
    body = data[:b] + extra + data[b:end]
    head = data.rfind(b" 0 obj", 0, a)
    start = data.rfind(b"\n", 0, head) + 1
    stop = data.index(b"endobj", b) + len(b"endobj")
    obj_number = int(data[start:head])
    original = data[start:b] + data[b:stop]
    old = re.search(rb"/ByteRange\s*\[[^\]]*\]", original).group(0)
    new = b"/ByteRange [0 %d %d %d]" % (a, b + len(extra), length)
    sig = original.replace(old, new.ljust(len(old)))
    prev = int(re.findall(rb"startxref\s+(\d+)", data)[-1]) + len(extra)
    root = re.findall(rb"/Root\s+(\d+ \d+ R)", data)[-1]
    size = max(int(n) for n in re.findall(rb"/Size\s+(\d+)", data))
    offset = len(body) + 1
    tail = (
        b"\n" + sig + b"\n"
        + b"xref\n%d 1\n%010d 00000 n \n" % (obj_number, offset)
        + b"trailer\n<< /Size %d /Root %s /Prev %d >>\n" % (size, root, prev)
    )
    xref_at = len(body) + tail.index(b"xref")
    return body + tail + b"startxref\n%d\n%%%%EOF\n" % xref_at


def empty_signature(data):
    """A "universal signature forgery": a filled signature field whose
    signature has no bytes, but names a signer."""

    def change(writer, page_ref):
        sig = writer.add_object(
            generic.DictionaryObject(
                {
                    generic.NameObject("/Type"): generic.NameObject("/Sig"),
                    generic.NameObject("/Filter"): generic.NameObject("/Adobe.PPKLite"),
                    generic.NameObject("/SubFilter"): generic.NameObject(
                        "/adbe.pkcs7.detached"
                    ),
                    generic.NameObject("/Name"): generic.TextStringObject("Forged Name"),
                    generic.NameObject("/Contents"): generic.ByteStringObject(b""),
                    generic.NameObject("/ByteRange"): generic.ArrayObject(
                        [generic.NumberObject(0)] * 4
                    ),
                }
            )
        )
        page = page_ref.get_object()
        widget = writer.add_object(
            generic.DictionaryObject(
                {
                    generic.NameObject("/Type"): generic.NameObject("/Annot"),
                    generic.NameObject("/Subtype"): generic.NameObject("/Widget"),
                    generic.NameObject("/FT"): generic.NameObject("/Sig"),
                    generic.NameObject("/T"): generic.TextStringObject("Forged"),
                    generic.NameObject("/V"): sig,
                    generic.NameObject("/Rect"): generic.ArrayObject(
                        [generic.NumberObject(0)] * 4
                    ),
                    generic.NameObject("/P"): page_ref,
                }
            )
        )
        form = writer.root["/AcroForm"]
        form["/Fields"].append(widget)
        writer.update_container(form["/Fields"])
        annots = page.get("/Annots")
        if annots is None:
            page[generic.NameObject("/Annots")] = generic.ArrayObject([widget])
            writer.update_container(page)
        else:
            annots.append(widget)
            writer.update_container(annots)

    return update(data, change)


def doc_timestamp(data, timestamper):
    out = io.BytesIO()
    signers.PdfTimeStamper(timestamper).timestamp_pdf(
        IncrementalPdfFileWriter(io.BytesIO(data)), "sha256", output=out
    )
    return out.getvalue()


def main():
    with open(BASE, "rb") as f:
        base = f.read()
    rsa_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ec_key = ec.generate_private_key(ec.SECP256R1())
    tsa_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    tsa = DummyTimeStamper(
        tsa_cert=certificate("Paperwren Test Time Authority", tsa_key, True),
        tsa_key=private(tsa_key),
        fixed_dt=SIGNED_AT,
    )
    second = signer("Paperwren Second Signer", rsa.generate_private_key(65537, 2048))
    unsigned = strip_signature(base)

    outputs = {
        "check-ecdsa.pdf": sign(unsigned, signer("Paperwren ECDSA Signer", ec_key)),
        "check-pss.pdf": sign(
            unsigned, signer("Paperwren PSS Signer", rsa_key, prefer_pss=True)
        ),
        "check-timestamped.pdf": sign(
            unsigned, signer("Paperwren Test Signer", rsa_key), timestamper=tsa
        ),
        "check-doc-timestamp.pdf": doc_timestamp(base, tsa),
        "check-twice.pdf": sign(base, second, field="Signature2"),
        "check-annotation.pdf": update(base, add_comment),
        "check-content.pdf": update(base, draw_over),
        "check-redefined.pdf": redefine_page_text(base),
        "check-byte.pdf": flip_signed_byte(base),
        "check-signature.pdf": flip_signature_byte(base),
        "check-wrapped.pdf": wrap(base),
        "check-empty.pdf": empty_signature(base),
    }
    for name, data in outputs.items():
        with open(os.path.join(OUT, name), "wb") as f:
            f.write(data)
        print(f"wrote fixtures/signed/{name} ({len(data)} bytes)")


def strip_signature(data):
    """The unsigned revision under signed.pdf's signature: everything up
    to the %%EOF before the signature dictionary."""
    _, a, _, _ = byte_range(data)
    end = data.rfind(b"%%EOF", 0, a)
    return data[: data.index(b"\n", end) + 1]


if __name__ == "__main__":
    main()
