"""Check the tracked installation ZIP against the published extension files."""

import hashlib
import json
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
EXTENSION = ROOT / "extension"
manifest = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))
archive = ROOT / "downloads" / f"vadana-class-plus-{manifest['version']}.zip"
files = {
    file.relative_to(EXTENSION).as_posix(): file
    for file in EXTENSION.rglob("*")
    if file.is_file()
}

with ZipFile(archive) as package:
    names = [entry.filename for entry in package.infolist() if not entry.is_dir()]
    if len(names) != len(set(names)):
        raise SystemExit("Package contains duplicate entries")
    missing = sorted(files.keys() - set(names))
    extra = sorted(set(names) - files.keys())
    if missing or extra:
        raise SystemExit(f"Package files differ. Missing: {missing}. Extra: {extra}")
    for name in sorted(files):
        if package.read(name) != files[name].read_bytes():
            raise SystemExit(f"Package contents differ: {name}")

print(f"{archive.name} matches all {len(files)} extension files.")

page = (ROOT / "index.html").read_text(encoding="utf-8")
checksum = hashlib.sha256(archive.read_bytes()).hexdigest()
if f'href="downloads/{archive.name}"' not in page:
    raise SystemExit("Product page does not link to the current ZIP")
if f'<code class="checksum" dir="ltr">{checksum}</code>' not in page:
    raise SystemExit("Product page SHA-256 does not match the ZIP")
print("Product page download and checksum verified.")
