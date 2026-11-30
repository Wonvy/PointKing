"""Measure cold start and idle memory of the Tauri spike app.

Usage: python3 -I scripts/measure.py [runs]

For each run:
  - launch the .app through LaunchServices (`open -n`), like a double-click
  - time until GET /api/ping answers (HTTP service ready)
  - read page_ready_ms from the app (process start -> first page script ran)
  - wait 10 s, then read memory of the main process and of the WebKit
    helper processes that appeared with it
  - quit the app
"""

import json
import os
import subprocess
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, "..", "src-tauri", "target", "release", "bundle", "macos", "PointKing Tauri Spike.app")
PING = "http://127.0.0.1:8790/api/ping"


def ping():
    try:
        with urllib.request.urlopen(PING, timeout=0.2) as r:
            return json.loads(r.read())
    except Exception:
        return None


def webkit_pids():
    out = subprocess.run(["ps", "-axo", "pid=,comm="], capture_output=True, text=True).stdout
    return {int(l.split()[0]) for l in out.splitlines() if "com.apple.WebKit" in l}


def rss_kb(pid):
    out = subprocess.run(["ps", "-o", "rss=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
    return int(out) if out else 0


def footprint_kb(pid):
    """Physical footprint (what Activity Monitor shows as Memory)."""
    try:
        out = subprocess.run(["footprint", "-p", str(pid)], capture_output=True, text=True, timeout=10).stdout
    except Exception:
        return None
    for line in out.splitlines():
        if "phys_footprint:" in line:
            num, unit = line.split("phys_footprint:")[1].split()[:2]
            factor = {"KB": 1, "MB": 1024, "GB": 1024 * 1024, "B": 1 / 1024}.get(unit.upper(), 1)
            return float(num) * factor
    return None


def quit_app(pid):
    subprocess.run(["kill", str(pid)])
    for _ in range(100):
        if ping() is None:
            break
        time.sleep(0.05)
    time.sleep(1.0)


def one_run(i):
    before = webkit_pids()
    t0 = time.time()
    subprocess.Popen(["open", "-n", APP])
    p = None
    while p is None:
        if time.time() - t0 > 30:
            raise SystemExit("app did not answer /api/ping within 30 s")
        time.sleep(0.005)
        p = ping()
    http_ms = (time.time() - t0) * 1000
    pid = p["pid"]
    page_ms = None
    deadline = time.time() + 15
    while time.time() < deadline:
        page_ms = (ping() or {}).get("page_ready_ms")
        if page_ms is not None:
            break
        time.sleep(0.02)
    launch_to_page_ms = (time.time() - t0) * 1000 if page_ms is not None else None
    time.sleep(10)
    helpers = sorted(webkit_pids() - before)
    main_rss = rss_kb(pid)
    main_fp = footprint_kb(pid)
    helper_rss = sum(rss_kb(h) for h in helpers)
    helper_fp = sum(footprint_kb(h) or 0 for h in helpers)
    quit_app(pid)
    row = {
        "run": i,
        "launch_to_http_ms": round(http_ms),
        "process_start_to_page_script_ms": page_ms,
        "launch_to_page_seen_ms": round(launch_to_page_ms) if launch_to_page_ms else None,
        "main_rss_mb": round(main_rss / 1024, 1),
        "main_footprint_mb": round(main_fp / 1024, 1) if main_fp else None,
        "webkit_helpers": len(helpers),
        "helpers_rss_mb": round(helper_rss / 1024, 1),
        "helpers_footprint_mb": round(helper_fp / 1024, 1),
    }
    print(json.dumps(row, ensure_ascii=False), flush=True)
    return row


def main():
    runs = int(sys.argv[1]) if len(sys.argv) > 1 else 5
    if ping() is not None:
        raise SystemExit("something already answers on :8790, quit it first")
    rows = [one_run(i + 1) for i in range(runs)]
    def med(k):
        vals = sorted(r[k] for r in rows if r[k] is not None)
        return vals[len(vals) // 2] if vals else None
    print(json.dumps({"median": {k: med(k) for k in rows[0] if k != "run"}}, ensure_ascii=False))


if __name__ == "__main__":
    main()
