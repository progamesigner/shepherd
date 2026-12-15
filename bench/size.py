"""Count handwritten source once and measure a fresh, isolated installation."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
totals = dict.fromkeys(["Runtime", "Tests", "Benchmarks and examples", "Third-party"], (0, 0))
files = subprocess.check_output(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=root)
for name in set(os.fsdecode(files).split("\0")):
    path = root / name
    if path.is_symlink() or not path.is_file():
        continue
    parts = Path(name).parts
    if path.suffix not in (".js", ".cjs", ".mjs", ".sh", ".py") and parts[0] not in ("bin", "libexec"):
        continue
    if name.startswith(("mods/shepherd-project/changes/", "mods/shepherd-project/history/")):
        group = "Third-party"
    elif "test" in parts or parts[0] == "test-support":
        group = "Tests"
    else:
        group = "Benchmarks and examples" if parts[0] in ("bench", "examples") else "Runtime"
    lines, size = totals[group]
    data = path.read_bytes()
    totals[group] = lines + len(data.splitlines()), size + len(data)
totals["Handwritten"] = tuple(map(sum, zip(*(v for k, v in totals.items() if k != "Third-party"))))
for name, (lines, size) in totals.items():
    print(name, lines, "lines", size, "bytes")
with tempfile.TemporaryDirectory() as home:
    env = dict(HOME=home, SHEPHERD_TARGET=home, PATH=os.environ["PATH"])
    subprocess.run(["sh", root / "install.sh"], env=env, check=True, stdout=subprocess.DEVNULL)
    print("Installed bytes", sum(p.stat().st_size for p in Path(home).rglob("*") if p.is_file()))
