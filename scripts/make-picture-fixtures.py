"""Fixtures with pictures a viewer can lose (#157).

python3 scripts/make-picture-fixtures.py

Writes fixtures/viewer-regressions/odd-pictures.pptx and .docx. Requires
python-pptx, python-docx and Pillow. In the deck: a JPEG named .jfif, a
PNG named .dat, a TIFF, a picture put into a picture placeholder (no place
of its own) and a master whose background picture comes from the theme.
In the document: a PNG and a TIFF.
"""

import io
import re
import zipfile

from docx import Document
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.util import Inches

OUT = "fixtures/viewer-regressions/odd-pictures"


def picture(kind, colour):
    img = Image.new("RGB", (120, 80), colour)
    ImageDraw.Draw(img).ellipse((30, 10, 90, 70), fill="white")
    out = io.BytesIO()
    options = {"compression": "tiff_lzw"} if kind == "TIFF" else {}
    img.save(out, kind, **options)
    return out.getvalue()


def rewrite(data, path, change):
    """Copy a package with fixed dates, passing each part through `change`."""
    with zipfile.ZipFile(io.BytesIO(data)) as old:
        parts = change({i.filename: old.read(i) for i in old.infolist()})
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as new:
        for name, body in parts.items():
            new.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), body,
                         zipfile.ZIP_DEFLATED)


def plain(parts):
    """No thumbnail, printer settings or names."""
    core = parts["docProps/core.xml"].decode()
    core = re.sub(r"(<cp:lastModifiedBy>|<dc:creator>)[^<]*", r"\1", core)
    parts["docProps/core.xml"] = core.encode()
    return parts


def deck():
    prs = Presentation()
    first = prs.slides.add_slide(prs.slide_layouts[6])
    looks = [("JPEG", "#1f6f54"), ("PNG", "#a3412c"), ("TIFF", "#2f4b8f")]
    for i, (kind, colour) in enumerate(looks):
        first.shapes.add_picture(io.BytesIO(picture(kind, colour)),
                                 Inches(0.5 + i * 3.1), Inches(2.5), Inches(2.7))
    second = prs.slides.add_slide(prs.slide_layouts[8])
    second.shapes.title.text = "In its placeholder"
    second.placeholders[1].insert_picture(io.BytesIO(picture("PNG", "#7a4f9a")))
    raw = io.BytesIO()
    prs.save(raw)

    def change(parts):
        plain(parts)
        rels = "ppt/slides/_rels/slide1.xml.rels"
        for old, new in ((".jpg", ".jfif"), (".png", ".dat")):
            text = parts[rels].decode()
            name = re.search(r"media/(image\d+)" + re.escape(old), text).group(1)
            parts[f"ppt/media/{name}{new}"] = parts.pop(f"ppt/media/{name}{old}")
            parts[rels] = text.replace(name + old, name + new).encode()
        types = parts["[Content_Types].xml"].decode()
        parts["[Content_Types].xml"] = types.replace(
            '<Default Extension="xml"',
            '<Default Extension="jfif" ContentType="image/jpeg"/>'
            '<Default Extension="dat" ContentType="image/png"/>'
            '<Default Extension="xml"', 1).encode()
        # The theme's third background is a picture; the master uses it.
        theme = parts["ppt/theme/theme1.xml"].decode()
        head, tail = theme.split("<a:bgFillStyleLst>")
        fills, rest = tail.split("</a:bgFillStyleLst>")
        cut = fills.rindex("<a:gradFill")
        blip = ('<a:blipFill xmlns:r="http://schemas.openxmlformats.org/'
                'officeDocument/2006/relationships"><a:blip r:embed="rId1"/>'
                "<a:stretch><a:fillRect/></a:stretch></a:blipFill>")
        parts["ppt/theme/theme1.xml"] = (
            f"{head}<a:bgFillStyleLst>{fills[:cut]}{blip}"
            f"</a:bgFillStyleLst>{rest}").encode()
        parts["ppt/media/paper.png"] = picture("PNG", "#efe3c8")
        parts["ppt/theme/_rels/theme1.xml.rels"] = (
            b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            b'<Relationships xmlns="http://schemas.openxmlformats.org/package/'
            b'2006/relationships"><Relationship Id="rId1" Type="http://schemas.'
            b"openxmlformats.org/officeDocument/2006/relationships/image\" "
            b'Target="../media/paper.png"/></Relationships>')
        master = "ppt/slideMasters/slideMaster1.xml"
        text, n = re.subn(r'<p:bgRef idx="\d+">', '<p:bgRef idx="1003">',
                          parts[master].decode())
        assert n == 1
        parts[master] = text.encode()
        return parts

    rewrite(raw.getvalue(), OUT + ".pptx", change)


def document():
    doc = Document()
    doc.add_paragraph("A PNG, then a TIFF.")
    doc.add_picture(io.BytesIO(picture("PNG", "#1f6f54")))
    doc.add_picture(io.BytesIO(picture("TIFF", "#2f4b8f")))
    raw = io.BytesIO()
    doc.save(raw)
    rewrite(raw.getvalue(), OUT + ".docx", plain)


deck()
document()
