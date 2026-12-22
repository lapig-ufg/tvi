import json
import subprocess
from pathlib import Path

base = Path('/tmp/reservations/base')
overlay = Path('/tmp/reservations/runtime')
for file in sorted(overlay.rglob('*')):
    if not file.is_file():
        continue
    path = file.relative_to(overlay)
    ancestor = base / path
    if not ancestor.exists():
        if path.exists() and path.read_bytes() != file.read_bytes():
            raise RuntimeError(str(path))
        path.write_bytes(file.read_bytes())
        continue
    if path.read_bytes() == ancestor.read_bytes():
        path.write_bytes(file.read_bytes())
        continue
    if path.suffix == '.json':
        original, current, deployed = [json.loads(p.read_text()) for p in (ancestor, path, file)]
        for key, value in deployed.items():
            if original.get(key) != value:
                if key in current and current[key] != value and current[key] != original.get(key):
                    raise RuntimeError(key)
                current[key] = value
        path.write_text(json.dumps(current, ensure_ascii=False, indent=2))
        continue
    if path.name == 'points.js':
        # A reserva em produção usa o identificador de sessão e false na prévia administrativa.
        signature = 'var findPoint = async function('
        for p in (ancestor, path):
            text = p.read_text()
            if text.count(signature) != 1:
                raise RuntimeError(str(p))
            text = text.replace(signature, signature + 'sessionId, ')
            text = text.replace("findPoint(campaign, 'admin',", "findPoint(false, campaign, 'admin',")
            p.write_text(text)
        header, body = path.read_text().split('\n', 1)
        if 'const stacInspection =' not in header:
            raise RuntimeError(str(path))
        path.write_text(body)
    subprocess.run(['git', 'merge-file', str(path), str(ancestor), str(file)], check=True)
    if path.name == 'points.js':
        path.write_text(header + '\n' + path.read_text())
