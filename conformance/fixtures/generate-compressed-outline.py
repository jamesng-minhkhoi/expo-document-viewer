#!/usr/bin/env python3
"""Deterministic generator for conformance/fixtures/compressed-outline.pdf.

Produces a valid PDF 1.5 file with:
- FlateDecode page content streams
- All structural objects (/Catalog, /Pages, /Page, /Outlines, outline items,
  and /Action) packed inside a FlateDecode-compressed /Type /ObjStm stream
- A FlateDecode-compressed /Type /XRef cross-reference stream (no classic xref
  table or trailer dictionary)

Uses only the Python standard library (zlib, struct, hashlib).
"""

import hashlib
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = os.path.join(ROOT, "compressed-outline.pdf")

PAGE_W, PAGE_H = 612, 792


def make_page_content(title: str, body: str) -> bytes:
    text_cmds = [
        "q",
        "0.12 0.25 0.45 rg",
        f"40 {PAGE_H - 108} {PAGE_W - 80} 68 re f",
        "1 1 1 rg",
        "BT",
        f"/F1 26 Tf 56 {PAGE_H - 82} Td ({title}) Tj",
        "ET",
        "0 0 0 rg",
        "BT",
        f"/F1 16 Tf 48 {PAGE_H - 160} Td ({body}) Tj",
        "ET",
        "Q",
    ]
    raw = ("\n".join(text_cmds) + "\n").encode("latin1")
    return zlib.compress(raw, level=9)


def build_compressed_pdf() -> bytes:
    # Uncompressed / indirect stream objects (cannot live inside /ObjStm per PDF spec 7.5.7):
    #   1: Font /Helvetica
    #   2..5: Page content streams (FlateDecode)
    #   6: /ObjStm containing objects 7..16
    #   17: /XRef stream covering objects 0..17
    #
    # Objects inside /ObjStm (obj 6):
    #   7: /Catalog (/Pages 8 0 R /Outlines 13 0 R)
    #   8: /Pages (/Kids [9 0 R 10 0 R 11 0 R 12 0 R] /Count 4)
    #   9..12: /Page objects (pages 0..3)
    #   13: /Outlines (/First 14 0 R /Last 16 0 R /Count 4)
    #   14: Outline "Compressed Ch 1" -> page 0 (direct /Dest)
    #   15: Outline "Compressed Ch 2" -> page 2 (via /A GoTo action 18 0 R), child 16
    #   16: Outline "Compressed Sec 2.1" -> page 3 (direct /Dest)
    #   17: Outline "Compressed Ch 3" -> page 3 (direct /Dest)
    #   18: Action << /S /GoTo /D [12 0 R /Fit] >>
    #   19: /ObjStm stream (moved up as obj 6? Keep numbering clean: ObjStm = 6, XRef = 19)

    page_specs = [
        ("Compressed Page 1", "Stored with /XRef and FlateDecode /ObjStm. Index 0."),
        ("Compressed Page 2", "Second page of compressed-outline fixture. Index 1."),
        ("Compressed Page 3", "Target of Compressed Ch 2 (via /A GoTo). Index 2."),
        ("Compressed Page 4", "Target of Compressed Sec 2.1 and Ch 3. Index 3."),
    ]

    uncompressed_objs: dict[int, bytes] = {}
    uncompressed_objs[1] = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"

    for i, (title, body) in enumerate(page_specs):
        comp = make_page_content(title, body)
        obj_num = 2 + i
        uncompressed_objs[obj_num] = (
            f"<< /Length {len(comp)} /Filter /FlateDecode >>\nstream\n".encode("ascii")
            + comp
            + b"\nendstream"
        )

    # Objects stored inside /ObjStm (obj 6)
    stm_items: list[tuple[int, bytes]] = [
        (7, b"<< /Type /Catalog /Pages 8 0 R /Outlines 13 0 R >>"),
        (8, b"<< /Type /Pages /Kids [9 0 R 10 0 R 11 0 R 12 0 R] /Count 4 >>"),
        (
            9,
            b"<< /Type /Page /Parent 8 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents 2 0 R >>",
        ),
        (
            10,
            b"<< /Type /Page /Parent 8 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents 3 0 R >>",
        ),
        (
            11,
            b"<< /Type /Page /Parent 8 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents 4 0 R >>",
        ),
        (
            12,
            b"<< /Type /Page /Parent 8 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 1 0 R >> >> /Contents 5 0 R >>",
        ),
        (13, b"<< /Type /Outlines /First 14 0 R /Last 17 0 R /Count 4 >>"),
        (14, b"<< /Title (Compressed Ch 1) /Parent 13 0 R /Next 15 0 R /Dest [9 0 R /Fit] >>"),
        (
            15,
            b"<< /Title (Compressed Ch 2) /Parent 13 0 R /Prev 14 0 R /Next 17 0 R /First 16 0 R /Last 16 0 R /Count 1 /A 18 0 R >>",
        ),
        (16, b"<< /Title (Compressed Sec 2.1) /Parent 15 0 R /Dest [12 0 R /Fit] >>"),
        (17, b"<< /Title (Compressed Ch 3) /Parent 13 0 R /Prev 15 0 R /Dest [12 0 R /Fit] >>"),
        (18, b"<< /S /GoTo /D [11 0 R /Fit] >>"),
    ]

    body_parts = bytearray()
    header_parts = []
    for obj_num, payload in stm_items:
        header_parts.append(f"{obj_num} {len(body_parts)}")
        body_parts.extend(payload)
        body_parts.append(ord("\n"))

    header_bytes = (" ".join(header_parts) + "\n").encode("ascii")
    objstm_raw = header_bytes + bytes(body_parts)
    objstm_comp = zlib.compress(objstm_raw, level=9)
    uncompressed_objs[6] = (
        f"<< /Type /ObjStm /N {len(stm_items)} /First {len(header_bytes)} /Length {len(objstm_comp)} /Filter /FlateDecode >>\nstream\n".encode(
            "ascii"
        )
        + objstm_comp
        + b"\nendstream"
    )

    # Emit PDF header + uncompressed objects, recording byte offsets.
    buf = bytearray()
    buf.extend(b"%PDF-1.5\n%\xe2\xe3\xcf\xd3\n")

    offsets: dict[int, int] = {}
    for obj_num in [1, 2, 3, 4, 5, 6]:
        offsets[obj_num] = len(buf)
        buf.extend(f"{obj_num} 0 obj\n".encode("ascii"))
        buf.extend(uncompressed_objs[obj_num])
        buf.extend(b"\nendobj\n")

    xref_obj_num = 19
    xref_offset = len(buf)
    size = 20

    # Build /XRef stream with /W [1 4 2]
    stm_index = {obj_num: idx for idx, (obj_num, _) in enumerate(stm_items)}
    xref_entries = bytearray()
    for i in range(size):
        if i == 0:
            xref_entries.extend(struct.pack(">BIH", 0, 0, 65535))
        elif i in offsets:
            xref_entries.extend(struct.pack(">BIH", 1, offsets[i], 0))
        elif i == xref_obj_num:
            xref_entries.extend(struct.pack(">BIH", 1, xref_offset, 0))
        elif i in stm_index:
            xref_entries.extend(struct.pack(">BIH", 2, 6, stm_index[i]))
        else:
            xref_entries.extend(struct.pack(">BIH", 0, 0, 0))

    xref_comp = zlib.compress(bytes(xref_entries), level=9)
    xref_obj = (
        f"{xref_obj_num} 0 obj\n"
        f"<< /Type /XRef /Size {size} /W [1 4 2] /Root 7 0 R /Length {len(xref_comp)} /Filter /FlateDecode >>\n"
        f"stream\n"
    ).encode("ascii") + xref_comp + b"\nendstream\nendobj\n"
    buf.extend(xref_obj)

    buf.extend(f"startxref\n{xref_offset}\n%%EOF\n".encode("ascii"))
    return bytes(buf)


def main() -> None:
    data = build_compressed_pdf()
    with open(OUT_PATH, "wb") as f:
        f.write(data)
    digest = hashlib.sha256(data).hexdigest()
    print(f"Wrote {OUT_PATH} ({len(data)} bytes, sha256={digest})")


if __name__ == "__main__":
    main()
