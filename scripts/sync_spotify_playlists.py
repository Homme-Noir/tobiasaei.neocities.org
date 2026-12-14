"""Sync Spotify playlists into public/data/spotify-playlists.json.

Safety rules:
- The existing JSON is never deleted or emptied. On any failure the script exits 1
  and leaves the file exactly as it was, so the site keeps showing the last good list.
- An empty result from Spotify is treated as a temporary problem, not as "you have no
  playlists"; the existing list is kept.
- Secret values are never printed. Error output names the step that failed and what
  to do about it.
- `syncedAt` only changes for playlists that actually changed, so an unchanged
  library produces an unchanged file (no commit, no deploy).
"""

from __future__ import annotations

import base64
import datetime as dt
import html
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, NoReturn

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUTPUT_PATH = ROOT / "public" / "data" / "spotify-playlists.json"
TOKEN_URL = "https://accounts.spotify.com/api/token"
PLAYLISTS_URL = "https://api.spotify.com/v1/me/playlists?limit=50"
MAX_PAGES = 40  # 2,000 playlists; guards against a pagination loop

PLAYLIST_URL_RE = re.compile(r"^https://open\.spotify\.com/playlist/([A-Za-z0-9]{22})$")
# Spotify's own editorial and algorithmic playlists (Daily Mix, Discover Weekly, ...) use this ID prefix.
SPOTIFY_MADE_ID_PREFIX = "37i9dQZ"

REFRESH_TOKEN_HELP = """\
Spotify rejected the refresh token (invalid_grant). It has been revoked or has expired.
To fix it:
  1. Reauthorise the Spotify app (README: "Generate a refresh token").
  2. Exchange the new code for a fresh refresh_token.
  3. Replace the SPOTIFY_REFRESH_TOKEN secret: Settings > Secrets and variables > Actions.
  4. Re-run the "Sync Spotify Playlists" workflow.
The existing playlist JSON has been left unchanged."""


class SyncError(Exception):
    """A failure that should stop the sync without touching the output file."""


def log(message: str) -> None:
    print(f"[spotify-sync] {message}", file=sys.stderr)


def fail(message: str) -> NoReturn:
    raise SyncError(message)


def required_env(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        fail(f"Missing required environment variable {name}. Add it as a GitHub Actions secret or to your local .env.")
    return value


def safe_url(url: str) -> str:
    """URL without its query string, for logs."""
    return url.split("?", 1)[0]


def request_json(url: str, *, method: str = "GET", headers: dict[str, str] | None = None, body: bytes | None = None) -> dict[str, Any]:
    req = urllib.request.Request(url=url, method=method, data=body)
    for key, value in (headers or {}).items():
        req.add_header(key, value)
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        error_code = ""
        try:
            detail = json.loads(exc.read().decode("utf-8", errors="ignore"))
            error = detail.get("error")
            error_code = error if isinstance(error, str) else (error or {}).get("status", "")
        except (ValueError, AttributeError):
            pass
        if url == TOKEN_URL and error_code == "invalid_grant":
            fail(REFRESH_TOKEN_HELP)
        if url == TOKEN_URL and exc.code in (400, 401):
            fail(f"Spotify token request was refused (HTTP {exc.code}, {error_code or 'no error code'}). "
                 "Check SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET.")
        if exc.code == 429:
            fail(f"Spotify rate limit hit (HTTP 429) for {safe_url(url)}. Try again later.")
        if exc.code >= 500:
            fail(f"Spotify is having problems (HTTP {exc.code}) for {safe_url(url)}. Try again later.")
        fail(f"HTTP {exc.code} for {safe_url(url)}.")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        fail(f"Network error for {safe_url(url)}: {getattr(exc, 'reason', exc)}")

    try:
        payload = json.loads(raw.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        fail(f"Invalid JSON response from {safe_url(url)}")
    if not isinstance(payload, dict):
        fail(f"Expected a JSON object from {safe_url(url)}")
    return payload


def get_access_token(client_id: str, client_secret: str, refresh_token: str) -> str:
    basic = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
    form = urllib.parse.urlencode({"grant_type": "refresh_token", "refresh_token": refresh_token}).encode("utf-8")
    payload = request_json(
        TOKEN_URL,
        method="POST",
        headers={"Authorization": f"Basic {basic}", "Content-Type": "application/x-www-form-urlencoded"},
        body=form,
    )
    token = str(payload.get("access_token", "")).strip()
    if not token:
        fail("Spotify token endpoint did not return an access token.")
    return token


def fetch_all_playlists(access_token: str) -> list[dict]:
    out: list[dict] = []
    next_url: str | None = PLAYLISTS_URL
    headers = {"Authorization": "Bearer " + access_token}
    for _ in range(MAX_PAGES):
        if not next_url:
            break
        page = request_json(next_url, headers=headers)
        items = page.get("items")
        if not isinstance(items, list):
            fail("Spotify playlist page had no 'items' list.")
        out.extend(item for item in items if isinstance(item, dict))
        nxt = page.get("next")
        next_url = nxt if isinstance(nxt, str) and nxt.startswith("https://api.spotify.com/") else None
    else:
        if next_url:
            fail(f"Stopped after {MAX_PAGES} pages; pagination did not end.")
    return out


def canonical_playlist_url(raw: Any) -> str:
    """Return https://open.spotify.com/playlist/<22-char id> or '' if invalid."""
    url = str(raw or "").strip().split("?", 1)[0].split("#", 1)[0].rstrip("/")
    return url if PLAYLIST_URL_RE.match(url) else ""


def is_spotify_made(playlist_id: str, owner_id: str) -> bool:
    return owner_id == "spotify" or playlist_id.startswith(SPOTIFY_MADE_ID_PREFIX)


def normalize(playlists: list[dict], previous: dict[str, dict], now_iso: str) -> tuple[list[dict], int]:
    clean: dict[str, dict] = {}
    skipped = 0
    for playlist in playlists:
        owner = playlist.get("owner") if isinstance(playlist.get("owner"), dict) else {}
        owner_id = str(owner.get("id") or "").strip().lower()
        owner_name = str(owner.get("display_name") or owner.get("id") or "").strip()
        playlist_id = str(playlist.get("id") or "").strip()
        name = str(playlist.get("name") or "").strip()
        externals = playlist.get("external_urls") if isinstance(playlist.get("external_urls"), dict) else {}
        url = canonical_playlist_url(externals.get("spotify"))

        if not owner_id or not name or not url or not playlist_id or not url.endswith("/" + playlist_id):
            skipped += 1
            continue
        if is_spotify_made(playlist_id, owner_id):
            continue

        entry = {
            "name": name,
            "url": url,
            "description": html.unescape(str(playlist.get("description") or "").strip()),
            "ownerName": owner_name,
            "ownerId": owner_id,
            "inLibrary": True,
        }
        old = previous.get(url)
        unchanged = old is not None and all(old.get(k) == v for k, v in entry.items())
        entry["syncedAt"] = old.get("syncedAt", now_iso) if unchanged else now_iso
        clean[url] = entry  # de-duplicates a playlist listed twice

    return sorted(clean.values(), key=lambda item: (item["name"].lower(), item["url"])), skipped


def read_previous() -> list[dict]:
    try:
        data = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as exc:
        log(f"WARNING: existing {OUTPUT_PATH.name} is unreadable ({exc}); it will be replaced.")
        return []
    return [p for p in data if isinstance(p, dict)] if isinstance(data, list) else []


def validate_output(playlists: list[dict]) -> None:
    required = ("name", "url", "ownerId", "syncedAt")
    for index, item in enumerate(playlists):
        missing = [k for k in required if not item.get(k)]
        if missing:
            fail(f"Generated playlist #{index} is missing {', '.join(missing)}.")
        if not canonical_playlist_url(item["url"]) == item["url"]:
            fail(f"Generated playlist #{index} has an invalid URL.")
        if item["ownerId"] == "spotify":
            fail(f"Generated playlist #{index} is Spotify-owned.")


def write_output(playlists: list[dict]) -> bool:
    text = json.dumps(playlists, ensure_ascii=True, indent=2) + "\n"
    if OUTPUT_PATH.exists() and OUTPUT_PATH.read_text(encoding="utf-8") == text:
        return False
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUTPUT_PATH.with_suffix(".json.tmp")
    tmp.write_text(text, encoding="utf-8")
    json.loads(tmp.read_text(encoding="utf-8"))  # must parse before it replaces the real file
    tmp.replace(OUTPUT_PATH)
    return True


def run() -> None:
    client_id = required_env("SPOTIFY_CLIENT_ID")
    client_secret = required_env("SPOTIFY_CLIENT_SECRET")
    refresh_token = required_env("SPOTIFY_REFRESH_TOKEN")

    previous_list = read_previous()
    previous = {p.get("url"): p for p in previous_list}
    now_iso = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()

    access_token = get_access_token(client_id, client_secret, refresh_token)
    raw = fetch_all_playlists(access_token)
    playlists, skipped = normalize(raw, previous, now_iso)
    if skipped:
        log(f"Skipped {skipped} playlist(s) with a missing name, owner or valid URL.")
    if not playlists:
        if previous_list:
            fail(f"Spotify returned no eligible playlists (from {len(raw)} raw). Keeping the existing "
                 f"{len(previous_list)} playlist(s); this is probably temporary.")
        fail("Spotify returned no eligible playlists and there is no existing list to keep.")
    validate_output(playlists)

    changed = write_output(playlists)
    status = "updated" if changed else "unchanged"
    print(f"[spotify-sync] {len(playlists)} playlist(s); {OUTPUT_PATH.relative_to(ROOT)} {status}.")


def main() -> int:
    try:
        run()
    except SyncError as exc:
        for number, line in enumerate(str(exc).splitlines()):
            log(("ERROR: " if number == 0 else "") + line)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
