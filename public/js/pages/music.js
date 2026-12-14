/**
 * Music page ("Signal Booth").
 *   - Now playing and the weekly chart come from Last.fm (js/lastfm.js).
 *   - Curated tapes come from data/spotify-playlists.json, synced by GitHub Actions.
 *   - The spectrum analyser is js/spectrum-visualizer.js.
 */
(function () {
  var U = window.TAEUtils;
  var el = U.el;
  var nowRoot = document.getElementById("now-playing");
  var weeklyRoot = document.getElementById("weekly-tracks");
  if (!nowRoot || !weeklyRoot) return;

  var RECENT_REFRESH_MS = 2 * 60 * 1000;
  var PICK_COUNT = 3;
  var ROTATION_MS = 3 * 24 * 60 * 60 * 1000; // picks change every 3 days
  var SPOTIFY_MADE = /\/playlist\/37i9dQZ/; // Spotify's own playlists (same rule as the sync script)
  var client = null;

  /* ---------- shared bits ---------- */

  function httpUrl(raw) {
    var s = String(raw || "").trim();
    return /^https?:\/\//i.test(s) ? s : "";
  }

  function retryLine(className, message, onRetry) {
    return el("p", { className: className }, [
      message + " ",
      el("button", { type: "button", className: "retry-btn", on: { click: onRetry } }, "Retry"),
    ]);
  }

  function trackImage(images) {
    if (!Array.isArray(images)) return "";
    for (var i = images.length - 1; i >= 0; i--) {
      var url = httpUrl(images[i] && images[i]["#text"]);
      // Last.fm's grey star placeholder isn't worth showing.
      if (url && url.indexOf("2a96cbd8b46e442fc41c2b86b821562f") === -1) return url;
    }
    return "";
  }

  function spotifySearch(track, artist) {
    return "https://open.spotify.com/search/" + encodeURIComponent((track + " " + artist).trim());
  }

  /* ---------- now playing ---------- */

  function renderNow(t) {
    if (!t) {
      U.replaceChildren(nowRoot, el("p", { className: "music-status" }, "Nothing scrobbled recently. The receiver is quiet."));
      return;
    }
    var artist = (t.artist && (t.artist["#text"] || t.artist.name)) || "";
    var live = !!(t["@attr"] && t["@attr"].nowplaying === "true");
    var when = live ? "On air" : (t.date && t.date["#text"]) || "Recently played";
    var url = httpUrl(t.url) || "https://www.last.fm/user/" + encodeURIComponent(client.user);
    var art = trackImage(t.image);

    U.replaceChildren(
      nowRoot,
      el("div", { className: "now-card" + (live ? " is-live" : "") }, [
        el("a", { className: "now-artwrap", href: url, target: "_blank", rel: "noopener", "aria-hidden": "true", tabindex: "-1" }, [
          art
            ? el("img", { className: "now-art", src: art, alt: "", width: "220", height: "220", loading: "lazy" })
            : el("span", { className: "now-art now-art--blank" }, "♪"),
        ]),
        el("div", { className: "now-info" }, [
          el("span", { className: "now-status" + (live ? " is-live" : "") }, when),
          el("a", { className: "now-track", href: url, target: "_blank", rel: "noopener" }, t.name),
          artist ? el("span", { className: "now-artist" }, artist) : null,
          live
            ? el("span", { className: "now-eq", "aria-hidden": "true" }, [el("i"), el("i"), el("i"), el("i"), el("i")])
            : null,
          el("span", { className: "now-links" }, [
            el("a", { href: url, target: "_blank", rel: "noopener" }, "Last.fm"),
            " · ",
            el("a", { href: spotifySearch(t.name, artist), target: "_blank", rel: "noopener" }, "Find on Spotify"),
          ]),
        ]),
      ]),
    );
  }

  function loadNow() {
    return client
      .recentTrack()
      .then(renderNow)
      .catch(function (err) {
        U.replaceChildren(
          nowRoot,
          retryLine("music-status", TAELastfm.describeError(err) + " Last played is unavailable.", function () {
            U.replaceChildren(nowRoot, el("p", { className: "music-status" }, "Retrying…"));
            loadNow();
          }),
        );
      });
  }

  // Keep "now playing" fresh while the tab is visible, without piling up requests.
  function keepNowFresh() {
    window.setInterval(function () {
      if (document.visibilityState === "visible") loadNow();
    }, RECENT_REFRESH_MS);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") loadNow();
    });
  }

  /* ---------- weekly chart ---------- */

  function weeklyMessage(children) {
    U.replaceChildren(weeklyRoot, el("li", { className: "weekly-message" }, children));
  }

  // Width set through the CSSOM, not a style attribute, so a strict CSP can't strip it.
  function bar(fraction) {
    var fill = el("i");
    fill.style.width = Math.max(4, Math.round(fraction * 100)) + "%";
    return fill;
  }

  function renderWeekly(tracks) {
    if (!tracks.length) {
      weeklyMessage("No tracks scrobbled this week. Check back after some listening.");
      return;
    }
    var max = tracks.reduce(function (m, t) {
      return Math.max(m, Number(t.playcount) || 0);
    }, 1);
    U.replaceChildren(
      weeklyRoot,
      tracks.map(function (t, i) {
        var plays = Number(t.playcount) || 0;
        var artist = (t.artist && t.artist.name) || "Unknown artist";
        var url = httpUrl(t.url);
        return el("li", { className: "weekly-row" }, [
          el("span", { className: "weekly-rank", "aria-hidden": "true" }, String(i + 1).padStart(2, "0")),
          el("span", { className: "weekly-text" }, [
            url
              ? el("a", { className: "weekly-name", href: url, target: "_blank", rel: "noopener" }, t.name)
              : el("span", { className: "weekly-name" }, t.name),
            el("span", { className: "weekly-artist" }, artist),
          ]),
          el("span", { className: "weekly-plays" }, plays ? plays + (plays === 1 ? " play" : " plays") : ""),
          el("span", { className: "weekly-bar", "aria-hidden": "true" }, bar(plays / max)),
        ]);
      }),
    );
    U.refreshStagger();
  }

  function loadWeekly() {
    return client
      .weeklyTopTracks(8)
      .then(renderWeekly)
      .catch(function (err) {
        weeklyMessage(
          retryLine("weekly-retry", TAELastfm.describeError(err) + " The weekly chart is unavailable.", function () {
            weeklyMessage("Retrying…");
            loadWeekly();
          }),
        );
      });
  }

  /* ---------- curated tapes ---------- */

  function validPlaylistUrl(raw) {
    var s = String(raw || "").trim();
    var base = s.split("?")[0].split("#")[0];
    return /^https:\/\/open\.spotify\.com\/playlist\/[a-zA-Z0-9]{8,}$/.test(base) ? base : "";
  }

  function cleanPlaylists(all) {
    if (!Array.isArray(all)) return [];
    return all
      .map(function (p) {
        p = p || {};
        var ownerId = String(p.ownerId || "").trim().toLowerCase();
        var url = validPlaylistUrl(p.url);
        if (!url || !p.name || ownerId === "spotify" || SPOTIFY_MADE.test(url) || p.inLibrary === false) return null;
        var desc = U.stripHtml(p.description || "");
        return { name: String(p.name), url: url, description: desc === "null" ? "" : desc };
      })
      .filter(Boolean);
  }

  function hashString(input) {
    var h = 2166136261;
    for (var i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h += (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24);
    }
    return h >>> 0;
  }

  function seededRng(seed) {
    var x = seed >>> 0;
    return function () {
      x += 0x6d2b79f5;
      var t = x;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Same picks for every visitor within a 3-day window.
  function rotatingPicks(pool) {
    var cycle = Math.floor(Date.now() / ROTATION_MS);
    var seed = "cycle:" + cycle + "|" + pool.map(function (p) { return p.url; }).join("|");
    var rng = seededRng(hashString(seed));
    var copy = pool.slice();
    for (var j = copy.length - 1; j > 0; j--) {
      var k = Math.floor(rng() * (j + 1));
      var tmp = copy[j];
      copy[j] = copy[k];
      copy[k] = tmp;
    }
    return { picks: copy.slice(0, PICK_COUNT), nextChange: new Date((cycle + 1) * ROTATION_MS) };
  }

  function tapeCard(p, n) {
    return el("article", { className: "tape-card" }, [
      el("span", { className: "tape-side", "aria-hidden": "true" }, "side " + "ABC".charAt(n)),
      el("h3", { className: "tape-name" }, el("a", { href: p.url, target: "_blank", rel: "noopener noreferrer" }, p.name)),
      p.description ? el("p", { className: "tape-desc" }, p.description) : null,
      el("span", { className: "tape-reels", "aria-hidden": "true" }, [el("i"), el("i")]),
    ]);
  }

  function initTapes() {
    var picksRoot = document.getElementById("tape-picks");
    var status = document.getElementById("tapes-status");
    var shelf = document.getElementById("tape-shelf");
    var list = document.getElementById("tape-list");
    var filter = document.getElementById("tape-filter");
    var count = document.getElementById("tape-shelf-count");
    if (!picksRoot) return;

    U.fetchJSON("data/spotify-playlists.json")
      .then(function (data) {
        var pool = cleanPlaylists(data).sort(function (a, b) {
          return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
        });
        if (!pool.length) {
          status.textContent = "no tapes yet";
          U.replaceChildren(picksRoot, el("p", { className: "music-status" }, "No synced playlists from my library yet."));
          return;
        }
        var r = rotatingPicks(pool);
        status.textContent = "today’s picks · rotate " + U.formatDate(r.nextChange.toISOString().slice(0, 10));
        U.replaceChildren(picksRoot, r.picks.map(tapeCard));

        count.textContent = pool.length + " tapes";
        function renderList() {
          var q = filter.value.trim().toLowerCase();
          var shown = pool.filter(function (p) {
            return !q || p.name.toLowerCase().indexOf(q) !== -1;
          });
          U.replaceChildren(
            list,
            shown.length
              ? shown.map(function (p) {
                  return el("li", null, el("a", { href: p.url, target: "_blank", rel: "noopener noreferrer" }, p.name));
                })
              : el("li", { className: "tape-none" }, "No tapes match."),
          );
        }
        filter.addEventListener("input", renderList);
        renderList();
        shelf.hidden = false;
        U.refreshStagger();
      })
      .catch(function () {
        status.textContent = "unavailable";
        U.replaceChildren(picksRoot, el("p", { className: "music-status" }, "Couldn’t load the synced playlists."));
      });
  }

  /* ---------- start ---------- */

  initTapes();

  var canvas = document.getElementById("spectrum-canvas");
  if (canvas && window.TAE_SPECTRUM) window.TAE_SPECTRUM.attach(canvas);

  U.fetchJSON("data/lastfm-config.json")
    .then(function (cfg) {
      client = TAELastfm.create(cfg);
      keepNowFresh();
      return Promise.all([loadNow(), loadWeekly()]);
    })
    .catch(function () {
      if (client) return;
      U.replaceChildren(nowRoot, el("p", { className: "music-status" }, "Couldn’t load the Last.fm settings."));
      weeklyMessage("Check data/lastfm-config.json.");
    });
})();
