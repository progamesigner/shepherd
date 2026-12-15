"""Count maintained runtime source once and measure a fresh, isolated installation."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
totals = {"Shepherd": [0, 0], "Project changes and history": [0, 0]}
for folder in ["mods", "shared", "bin", "libexec", "opencode", "install.sh"]:
    base = root / folder
    for path in [base] if base.is_file() else base.rglob("*"):
        rel = path.relative_to(root)
        if path.is_symlink() or not path.is_file() or "test" in rel.parts or ".cache" in rel.parts:
            continue
        if path.suffix not in (".js", ".cjs", ".sh", ""):
            continue
        third = rel.parts[:2] == ("mods", "shepherd-project") and rel.parts[2] in ("changes", "history")
        counts = totals["Project changes and history" if third else "Shepherd"]
        counts[0] += len(path.read_bytes().splitlines())
        counts[1] += path.stat().st_size
for name, (lines, size) in totals.items():
    print(name, lines, "lines", size, "bytes")
with tempfile.TemporaryDirectory() as home:
    env = dict(HOME=home, SHEPHERD_TARGET=home, PATH=os.environ["PATH"])
    subprocess.run(["sh", root / "install.sh"], env=env, check=True, stdout=subprocess.DEVNULL)
    print("Installed bytes", sum(p.stat().st_size for p in Path(home).rglob("*") if p.is_file()))
