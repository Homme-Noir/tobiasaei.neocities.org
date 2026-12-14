"""Fetch Neocities public stats and write JSON for same-origin load on home.html.

Neocities blocks browser fetch() to neocities.org and many third-party proxies (CSP).
GitHub Actions can call the API server-side; we deploy the snapshot with the site.

Behaviour:
- A response is only accepted if it reports success and a whole, non-negative view
  count that is not lower than the current snapshot (Neocities views only go up).
- If Neocities is unavailable or the response is invalid, the existing snapshot is
  kept and the script exits 0 so the deploy still goes ahead. Pass --strict to fail.
- With --only-if-views-changed the file is left alone when the count is unchanged,
  so scheduled runs can skip an unnecessary deploy.
- When running in GitHub Actions, `changed=true|false` is written to GITHUB_OUTPUT.
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "data" / "neocities-site-stats.json"


def log(message: str) -> None:
    print(f"[neocities-stats] {message}", file=sys.stderr)


def set_output(changed: bool) -> None:
    path = os.environ.get("GITHUB_OUTPUT")
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(f"changed={'true' if changed else 'false'}\n")


def is_view_count(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def read_current() -> int | None:
    try:
        data = json.loads(OUT.read_text(encoding="utf-8"))
        views = data["info"]["views"]
        return views if is_view_count(views) else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def fetch_views(site: str) -> int:
    query = urllib.parse.urlencode({"sitename": site})
    req = urllib.request.Request(
        f"https://neocities.org/api/info?{query}",
        headers={"User-Agent": "Mozilla/5.0 (compatible; site-deploy-stats/1.0)"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.load(resp)
    if not isinstance(data, dict) or data.get("result") != "success":
        raise ValueError("API did not report success")
    info = data.get("info")
    views = info.get("views") if isinstance(info, dict) else None
    if not is_view_count(views):
        raise ValueError(f"API returned an invalid view count: {views!r}")
    return views


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Refresh the Neocities visitor snapshot.")
    parser.add_argument("--strict", action="store_true", help="exit 1 instead of keeping the old snapshot on failure")
    parser.add_argument("--only-if-views-changed", action="store_true", help="leave the file alone when the count is unchanged")
    args = parser.parse_args(argv)

    site = os.environ.get("NEOCITIES_SITENAME", "tobiasaei").strip()
    if not site:
        log("ERROR: NEOCITIES_SITENAME is empty")
        set_output(False)
        return 1

    current = read_current()
    try:
        views = fetch_views(site)
        if current is not None and views < current:
            raise ValueError(f"count went down ({current} -> {views}); refusing to replace snapshot")
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, UnicodeDecodeError) as exc:
        log(f"WARNING: {exc}")
        log("Keeping the existing snapshot." if current is not None else "No existing snapshot to keep.")
        set_output(False)
        return 1 if args.strict or current is None else 0

    if args.only_if_views_changed and views == current:
        log(f"View count unchanged ({views}); snapshot left as is.")
        set_output(False)
        return 0

    payload = {
        "result": "success",
        "info": {"views": views, "sitename": site},
        "generated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(f"[neocities-stats] Wrote {OUT.relative_to(ROOT)} views={views}")
    set_output(True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
