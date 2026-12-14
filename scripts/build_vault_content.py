#!/usr/bin/env python3
"""Build the poem and journal JSON files from Markdown entries.

Sources:  content/poems/*.md and content/journal/*.md
Outputs:  public/data/vault-poems.json and public/data/vault-journal.json

Each entry is a Markdown file with front matter:

    ---
    title: Example entry
    datetime: 2026-12-07
    isIndex: false
    ---

    Entry text goes here.

Rules:
- `title` is required and must be unique within its folder.
- `datetime` is optional. It must be YYYY-MM-DD or "Forgotten"; missing means "Forgotten".
- `isIndex` is journal-only, `true` or `false`, default `false`.
- `series` is poems-only and optional: poems sharing a series name are grouped
  together on the writings page. It is written to the JSON only when set.
- `tags` is an optional list of topics, written `tags: [love, family]`
  (or `tags: love, family`). Lower case letters, digits, spaces and dashes.
  Written to the JSON as a list only when set.
- `part` is an optional whole number giving a poem's place in its series
  (1, 2, 3, ...). It needs `series`, and must be unique within that series.
- The body must not be empty.
- Obsidian wiki links ([[Note]] or [[Note|label]]) are written to the JSON as plain text.

Usage:
    python scripts/build_vault_content.py           # validate and write JSON
    python scripts/build_vault_content.py --check   # validate and fail if JSON is out of date

Standard library only.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT_DIR = ROOT / "content"
DATA_DIR = ROOT / "public" / "data"

FORGOTTEN = "Forgotten"
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
FRONT_MATTER_RE = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.S)
TAG_RE = re.compile(r"^[a-z0-9][a-z0-9 -]{0,29}$")
KEY_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)[ \t]*:[ \t]*(.*?)[ \t]*$")
# Obsidian wiki links: [[Target]] -> Target, [[Target|Label]] -> Label, [[Target#Heading]] -> Target.
WIKI_LINK_RE = re.compile(r"(?<!!)\[\[([^\[\]|#]+)(?:#[^\[\]|]*)?(?:\|([^\[\]]+))?\]\]")

COLLECTIONS = {
    "poems": {
        "output": "vault-poems.json",
        "keys": {"title", "datetime", "series", "part", "tags"},
        "journal": False,
    },
    "journal": {
        "output": "vault-journal.json",
        "keys": {"title", "datetime", "isIndex", "tags"},
        "journal": True,
    },
}


class EntryError(Exception):
    """A problem with one Markdown entry."""


def unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        inner = value[1:-1]
        if value[0] == '"':
            try:
                return json.loads(value)
            except json.JSONDecodeError:
                return inner
        return inner.replace("''", "'")
    return value


def parse_front_matter(text: str) -> tuple[dict[str, str], str]:
    match = FRONT_MATTER_RE.match(text)
    if not match:
        raise EntryError("missing front matter (the file must start with a '---' block)")
    fields: dict[str, str] = {}
    for number, line in enumerate(match.group(1).splitlines(), start=2):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        key_match = KEY_RE.match(line)
        if not key_match:
            raise EntryError(f"front matter line {number} is not 'key: value': {line!r}")
        key, value = key_match.group(1), unquote(key_match.group(2))
        if key in fields:
            raise EntryError(f"front matter key '{key}' appears twice")
        fields[key] = value
    return fields, text[match.end():]


def normalise_datetime(raw: str | None) -> str:
    value = (raw or "").strip()
    if not value or value.lower() == FORGOTTEN.lower():
        return FORGOTTEN
    if not DATE_RE.match(value):
        raise EntryError(f"datetime must be YYYY-MM-DD or 'Forgotten', got {value!r}")
    try:
        date.fromisoformat(value)
    except ValueError as exc:
        raise EntryError(f"datetime {value!r} is not a real date") from exc
    return value


def parse_bool(raw: str | None) -> bool:
    value = (raw or "").strip().lower()
    if value in ("", "false", "no"):
        return False
    if value in ("true", "yes"):
        return True
    raise EntryError(f"isIndex must be true or false, got {raw!r}")


def parse_tags(raw: str | None) -> list[str]:
    value = (raw or "").strip()
    if value.startswith("[") and value.endswith("]"):
        value = value[1:-1]
    tags: list[str] = []
    for part in value.split(","):
        tag = unquote(part.strip()).strip().lower()
        if not tag:
            continue
        if not TAG_RE.match(tag):
            raise EntryError(f"tag {tag!r} must be lower case letters, digits, spaces or dashes (max 30)")
        if tag not in tags:
            tags.append(tag)
    return tags


def load_entry(path: Path, spec: dict) -> dict:
    try:
        text = path.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError as exc:
        raise EntryError("file is not valid UTF-8") from exc
    fields, body = parse_front_matter(text.replace("\r\n", "\n"))

    unknown = set(fields) - spec["keys"]
    if unknown:
        raise EntryError(f"unknown front matter key(s): {', '.join(sorted(unknown))}")

    title = fields.get("title", "").strip()
    if not title:
        raise EntryError("'title' is required")

    content = WIKI_LINK_RE.sub(lambda m: (m.group(2) or m.group(1)).strip(), body)
    content = "\n".join(line.rstrip() for line in content.strip("\n").splitlines())
    if not content.strip():
        raise EntryError("body is empty")

    if "![[" in content:
        print(f"warning: {path.relative_to(ROOT)}: contains an Obsidian embed (![[...]]) that will show as plain text", file=sys.stderr)

    entry = {
        "title": title,
        "content": content,
        "datetime": normalise_datetime(fields.get("datetime")),
    }
    if spec["journal"]:
        entry["isIndex"] = parse_bool(fields.get("isIndex"))
    tags = parse_tags(fields.get("tags"))
    if tags:
        entry["tags"] = tags
    series = (fields.get("series") or "").strip()
    if series:
        entry["series"] = series
    part = (fields.get("part") or "").strip()
    if part:
        if not series:
            raise EntryError("'part' needs a 'series'")
        if not part.isdigit() or int(part) < 1:
            raise EntryError(f"part must be a whole number from 1, got {part!r}")
        entry["part"] = int(part)
    return entry


def sort_key(entry: dict) -> tuple:
    # Dated entries first, newest first; then undated entries alphabetically.
    dated = entry["datetime"] != FORGOTTEN
    stamp = date.fromisoformat(entry["datetime"]).toordinal() if dated else 0
    return (0 if dated else 1, -stamp, entry["title"].casefold())


def build_collection(name: str, spec: dict) -> tuple[list[dict], list[str]]:
    folder = CONTENT_DIR / name
    errors: list[str] = []
    entries: list[dict] = []
    if not folder.is_dir():
        return [], [f"{folder.relative_to(ROOT)}: folder is missing"]

    files = sorted(folder.glob("*.md"))
    if not files:
        errors.append(f"{folder.relative_to(ROOT)}: no .md files found")

    seen: dict[str, Path] = {}
    parts: dict[tuple[str, int], Path] = {}
    for path in files:
        rel = path.relative_to(ROOT)
        try:
            entry = load_entry(path, spec)
        except EntryError as exc:
            errors.append(f"{rel}: {exc}")
            continue
        key = entry["title"].casefold()
        if key in seen:
            errors.append(f"{rel}: title {entry['title']!r} is already used by {seen[key].relative_to(ROOT)}")
            continue
        seen[key] = path
        if "part" in entry:
            slot = (entry["series"].casefold(), entry["part"])
            if slot in parts:
                errors.append(f"{rel}: part {entry['part']} of {entry['series']!r} is already used by {parts[slot].relative_to(ROOT)}")
                continue
            parts[slot] = path
        entries.append(entry)

    entries.sort(key=sort_key)
    return entries, errors


def render_json(entries: list[dict]) -> str:
    return json.dumps(entries, ensure_ascii=False, indent=2) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="fail if the JSON files are out of date instead of writing them")
    args = parser.parse_args(argv)

    outputs: dict[Path, str] = {}
    errors: list[str] = []
    for name, spec in COLLECTIONS.items():
        entries, collection_errors = build_collection(name, spec)
        errors.extend(collection_errors)
        outputs[DATA_DIR / spec["output"]] = render_json(entries)
        print(f"{name}: {len(entries)} entries")

    if errors:
        print("\nContent errors (nothing was written):", file=sys.stderr)
        for message in errors:
            print(f"  - {message}", file=sys.stderr)
        return 1

    stale = []
    for path, text in outputs.items():
        current = path.read_text(encoding="utf-8") if path.exists() else None
        if current == text:
            continue
        stale.append(path)
        if not args.check:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")

    for path in stale:
        verb = "out of date" if args.check else "updated"
        print(f"{path.relative_to(ROOT)}: {verb}")
    if not stale:
        print("JSON files already up to date.")
    return 1 if (args.check and stale) else 0


if __name__ == "__main__":
    sys.exit(main())
