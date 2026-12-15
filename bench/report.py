"""Time identical and changing session reports against a local, offline hc."""
import json
import os
from pathlib import Path
import resource
from statistics import median
import subprocess
import sys
import tempfile
import time

root = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
cli = root / "bin/shepherd"
command = [cli, "report"] if cli.exists() else [root / "bin/shepherd-report"]
with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp)
    hc = home / "hc"
    hc.write_text('#!/bin/sh\necho "$@" >> "$HOME/records"\n')
    hc.chmod(0o700)
    (home / ".claude.json").write_text('{"oauthAccount":{"accountUuid":"demo"}}')
    env = dict(PATH=tmp + ":" + os.environ["PATH"], HOME=tmp, HC_TERMINAL_ID="t1")
    for quota in (False, True):
        samples = []
        for n in range(20):
            line = {"model": {"display_name": "Claude" if quota else "Codex"}, "context_window": {"used_percentage": n // 2}}
            if quota:
                line["rate_limits"] = {"five_hour": {"used_percentage": n // 2}}
            start = time.perf_counter()
            subprocess.run(command, input=json.dumps(line).encode(), env=env, check=True)
            samples.append((time.perf_counter() - start) * 1000)
        print("quota" if quota else "session", "median ms", round(median(samples), 2))
    assert len((home / "records").read_text().splitlines()) == 20
    usage = resource.getrusage(resource.RUSAGE_CHILDREN)
    print("child CPU ms", round((usage.ru_utime + usage.ru_stime) * 1000), "max RSS", usage.ru_maxrss)
