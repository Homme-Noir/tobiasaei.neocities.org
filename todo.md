## Status (14 Dec 2026)

All the work in sections 1–4 below is done on the `vault-markdown-and-todo` branch,
plus a refactor, redesigns of the music, writings, journal and start pages, topic
tags, and the switch to cliamp radio.

Still to do:

- [x] Merged to `main`; "Build vault content", "Deploy to Neocities" and "Sync Spotify Playlists" all pass
- [x] Spotify reauthorised (14 Dec 2026). Run `python scripts/spotify_reauth.py` again before ~12 Jun 2027.
- [x] Voice notes: `2026-06-21` transcribed (check the words marked [?]); the two `2026-09-18` clips are near-silent with no speech to recover
- [ ] On the live site: play the radio (cliamp streams), check now-playing with real scrobbles, check pages on a phone
- [ ] Review my judgement calls: topic tags, the handwriting transcriptions (9 Jun especially), Dungeon Train dates (file modified dates), No longer Human dated 2026-04-12
- [ ] Optional: a favicon (every page requests one and gets a 404)
- [ ] Optional: a script that copies new vault poems and daily notes into `content/`, so updates don’t need doing by hand

---

## 1. Markdown-based poems and journal

Keep the existing JSON because the browser currently depends on it, but make Markdown the editing source.

### New folders
```text
content/
  poems/
  journal/
```

### Entry format
```markdown
---
title: Example entry
datetime: 2026-12-07
isIndex: false
---

Entry text goes here.
```

- `title`: required
- `datetime`: optional; defaults to `Forgotten`
- `isIndex`: journal-only; defaults to `false`
- Markdown body: retained in the JSON and rendered with the existing text handling

### Generator
Add `scripts/build_vault_content.py`.

It should:

- Read all `*.md` files in both folders
- Validate front matter and non-empty bodies
- Convert entries to the existing JSON structure
- Write:
  - `public/data/vault-poems.json`
  - `public/data/vault-journal.json`
- Run without third-party Python packages

### Automation
Add `.github/workflows/build-vault-content.yml`:

- Runs on pushes to `main`
- Runs `python scripts/build_vault_content.py`
- Validates both generated JSON files
- Commits them back automatically if changed

Because GitHub-generated pushes do not trigger the normal deployment workflow, this workflow should also deploy to Neocities after rebuilding—or the existing deployment workflow should be adjusted to run when its bot commits.

### Migration
The existing 67 poems and 18 journal entries should be converted into individual Markdown files once. This is a one-time export step, not a required manual rewrite.

### README
Replace the Vault export instructions with:

- How to add a Markdown entry
- Required front matter
- Local generation command
- Which generated JSON files are outputs

---

## 2. Spotify current listening

Keep Last.fm as the public source because it avoids exposing Spotify credentials in browser code.

Recommended improvements:

- Cache successful Last.fm responses in browser storage for short periods
- Improve “no recent track” and API timeout states
- Avoid stale or repeated requests
- Add a visible retry message
- Optionally link the now-playing track to Last.fm or Spotify

No Spotify browser integration or external service is needed.

---

## 3. Spotify playlist sync

### Immediate fix
The revoked Spotify refresh token must be replaced:

1. Reauthorize the Spotify application
2. Generate a fresh refresh token
3. Update the `SPOTIFY_REFRESH_TOKEN` GitHub Actions secret
4. Keep these values private:
   - `SPOTIFY_CLIENT_ID`
   - `SPOTIFY_CLIENT_SECRET`
   - `SPOTIFY_REFRESH_TOKEN`

### Script improvements
Update `scripts/sync_spotify_playlists.py` to:

- Detect `invalid_grant` specifically
- Print an actionable refresh-token instruction
- Avoid destroying or overwriting existing JSON on failure
- Preserve playlists already shown when Spotify is temporarily unavailable
- Validate playlist URLs and required fields more strictly
- Exclude Spotify-owned content consistently
- Include no secret values in logs or output

### Workflow improvements
Update `.github/workflows/sync-spotify-playlists.yml` to:

- Revalidate JSON after generation
- Deploy only if the JSON actually changed
- Commit only generated playlist changes
- Report Spotify failures clearly
- Keep the existing scheduled cadence or reduce it if API usage allows

---

## 4. Visitor counter

Keep the current Neocities snapshot approach; do not add an external service.

### Browser improvements
Update `public/js/pages/home.js` to show:

- The formatted view count
- A readable snapshot timestamp
- An unavailable state when the JSON fails

Example:
```text
Snapshot updated 7 Dec 2026, 22:19 UTC
```

### Existing markup
Add or preserve `id="visitor-count-note"` beside the counter. It should be loaded from `generated_at` in `public/data/neocities-site-stats.json`.

### Workflow improvements
- Continue refreshing on deployment
- Continue the daily schedule
- Avoid unnecessary commits or deploys
- Validate the count before replacing the JSON
- Preserve the existing snapshot if Neocities is temporarily unavailable

### Future fallback
If the snapshot fetch fails, display `—` and “Visitor count unavailable,” rather than a misleading live-looking value.

---

## 5. Initial implementation order

1. Add Markdown folders and migrate existing entries.
2. Add and test `build_vault_content.py`.
3. Add the Markdown build workflow.
4. Improve the visitor snapshot label and timestamp handling.
5. Reauthorize Spotify and replace the refresh token.
6. Improve Spotify sync validation and failure messages.
7. Update the README.
8. Test the complete deploy flow from a content edit.
