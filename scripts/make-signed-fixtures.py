"""Digitally signed PDFs for the copy warnings (#91): one plain, one that
also needs a password to open.

Usage: python3 scripts/make-signed-fixtures.py
Needs pyHanko (it brings cryptography). Writes fixtures/signed/.

The signer is a throwaway self-signed certificate made on each run and
not kept, so the files differ from run to run. The tests only need a
real, intact signature; they never check who signed. The password of
signed-locked.pdf is "wren", as for the other locked fixtures.
"""
import datetime
import io
import os

from asn1crypto import x509 as asn1_x509
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from pyhanko.keys import load_private_key_from_pemder_data
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.pdf_utils.writer import copy_into_new_writer
from pyhanko.sign import signers
from pyhanko_certvalidator.registry import SimpleCertificateStore

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, "..", "fixtures", "sample.pdf")
OUT = os.path.join(HERE, "..", "fixtures", "signed")
PASSWORD = "wren"


def throwaway_signer():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, "Paperwren Test Signer"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Paperwren Tests"),
        ]
    )
    now = datetime.datetime(2025, 1, 1, tzinfo=datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now)
        .not_valid_after(now + datetime.timedelta(days=365 * 20))
        .sign(key, hashes.SHA256())
    )
    key_pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    return signers.SimpleSigner(
        signing_cert=asn1_x509.Certificate.load(
            cert.public_bytes(serialization.Encoding.DER)
        ),
        signing_key=load_private_key_from_pemder_data(key_pem, passphrase=None),
        cert_registry=SimpleCertificateStore(),
    )


def base(password=None):
    """The sample PDF written out again, locked when a password is given."""
    with open(SOURCE, "rb") as f:
        writer = copy_into_new_writer(PdfFileReader(f))
        if password:
            writer.encrypt(password, password)
        out = io.BytesIO()
        writer.write(out)
    return out


def sign(stream, signer, password=None):
    writer = IncrementalPdfFileWriter(stream)
    if password:
        writer.encrypt(password)
    out = io.BytesIO()
    signers.sign_pdf(
        writer,
        signers.PdfSignatureMetadata(field_name="Signature1"),
        signer=signer,
        output=out,
    )
    return out.getvalue()


def main():
    os.makedirs(OUT, exist_ok=True)
    signer = throwaway_signer()
    for name, password in (("signed.pdf", None), ("signed-locked.pdf", PASSWORD)):
        data = sign(base(password), signer, password)
        with open(os.path.join(OUT, name), "wb") as f:
            f.write(data)
        print(f"wrote fixtures/signed/{name} ({len(data)} bytes)")


if __name__ == "__main__":
    main()
