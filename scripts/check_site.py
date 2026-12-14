#!/usr/bin/env python3
"""Sanity-check public/ before it is deployed.

Checks:
- every local file referenced from HTML (src, href) and CSS (url(), @import) exists
- for links like page.html#id only the file is checked (ids on the data-driven
  pages are created by JavaScript)
- every JSON file in public/data parses
- every HTML page loads each local script at most once

Exits 1 and lists every problem if anything fails. Standard library only.

Usage:
    python scripts/check_site.py
"""

from __future__ import annotations

import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"


class RefParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.refs: list[str] = []
        self.scripts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for name, value in attrs:
            if name in ("src", "href") and value:
                self.refs.append(value)
                if tag == "script" and name == "src":
                    self.scripts.append(value)


def is_local(ref: str) -> bool:
    parts = urlsplit(ref)
    return not parts.scheme and not parts.netloc and not ref.startswith(("#", "mailto:", "data:", "javascript:"))


def check_ref(base: Path, ref: str, where: str, problems: list[str]) -> None:
    path = unquote(urlsplit(ref).path)
    if not path:
        return
    target = (PUBLIC / path.lstrip("/")) if path.startswith("/") else (base.parent / path)
    try:
        target.resolve().relative_to(PUBLIC.resolve())
    except ValueError:
        problems.append(f"{where}: {ref!r} points outside public/")
        return
    if not target.exists():
        problems.append(f"{where}: {ref!r} does not exist")


def main() -> int:
    problems: list[str] = []

    for page in sorted(PUBLIC.glob("*.html")):
        rel = page.relative_to(ROOT)
        parser = RefParser()
        parser.feed(page.read_text(encoding="utf-8"))
        for ref in parser.refs:
            if is_local(ref):
                check_ref(page, ref, str(rel), problems)
        local_scripts = [s for s in parser.scripts if is_local(s)]
        for script in sorted({s for s in local_scripts if local_scripts.count(s) > 1}):
            problems.append(f"{rel}: loads {script} more than once")

    url_re = re.compile(r"""url\(\s*['"]?([^'")]+)['"]?\s*\)|@import\s+['"]([^'"]+)['"]""")
    for sheet in sorted(PUBLIC.rglob("*.css")):
        text = re.sub(r"/\*.*?\*/", "", sheet.read_text(encoding="utf-8"), flags=re.S)
        for m in url_re.finditer(text):
            ref = m.group(1) or m.group(2)
            if is_local(ref):
                check_ref(sheet, ref, str(sheet.relative_to(ROOT)), problems)

    for data in sorted((PUBLIC / "data").glob("*.json")):
        try:
            json.loads(data.read_text(encoding="utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            problems.append(f"{data.relative_to(ROOT)}: invalid JSON ({exc})")

    if problems:
        print("Site check failed:", file=sys.stderr)
        for p in problems:
            print(f"  - {p}", file=sys.stderr)
        return 1
    print("Site check passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
