# Tobias AEI — Neocities site

Static personal site (HTML, CSS, JS). Deploys to Neocities via GitHub Actions.

## Structure

- **`public/`** — All files that get deployed to Neocities.
  - **`styles.css`** — Shared entry point: imports `css/palette.css` (the nine colors), `css/base.css` (fonts, tokens, page head), `css/layout.css` (page shell) and `css/components.css` (console panels, toolbar chips, search boxes, lofi player, guestbook).
  - **`css/pages/<page>.css`** — Each content page links its own stylesheet after `styles.css` (music, writings, journal, projects, random and the 404 page, photography). `css/home.css` and `css/intro.css` belong to the home and start pages.
  - **`js/utils.js`** — Shared helpers: `el()` DOM builder, `fetchJSON`, dates, tabs with arrow-key support, and a small Markdown renderer that builds DOM nodes (never `innerHTML`).
  - **`js/lastfm.js`** — Last.fm client for the music page (JSONP, short browser cache, one request in flight per call).
  - **`js/filters.js`** — The filter bar used by writings and journal (chips with counts, URL state, phone drawer).
  - **`js/site.js`** — Shared page setup and animations. **`js/lofi-player.js`** — the floating radio, a pocket version of [cliamp's web player](https://cliamp.stream): a small bar (play, mini LED spectrum, what's on) that opens a narrow cliamp-style terminal (spectrum with `v` for LED/bars, seekable progress, block volume meter, numbered channels, `Space`/`<`/`>` keys). Channels with a song library play as playlists, the rest live. It reads `data/cliamp-radio.json`, built from radio.cliamp.stream at each deploy by `scripts/sync_cliamp_radio.py` (not committed); without it the built-in live channels are used. The player owns the Web Audio graph; other scripts take an analyser from `TAE_LOFI_PLAYER.tap()`. **`js/spectrum-visualizer.js`** — the music page analyser.
  - Every page loads its scripts with `defer`, shared scripts first, page script last.
  - **`js/pages/`** — One script per data-driven page.
  - **`data/`** — JSON data consumed by the pages.
- **`content/poems/`** and **`content/journal/`** — Markdown sources for the writings and journal pages (see [Poems and journal](#poems-and-journal)).
- **`.github/workflows/neocities.yml`** — Rebuilds the poems and journal JSON, refreshes the visitor snapshot and deploys `public/` to Neocities on every push to `main` (and daily; the daily run only deploys when the visitor count changed).
- **`.github/workflows/build-vault-content.yml`** — On pushes that touch `content/`, rebuilds the poems and journal JSON, validates it and commits it back if it changed.
- **`.github/workflows/sync-spotify-playlists.yml`** — Syncs Spotify playlists into `public/data/spotify-playlists.json` and **deploys `public/` to Neocities when that file changes** (needed because pushes from `github-actions[bot]` do not trigger the normal deploy-on-push workflow).
- **`scripts/`** — Small scripts that update site data for deployment. `scripts/check_site.py` checks that every file the HTML and CSS reference exists and that the JSON parses; the deploy workflows run it (and `node --check` on every script) before uploading.

## Deploy setup (one-time)

1. Create a repo on GitHub and push this project (see [petrapixel’s Git tutorial](https://petrapixel.neocities.org/coding/git-tutorial#neocities)).
2. Get your **Neocities API key**: [Neocities → Site Settings → API](https://neocities.org/settings#api_key).
3. In your GitHub repo: **Settings → Secrets and variables → Actions** → **New repository secret**
   - Name: `NEOCITIES_API_TOKEN`
   - Value: your API key

After that, every `git push` to `main` will deploy the contents of `public/` to your Neocities site.

### Guestbook

The guestbook on `home.html` uses [HTML Comment Box](https://www.htmlcommentbox.com/) to host shared comments. Visitors can post anonymously without a site or GitHub account; comments are stored by the third-party service.

Entries from the earlier browser-local guestbook cannot be migrated centrally.

### Photography

`photography.html` builds its gallery from `public/data/photography.json`. Add image files under `public/photos/` and list each one in the JSON array with a site-relative `src`, descriptive `alt` text, and optional `caption`, for example:

```json
[
  {
    "src": "photos/sunset.jpg",
    "alt": "Sunset over the hills",
    "caption": "Bedfordshire, 2026"
  }
]
```

### Home page visitor counter

`home.html` shows **Neocities “views”** (session visitors—same as your public profile). Neocities’ **Content Security Policy blocks live `fetch()`** to the API and most third-party proxies, so the number is a snapshot in `public/data/neocities-site-stats.json`, not a live per-visit count. GitHub Actions fetches an updated count when deploying and on a daily schedule at **03:17 UTC**; the scheduled run only redeploys when the count has changed.

Under the counter, `#visitor-count-note` shows when the snapshot was taken (for example `Snapshot updated 7 Dec 2026, 22:19 UTC`, from `generated_at`). If the JSON can’t be loaded the counter shows `—` and “Visitor count unavailable”. The fetch script only accepts a whole, non-negative count that isn’t lower than the current one; if Neocities is down it keeps the existing snapshot and lets the deploy continue (`--strict` makes it fail instead). Change **`NEOCITIES_SITENAME`** in that workflow (and in the Spotify deploy step if used) if your site name differs. To refresh the snapshot locally: `NEOCITIES_SITENAME=yourname python scripts/fetch_neocities_site_stats.py`.

**Live count in the browser** isn’t possible with JS-only on Neocities (CSP blocks cross-origin `fetch`). An optional approach is a tiny **Cloudflare Worker** (or similar) that returns an **SVG image** with the current views.

## Spotify curated playlists sync (no visitor login)

`music.html` reads curated playlists from `public/data/spotify-playlists.json`.
That JSON is refreshed by GitHub Actions every 3 days using your private Spotify credentials in repo secrets.

### 1) Create Spotify app credentials

1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
2. Open your app and copy:
   - Client ID
   - Client Secret
3. Add a redirect URI in the app settings (example: `http://127.0.0.1:8080/callback`).

### 2) Generate a refresh token (one-time)

Open this URL in your browser (replace placeholders first):

`https://accounts.spotify.com/authorize?client_id=YOUR_CLIENT_ID&response_type=code&redirect_uri=http%3A%2F%2F127.0.0.1%3A8080%2Fcallback&scope=playlist-read-private%20playlist-read-collaborative`

After approving, copy the `code` query parameter from the redirected URL, then exchange it:

```bash
curl -X POST "https://accounts.spotify.com/api/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -u "YOUR_CLIENT_ID:YOUR_CLIENT_SECRET" \
  -d "grant_type=authorization_code&code=YOUR_CODE&redirect_uri=http://127.0.0.1:8080/callback"
```

Save `refresh_token` from the response.

### 3) Add GitHub Actions secrets

In your repository: **Settings → Secrets and variables → Actions**, add:

- `SPOTIFY_CLIENT_ID`
- `SPOTIFY_CLIENT_SECRET`
- `SPOTIFY_REFRESH_TOKEN`

### 4) Run workflow

Run **Sync Spotify Playlists** manually once from GitHub Actions, then it will run every 3 days.

The same **`NEOCITIES_API_TOKEN`** secret used for normal deploys must be set so the sync workflow can upload the updated JSON to Neocities when playlists change.

### Renewing the refresh token (every 6 months)

Spotify refresh tokens expire 6 months after you authorise the app (the Developer Dashboard shows this as "Refresh token lifetime: 180 days"); refreshing doesn't extend it. When the sync starts failing with `invalid_grant`, run this on your own computer from the repo folder:

```bash
python scripts/spotify_reauth.py
```

It asks for the Client ID and (hidden) Client Secret, opens Spotify's consent page, catches the redirect on `http://127.0.0.1:8080/callback`, checks the new token can read your playlists, and saves it as the `SPOTIFY_REFRESH_TOKEN` secret with the GitHub CLI (`gh`) without printing it. Without `gh` it writes the token to `.env` (git-ignored) for you to paste into **Settings → Secrets and variables → Actions**. Then run **Sync Spotify Playlists** from the Actions tab. The manual steps below do the same thing by hand.

### If the sync fails

The sync never empties or overwrites `spotify-playlists.json` on failure, so the site keeps showing the last good list, and the workflow summary explains what went wrong. If it reports **`invalid_grant`**, the refresh token has been revoked or expired: repeat steps 2 and 3 above to generate a new refresh token and replace the `SPOTIFY_REFRESH_TOKEN` secret, then re-run the workflow. Unchanged playlists keep their `syncedAt` value, so a sync with no real changes makes no commit and no deploy.

### Optional local test run

Use environment variables (or `.env`) and run:

```bash
SPOTIFY_CLIENT_ID="..." \
SPOTIFY_CLIENT_SECRET="..." \
SPOTIFY_REFRESH_TOKEN="..." \
python scripts/sync_spotify_playlists.py
```

## Poems and journal

`writings.html` and `journal.html` load `public/data/vault-poems.json` and `public/data/vault-journal.json`. **Don’t edit those JSON files by hand**: they are generated from the Markdown files in `content/poems/` and `content/journal/`.

### Adding or editing an entry

Create or edit a `.md` file in the right folder. The file name is up to you (lowercase with dashes keeps things tidy); the title on the site comes from the front matter:

```markdown
---
title: Example entry
datetime: 2026-12-07
isIndex: false
---

Entry text goes here.
```

| Field | Required | Notes |
| --- | --- | --- |
| `title` | yes | Must be unique within its folder. Wrap it in quotes if it starts with a quote or looks like a number or date (`title: "2026-12-07"`). |
| `datetime` | no | `YYYY-MM-DD`. Leave it out (or write `Forgotten`) when the date is unknown. |
| `isIndex` | no | Journal only. `true` puts the entry under the journal’s index filter. Defaults to `false`. |
| `tags` | no | Topics, written `tags: [love, family]` (no `#`). Lower case. They become the Topic filter on the writings and journal pages, and each tag on a poem or entry can be clicked to filter by it. |
| `series` | no | Poems only. Poems with the same series name get their own tab on the writings page (for example `Dungeon Train`). |
| `part` | no | Poems only, needs `series`. Whole number giving the poem’s place in its series (1, 2, 3…), unique within the series. |

The body must not be empty. It is shown as plain text with its line breaks kept. Obsidian links such as `[[beauty]]` or `[[beauty|my notes on beauty]]` appear as plain words; embeds (`![[...]]`) are not supported and the build prints a warning for them.

Both pages have a filter bar: search (press `/`), time (year, then month), topic and, for poems, collection; for the journal, type (daily notes, reflections, index). Filters live in the URL, so a filtered view can be shared, and on phones they fold into a "Filters" drawer. Poems are listed newest first (or A to Z), then undated poems; a series tab lists its poems in `part` order. Each poem has a shareable link such as `writings.html#empty-expanse`, made from its title. Journal entries are grouped by year, render their Markdown (headings, lists, quotes, links), fold when long, and link the same way (`journal.html#2026-12-01`). A leading `## Notes` heading from Obsidian daily notes is hidden.

### Generating the JSON

```bash
python scripts/build_vault_content.py          # validate content/ and write the JSON
python scripts/build_vault_content.py --check  # validate only; fails if the JSON is out of date
```

No third-party packages are needed. If any entry is invalid (missing title, empty body, bad date, duplicate title, unknown front matter key), the script lists every problem and writes nothing.

You don’t have to run it before pushing: the deploy workflow builds the JSON itself, and **Build vault content** commits the regenerated files back to `main`.

Generated outputs:

- `public/data/vault-poems.json` — entries with `title`, `content`, `datetime`, and `tags`/`series`/`part` when set
- `public/data/vault-journal.json` also carries `tags` when set
- `public/data/vault-journal.json` — entries with `title`, `content`, `datetime`, `isIndex`
