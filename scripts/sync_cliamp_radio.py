#!/usr/bin/env python3
"""Snapshot the cliamp radio catalogue into public/data/cliamp-radio.json.

Neocities' CSP blocks cross-origin fetch() in the browser, so the radio player
can't read https://radio.cliamp.stream/stations itself. This script runs in CI
before each deploy and saves the same data the cliamp player loads:

  GET /stations -> {"stations": [{id, name, stream, tracks, tracks_url}]}
  GET tracks_url -> {"tracks": [{title, artist, album, duration, url}]}

Like cliamp (external/radio/channels.go), channels with songs come first and
play as playlists; the rest are live streams. On any failure the existing JSON
is left untouched and the script exits 1 (or 0 with --soft), so the site keeps
the last good list and the player falls back to its built-in live stations.

Stdlib only. Usage: python scripts/sync_cliamp_radio.py [--soft] [--out PATH]
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

STATIONS_URL = "https://radio.cliamp.stream/stations"
ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = ROOT / "public" / "data" / "cliamp-radio.json"
MAX_BODY = 16 << 20  # cliamp's own cap for a channel's track list
MAX_TRACKS = 2000  # per channel; keeps the JSON a sensible size
TIMEOUT = 30
USER_AGENT = "tobiasaei.neocities.org radio sync (+https://tobiasaei.neocities.org)"


def get_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        body = resp.read(MAX_BODY + 1)
    if len(body) > MAX_BODY:
        raise ValueError(f"{url}: response larger than {MAX_BODY} bytes")
    return json.loads(body)


def is_http_url(raw) -> bool:
    if not isinstance(raw, str):
        return False
    u = urllib.parse.urlparse(raw)
    return u.scheme in ("http", "https") and bool(u.netloc)


def clean_text(value, limit: int = 200) -> str:
    return str(value or "").strip()[:limit]


def fetch_tracks(url: str) -> list[dict]:
    doc = get_json(url)
    out = []
    for song in (doc.get("tracks") or [])[:MAX_TRACKS]:
        if not isinstance(song, dict) or not is_http_url(song.get("url")):
            continue
        try:
            duration = max(0, round(float(song.get("duration") or 0)))
        except (TypeError, ValueError):
            duration = 0
        out.append({
            "title": clean_text(song.get("title")) or "Untitled",
            "artist": clean_text(song.get("artist")),
            "duration": duration,
            "url": song["url"],
        })
    return out


def build() -> dict:
    doc = get_json(STATIONS_URL)
    songs, live = [], []
    for st in doc.get("stations") or []:
        if not isinstance(st, dict):
            continue
        cid = clean_text(st.get("id"), 60)
        if not cid or not is_http_url(st.get("stream")):
            continue
        channel = {"id": cid, "name": clean_text(st.get("name"), 60) or cid, "stream": st["stream"]}
        tracks_url = st.get("tracks_url")
        if (st.get("tracks") or 0) > 0 and is_http_url(tracks_url):
            try:
                tracks = fetch_tracks(tracks_url)
            except Exception as err:  # one bad channel must not sink the rest
                print(f"warning: {cid}: track list failed ({err}); using its live stream", file=sys.stderr)
                tracks = []
            if tracks:
                channel["tracks"] = tracks
                songs.append(channel)
                continue
        live.append(channel)
    channels = songs + live
    if not channels:
        raise ValueError("the server lists no channels")
    return {"source": STATIONS_URL, "channels": channels}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--soft", action="store_true", help="exit 0 on failure (keep the old file)")
    args = ap.parse_args()
    try:
        data = build()
    except Exception as err:
        print(f"cliamp radio sync failed: {err}; kept the existing file", file=sys.stderr)
        return 0 if args.soft else 1

    # Only bump syncedAt when the catalogue itself changed, so reruns are no-ops.
    old = None
    if args.out.exists():
        try:
            old = json.loads(args.out.read_text(encoding="utf-8"))
        except ValueError:
            old = None
    if old and {k: v for k, v in old.items() if k != "syncedAt"} == data:
        data["syncedAt"] = old.get("syncedAt")
    else:
        data["syncedAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    n_songs = sum(1 for c in data["channels"] if c.get("tracks"))
    n_tracks = sum(len(c.get("tracks", [])) for c in data["channels"])
    print(f"cliamp radio: {len(data['channels'])} channels ({n_songs} playlists, {n_tracks} songs) -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
