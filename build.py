"""Build the installable .xpi from the source directory."""

import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "draggable-reader-popup"
OUT = ROOT / "draggable-reader-popup.xpi"

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as zf:
    for path in sorted(SRC.rglob("*")):
        if path.is_file():
            zf.write(path, path.relative_to(SRC).as_posix())

print(f"Built {OUT} ({OUT.stat().st_size} bytes)")
