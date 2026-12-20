"""Tạo bản PDF nhẹ để nộp (dưới 30 MB) mà không đụng ảnh gốc.

Cách dùng (cần Python + Pillow, MiKTeX/TeX Live có latexmk):
    python tools/nen-pdf.py
Kết quả: main.pdf ở thư mục báo cáo được thay bằng bản đã nén.
Script chép báo cáo sang thư mục tạm, thu nhỏ ảnh PNG lớn (cạnh dài tối đa
2400 px, lược đồ quan hệ 3600 px) và giảm bảng màu, build ở đó rồi chép PDF về.
Ảnh draw.io gốc (có nhúng nguồn) trong Images/ giữ nguyên.
"""
import os, shutil, subprocess, sys, tempfile
from PIL import Image

src = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
tmp = tempfile.mkdtemp(prefix="sprinthub-nop-")
work = os.path.join(tmp, "report")
shutil.copytree(src, work, ignore=shutil.ignore_patterns("main.pdf", "*.aux", "*.log", "*.fls", "*.fdb_latexmk"))
for d, _, fs in os.walk(os.path.join(work, "Images")):
    for f in fs:
        p = os.path.join(d, f)
        if not f.endswith(".png") or os.path.getsize(p) < 150_000:
            continue
        im = Image.open(p).convert("RGB")
        md = 3600 if "Schema" in f else 2400
        s = min(1, md / max(im.size))
        if s < 1:
            im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
        colors = 64 if ("drawio" in f or "EERD" in f or "seq_" in f) else 256
        im.quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(p, optimize=True)
subprocess.run(["latexmk", "-pdf", "-interaction=nonstopmode", "main.tex"], cwd=work, check=False)
out = os.path.join(work, "main.pdf")
if not os.path.exists(out):
    sys.exit("Build lỗi, xem log trong " + work)
shutil.copy(out, os.path.join(src, "main.pdf"))
print(f"main.pdf: {os.path.getsize(out) / 1e6:.1f} MB")
