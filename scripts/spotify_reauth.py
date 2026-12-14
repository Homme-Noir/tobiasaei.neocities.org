#!/usr/bin/env python3
"""Get a fresh Spotify refresh token and store it as the GitHub Actions secret.

Spotify refresh tokens now expire after 6 months (the app's "Refresh token
lifetime" in the Developer Dashboard). When the playlist sync fails with
invalid_grant, run this on your own computer:

    python scripts/spotify_reauth.py

What it does:
  1. Asks for the app's Client ID and Client Secret (the secret is typed hidden;
     both can also come from SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET or .env).
  2. Opens Spotify's consent page in your browser and waits on
     http://127.0.0.1:8080/callback (must match the app's Redirect URI).
  3. Exchanges the code for tokens and checks it can read your playlists.
  4. Saves the refresh token, and the Client ID and Secret that just worked, as
     the SPOTIFY_REFRESH_TOKEN / SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET
     repository secrets using the GitHub CLI (`gh`), so nothing is printed and
     GitHub can't be left with a stale secret. Without `gh` it writes the token
     to .env (git-ignored) and tells you where to paste it.

Standard library only. Nothing is sent anywhere except Spotify and, via gh, GitHub.
"""

from __future__ import annotations

import argparse
import base64
import re
import datetime as dt
import getpass
import json
import os
import secrets
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env"
REDIRECT_URI = "http://127.0.0.1:8080/callback"
SCOPES = "playlist-read-private playlist-read-collaborative"
DEFAULT_REPO = "Homme-Noir/tobiasaei.neocities.org"
TOKEN_LIFETIME_DAYS = 180


def read_env_file() -> dict[str, str]:
    values: dict[str, str] = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, _, value = line.partition("=")
                values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def ask(name: str, prompt: str, hidden: bool, env: dict[str, str]) -> str:
    value = (os.environ.get(name) or env.get(name, "")).strip()
    if value and not value.startswith("your_"):
        return value
    value = (getpass.getpass if hidden else input)(prompt).strip()
    if not value:
        sys.exit(f"{name} is required.")
    return value


def check_credential(name: str, value: str) -> None:
    """Spotify client IDs and secrets are 32 hex characters; catch bad pastes early."""
    if not re.fullmatch(r"[0-9a-f]{32}", value):
        hint = f"it is {len(value)} characters" + ("" if re.fullmatch(r"[0-9a-fA-F]*", value) else " and has non-hex characters")
        sys.exit(
            f"{name} doesn't look right: Spotify uses 32 lower-case hex characters, but {hint}.\n"
            "Copy it again from the dashboard (View client secret, then the copy icon) and retry,\n"
            "or pass it from the clipboard, e.g. SPOTIFY_CLIENT_SECRET=\"$(wl-paste)\" python scripts/spotify_reauth.py"
        )


def wait_for_code(state: str, auth_url: str) -> str:
    result: dict[str, str] = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 (http.server naming)
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            if not self.path.startswith("/callback"):
                self.send_response(404)
                self.end_headers()
                return
            if query.get("state", [""])[0] != state:
                result["error"] = "state mismatch (possible stale or forged request)"
            elif "error" in query:
                result["error"] = query["error"][0]
            else:
                result["code"] = query.get("code", [""])[0]
            ok = "code" in result
            self.send_response(200 if ok else 400)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            message = "Done. You can close this tab and go back to the terminal." if ok else "Authorisation failed: " + result.get("error", "")
            self.wfile.write(f"<p style='font-family:monospace'>{message}</p>".encode())

        def log_message(self, *args) -> None:  # keep the terminal quiet
            pass

    try:
        server = HTTPServer(("127.0.0.1", 8080), Handler)
    except OSError as exc:
        sys.exit(f"Couldn't listen on 127.0.0.1:8080 ({exc}). Close whatever uses that port and try again.")
    thread = threading.Thread(target=server.handle_request, daemon=True)
    thread.start()

    print("\nOpening Spotify in your browser. If it doesn't open, visit:\n")
    print("  " + auth_url + "\n")
    webbrowser.open(auth_url)
    print("Waiting for you to approve (Ctrl+C to cancel)…")
    thread.join(timeout=300)
    server.server_close()
    if "code" not in result:
        sys.exit("No authorisation received: " + result.get("error", "timed out after 5 minutes"))
    return result["code"]


def post_token(client_id: str, client_secret: str, form: dict[str, str]) -> dict:
    basic = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode()
    req = urllib.request.Request(
        "https://accounts.spotify.com/api/token",
        data=urllib.parse.urlencode(form).encode(),
        headers={"Authorization": "Basic " + basic, "Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read().decode()).get("error", "")
        except ValueError:
            detail = ""
        if detail == "invalid_client":
            sys.exit(
                "Spotify rejected the Client Secret (invalid_client). It is the right shape, so it is\n"
                "probably out of date: if the secret was regenerated in the dashboard, copy the current\n"
                "one (and update the SPOTIFY_CLIENT_SECRET GitHub secret to match)."
            )
        sys.exit(f"Spotify refused the token exchange (HTTP {exc.code} {detail}). Check the Client ID and Secret.")


def count_playlists(access_token: str) -> int:
    req = urllib.request.Request(
        "https://api.spotify.com/v1/me/playlists?limit=1",
        headers={"Authorization": "Bearer " + access_token},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return int(json.load(resp).get("total", 0))


def save_to_github(values: dict[str, str], repo: str) -> bool:
    """Set each secret with gh (value passed on stdin, never on the command line)."""
    if not shutil.which("gh"):
        return False
    for name, value in values.items():
        done = subprocess.run(
            ["gh", "secret", "set", name, "--repo", repo],
            input=value, text=True, capture_output=True,
        )
        if done.returncode != 0:
            print(f"gh couldn't set {name}:", (done.stderr or done.stdout).strip())
            print("(Run `gh auth login` first if you aren't signed in.)")
            return False
    return True


def save_to_env(token: str) -> None:
    lines = [l for l in (ENV_FILE.read_text(encoding="utf-8").splitlines() if ENV_FILE.exists() else []) if not l.startswith("SPOTIFY_REFRESH_TOKEN=")]
    lines.append("SPOTIFY_REFRESH_TOKEN=" + token)
    ENV_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")
    os.chmod(ENV_FILE, 0o600)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--repo", default=DEFAULT_REPO, help=f"GitHub repo for the secret (default {DEFAULT_REPO})")
    parser.add_argument("--no-github", action="store_true", help="only write the token to .env")
    args = parser.parse_args()

    env = read_env_file()
    client_id = ask("SPOTIFY_CLIENT_ID", "Spotify Client ID: ", hidden=False, env=env)
    client_secret = ask("SPOTIFY_CLIENT_SECRET", "Spotify Client Secret (hidden): ", hidden=True, env=env)
    check_credential("SPOTIFY_CLIENT_ID", client_id)
    check_credential("SPOTIFY_CLIENT_SECRET", client_secret)

    state = secrets.token_urlsafe(16)
    auth_url = "https://accounts.spotify.com/authorize?" + urllib.parse.urlencode({
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": REDIRECT_URI,
        "scope": SCOPES,
        "state": state,
        "show_dialog": "true",
    })
    code = wait_for_code(state, auth_url)
    tokens = post_token(client_id, client_secret, {"grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT_URI})
    refresh, access = tokens.get("refresh_token"), tokens.get("access_token")
    if not refresh or not access:
        sys.exit("Spotify didn't return a refresh token.")

    try:
        print(f"Token works: it can see {count_playlists(access)} playlists on your account.")
    except (urllib.error.URLError, ValueError) as exc:
        sys.exit(f"Got a token, but reading playlists failed ({exc}); not saving it.")

    secrets_to_set = {
        "SPOTIFY_REFRESH_TOKEN": refresh,
        "SPOTIFY_CLIENT_ID": client_id,
        "SPOTIFY_CLIENT_SECRET": client_secret,
    }
    if not args.no_github and save_to_github(secrets_to_set, args.repo):
        print(f"Saved SPOTIFY_REFRESH_TOKEN, SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET on {args.repo}.")
    else:
        save_to_env(refresh)
        print(f"Saved to {ENV_FILE} (git-ignored, readable only by you).")
        print(f"Copy it into GitHub: https://github.com/{args.repo}/settings/secrets/actions → SPOTIFY_REFRESH_TOKEN → Update.")

    expires = dt.date.today() + dt.timedelta(days=TOKEN_LIFETIME_DAYS)
    print(f"\nThis token expires around {expires:%d %b %Y}. Run this script again before then.")
    print(f"Next: GitHub → Actions → Sync Spotify Playlists → Run workflow.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("\nCancelled.")
