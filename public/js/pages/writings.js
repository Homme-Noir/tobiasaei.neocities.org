/**
 * Writings page: a filterable index of poems beside a reader.
 *
 * Data:   data/vault-poems.json ({ title, content, datetime, series?, part? })
 * URL:    ?q=&collection=&topic=&year=&month=&sort=  (filters)   #poem-slug (open poem)
 * Keys:   / search · ← → previous/next · r random poem
 */
(function () {
  var U = window.TAEUtils;
  var el = U.el;
  var $ = function (id) {
    return document.getElementById(id);
  };
  var index = $("writings-index");
  var reader = $("poem-reader");
  if (!index || !reader) return;

  var drawer = $("index-drawer");
  var search = $("writings-search");
  var sortSelect = $("writings-sort");
  var summary = $("writings-summary");
  var clearBtn = $("writings-clear");
  var countLabel = $("writings-count");
  var narrow = window.matchMedia("(max-width: 820px)");

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var SORTS = {
    newest: { label: "newest first", group: "year" },
    oldest: { label: "oldest first", group: "year" },
    title: { label: "a → z", group: "letter" },
    longest: { label: "longest first", group: "length" },
  };

  var poems = [];
  var shown = [];
  var filters = null;
  var fstate = { q: "" }; // latest filter state (set before filters is assigned)
  var current = null;
  var sort = new URLSearchParams(location.search).get("sort");
  if (!SORTS[sort]) sort = "newest";
  sortSelect.value = sort;

  /* ---------- data ---------- */

  function prepare(raw) {
    var seen = {};
    var seriesSize = {};
    raw.forEach(function (p) {
      if (p && p.series) seriesSize[p.series] = (seriesSize[p.series] || 0) + 1;
    });
    return raw
      .filter(function (p) {
        return p && p.title && p.content;
      })
      .map(function (p) {
        var slug = U.slugify(p.title);
        while (seen[slug]) slug += "-x";
        seen[slug] = true;
        var iso = U.parseISODate(p.datetime);
        var lines = String(p.content).split("\n").filter(function (l) {
          return l.trim();
        }).length;
        return {
          title: String(p.title),
          content: String(p.content),
          iso: iso,
          year: iso ? iso.slice(0, 4) : "undated",
          month: iso ? iso.slice(5, 7) : "",
          tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
          series: p.series ? String(p.series) : "",
          part: Number(p.part) || 0,
          seriesSize: p.series ? seriesSize[p.series] : 0,
          slug: slug,
          lines: lines,
          words: U.wordCount(p.content),
        };
      });
  }

  function byTitle(a, b) {
    return a.title.localeCompare(b.title, "en", { sensitivity: "base" });
  }

  function byDate(dir) {
    return function (a, b) {
      if (a.series && a.series === b.series) return (a.part - b.part) * dir;
      if (a.iso !== b.iso) {
        if (!a.iso) return 1; // undated always last
        if (!b.iso) return -1;
        return (a.iso < b.iso ? 1 : -1) * dir;
      }
      return byTitle(a, b);
    };
  }

  function sorted(list) {
    var cmp =
      sort === "title" ? byTitle
      : sort === "longest" ? function (a, b) { return b.lines - a.lines || byTitle(a, b); }
      : byDate(sort === "oldest" ? -1 : 1);
    // A collection filter shows the series in reading order.
    if (fstate.collection && fstate.collection !== "standalone" && sort !== "title")
      cmp = function (a, b) { return a.part - b.part || byTitle(a, b); };
    return list.slice().sort(cmp);
  }

  function groupLabel(p) {
    var mode = SORTS[sort].group;
    if (fstate.collection && fstate.collection !== "standalone") return p.series;
    if (mode === "letter") {
      var c = p.title.normalize("NFKD").replace(/[̀-ͯ]/g, "").charAt(0).toUpperCase();
      return /[A-Z]/.test(c) ? c : "#";
    }
    if (mode === "length") return "Longest first";
    return p.iso ? p.year : "Undated";
  }

  /* ---------- index ---------- */

  function renderIndex() {
    var q = fstate.q;
    countLabel.textContent = shown.length + " / " + poems.length;
    if (!shown.length) {
      U.replaceChildren(index, el("p", { className: "index-empty" }, "Nothing matches. Loosen a filter or clear them."));
      return;
    }
    var groups = [];
    shown.forEach(function (p) {
      var label = groupLabel(p);
      var g = groups[groups.length - 1];
      if (!g || g.label !== label) groups.push((g = { label: label, items: [] }));
      g.items.push(p);
    });
    U.replaceChildren(
      index,
      groups.map(function (g) {
        return el("section", { className: "index-group" }, [
          el("h3", { className: "index-group-label" }, [g.label, el("span", null, String(g.items.length))]),
          el("ol", { className: "index-list" }, g.items.map(function (p) {
            var meta = [];
            if (p.series) meta.push(el("span", { className: "index-series" }, p.series + " " + p.part));
            meta.push(el("span", null, p.iso ? U.formatDate(p.iso).replace(/^\w+ /, "") : "undated"));
            meta.push(el("span", null, p.lines + " ln"));
            if (p.tags.length) meta.push(el("span", { className: "index-tags" }, p.tags.map(function (t) { return "#" + t; }).join(" ")));
            var snippet = q ? U.matchSnippet(p.content, q) : "";
            var link = el(
              "a",
              {
                href: "#" + p.slug,
                className: "index-link" + (p === current ? " is-current" : ""),
                "aria-current": p === current ? "true" : null,
                on: {
                  click: function (e) {
                    e.preventDefault();
                    open(p, true);
                  },
                },
              },
              [
                el("span", { className: "index-title" }, p.title),
                el("span", { className: "index-meta" }, meta),
                snippet ? el("span", { className: "index-snippet" }, snippet) : null,
              ],
            );
            if (q) U.highlight(link, q);
            return el("li", null, link);
          })),
        ]);
      }),
    );
    var cur = index.querySelector(".is-current");
    if (cur && !narrow.matches) {
      var box = index.getBoundingClientRect();
      var r = cur.getBoundingClientRect();
      if (r.top < box.top || r.bottom > box.bottom) index.scrollTop += r.top - box.top - 40;
    }
  }

  /* ---------- reader ---------- */

  function navLink(p, label, rel) {
    if (!p) return el("span", { className: "poem-nav-link is-empty", "aria-hidden": "true" });
    return el("a", {
      href: "#" + p.slug,
      className: "poem-nav-link",
      rel: rel,
      on: { click: function (e) { e.preventDefault(); open(p, true); } },
    }, [el("span", { className: "poem-nav-dir" }, label), el("span", { className: "poem-nav-title" }, p.title)]);
  }

  function copyLink(btn) {
    var url = location.href.split("#")[0].split("?")[0] + "#" + current.slug;
    var done = function (ok) {
      btn.textContent = ok ? "link copied ✓" : "copy failed";
      window.setTimeout(function () { btn.textContent = "copy link"; }, 1800);
    };
    if (navigator.clipboard && navigator.clipboard.writeText)
      navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(false); });
    else done(false);
  }

  function renderReader() {
    var p = current;
    if (!p) {
      U.replaceChildren(reader, [
        el("p", { className: "poem-loading" }, "No poems match these filters."),
        el("button", { type: "button", className: "filter-clear", on: { click: function () { filters.clear(); } } }, "clear filters ✕"),
      ]);
      return;
    }
    var pos = shown.indexOf(p);
    var kicker = p.series ? p.series + " · part " + p.part + " of " + p.seriesSize : "Poetry";
    var meta = [
      el("time", { datetime: p.iso || null }, p.iso ? U.formatDate(p.iso) : "date forgotten"),
      el("span", null, p.lines + " lines"),
      el("span", null, p.words + " words"),
      el("span", null, "~" + Math.max(1, Math.round(p.words / 130)) + " min"),
    ];
    var copyBtn = el("button", { type: "button", className: "poem-tool", on: { click: function () { copyLink(copyBtn); } } }, "copy link");
    var body = el("div", { className: "poem-body" }, U.renderPoem(p.content));
    if (fstate.q) U.highlight(body, fstate.q);

    U.replaceChildren(reader, [
      el("header", { className: "poem-head" }, [
        el("p", { className: "poem-kicker" + (p.series ? " is-series" : "") }, kicker),
        el("h2", { className: "poem-title", id: "poem-title" }, p.title),
        el("p", { className: "poem-meta" }, meta),
        tagChips(p.tags),
        el("div", { className: "poem-tools" }, [
          copyBtn,
          el("button", { type: "button", className: "poem-tool", on: { click: randomPoem } }, "↯ another"),
        ]),
      ]),
      body,
      el("nav", { className: "poem-nav", "aria-label": "Previous and next poem" }, [
        navLink(shown[pos - 1], "← previous", "prev"),
        el("span", { className: "poem-position" }, pos === -1 ? "outside filters" : pos + 1 + " / " + shown.length),
        navLink(shown[pos + 1], "next →", "next"),
      ]),
      el("p", { className: "poem-keys", "aria-hidden": "true" }, "← → turn pages · / search · r random"),
    ]);
    reader.setAttribute("aria-labelledby", "poem-title");
  }

  function open(p, fromUser) {
    current = p;
    renderReader();
    renderIndex();
    if (!fromUser) return;
    if (history.replaceState) history.replaceState(null, "", location.pathname + location.search + "#" + p.slug);
    if (narrow.matches) drawer.open = false;
    var top = reader.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.5) reader.scrollIntoView({ block: "start" });
    reader.focus({ preventScroll: true });
  }

  function randomPoem() {
    var pool = shown.length > 1 ? shown : poems;
    var next = current;
    while (pool.length > 1 && next === current) next = pool[Math.floor(Math.random() * pool.length)];
    open(next, true);
  }

  /* ---------- filters ---------- */

  function describe(list, state, filtered) {
    var bits = [];
    if (state.collection) bits.push(state.collection === "standalone" ? "standalone" : state.collection);
    if (state.topic) bits.push("#" + state.topic);
    if (state.year) bits.push(state.year === "undated" ? "undated" : state.month ? "from " + MONTHS[Number(state.month) - 1] + " " + state.year : "from " + state.year);
    var text = "Showing " + list.length + " of " + poems.length + " poems";
    if (bits.length) text += " · " + bits.join(", ");
    if (state.q) text += " · matching “" + state.q + "”";
    text += " · " + SORTS[sort].label;
    summary.textContent = text;
    clearBtn.hidden = !filtered;
  }

  function onFilter(list, state, filtered) {
    fstate = state;
    shown = sorted(list);
    describe(shown, state, filtered);
    if (!shown.length) current = null;
    else if (!current || shown.indexOf(current) === -1) current = fromHash(shown) || shown[0];
    renderReader();
    renderIndex();
  }

  function fromHash(pool) {
    var slug = decodeURIComponent((location.hash || "").slice(1));
    for (var i = 0; i < pool.length; i++) if (pool[i].slug === slug) return pool[i];
    return null;
  }

  // Topics ordered by how many poems carry them, then alphabetically.
  function topicOptions(items) {
    var counts = {};
    items.forEach(function (p) { p.tags.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; }); });
    return Object.keys(counts)
      .sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); })
      .map(function (t) { return { value: t, label: "#" + t }; });
  }

  function tagChips(tags) {
    if (!tags.length) return null;
    return el("p", { className: "tag-row", "aria-label": "Topics" }, tags.map(function (t) {
      return el("button", {
        type: "button",
        className: "tag-chip" + (fstate.topic === t ? " is-active" : ""),
        "aria-pressed": fstate.topic === t ? "true" : "false",
        title: "Show poems tagged " + t,
        on: { click: function () { filters.set("topic", fstate.topic === t ? "" : t); } },
      }, "#" + t);
    }));
  }

  function start(data) {
    poems = prepare(data);
    var seriesNames = [];
    poems.forEach(function (p) {
      if (p.series && seriesNames.indexOf(p.series) === -1) seriesNames.push(p.series);
    });
    var dated = poems.filter(function (p) { return p.iso; }).map(function (p) { return p.year; }).sort();
    $("writings-stats").textContent =
      poems.length + " poems · " + seriesNames.length + " series" +
      (dated.length
        ? " · " + dated.length + " dated (" + (dated[0] === dated[dated.length - 1] ? dated[0] : dated[0] + "–" + dated[dated.length - 1]) + ")"
        : "") +
      " · " + poems.filter(function (p) { return !p.iso; }).length + " undated";

    // Opening a link to a poem shouldn't be blocked by filters left in the URL.
    var linked = fromHash(poems);

    filters = TAEFilters.create({
      root: $("writings-facets"),
      drawer: $("writings-facet-drawer"),
      items: poems,
      search: { input: search, text: function (p) { return p.title + "\n" + p.content; } },
      facets: [
        {
          key: "collection",
          label: "Collection",
          any: "Everything",
          options: function () {
            return seriesNames.map(function (s) { return { value: s, label: s }; })
              .concat([{ value: "standalone", label: "Standalone" }]);
          },
          test: function (p, v) { return v === "standalone" ? !p.series : p.series === v; },
        },
        {
          key: "topic",
          label: "Topic",
          any: "Any topic",
          options: function (items) { return topicOptions(items); },
          test: function (p, v) { return p.tags.indexOf(v) !== -1; },
        },
        {
          key: "year",
          label: "Written",
          any: "Any time",
          options: function (items) {
            var years = {};
            items.forEach(function (p) { if (p.iso) years[p.year] = true; });
            return Object.keys(years).sort().reverse()
              .map(function (y) { return { value: y, label: y }; })
              .concat([{ value: "undated", label: "Undated" }]);
          },
          test: function (p, v) { return p.year === v; },
          resets: ["month"],
        },
        {
          key: "month",
          label: "Month",
          any: "Whole year",
          visible: function (s) { return !!s.year && s.year !== "undated"; },
          options: function (items, s) {
            var ms = {};
            items.forEach(function (p) { if (p.year === s.year) ms[p.month] = true; });
            return Object.keys(ms).sort().map(function (m) { return { value: m, label: MONTHS[Number(m) - 1].slice(0, 3) }; });
          },
          test: function (p, v) { return p.month === v; },
        },
      ],
      onChange: onFilter,
    });
    if (linked && shown.indexOf(linked) === -1) filters.clear();
    if (linked) open(linked, false);
    U.refreshStagger();
  }

  /* ---------- wiring ---------- */

  $("writings-filters").addEventListener("submit", function (e) {
    e.preventDefault();
    if (shown[0]) open(shown[0], true);
  });
  clearBtn.addEventListener("click", function () { filters.clear(); });
  $("random-poem").addEventListener("click", randomPoem);

  sortSelect.addEventListener("change", function () {
    sort = sortSelect.value;
    var p = new URLSearchParams(location.search);
    if (sort === "newest") p.delete("sort"); else p.set("sort", sort);
    var qs = p.toString();
    if (history.replaceState) history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    filters.refresh();
  });

  // The index is a drawer on phones and an always-open panel on wider screens.
  function syncDrawer() { drawer.open = !narrow.matches; }
  syncDrawer();
  if (narrow.addEventListener) narrow.addEventListener("change", syncDrawer);
  drawer.querySelector("summary").addEventListener("click", function (e) {
    if (!narrow.matches) e.preventDefault();
  });

  window.addEventListener("hashchange", function () {
    var p = fromHash(poems);
    if (!p || p === current) return;
    if (shown.indexOf(p) === -1) filters.clear();
    open(p, false);
  });

  document.addEventListener("keydown", function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    var typing = e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName);
    if (e.key === "/" && !typing) {
      e.preventDefault();
      search.focus();
      return;
    }
    if (e.key === "Escape" && e.target === search && search.value) {
      search.value = "";
      filters.set("q", "");
      return;
    }
    if (typing || !current) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      var p = shown[shown.indexOf(current) + (e.key === "ArrowRight" ? 1 : -1)];
      if (p) open(p, true);
    } else if (e.key === "r") randomPoem();
  });

  U.fetchJSON("data/vault-poems.json")
    .then(function (data) {
      if (!Array.isArray(data) || !data.length) throw new Error("empty");
      start(data);
    })
    .catch(function () {
      countLabel.textContent = "–";
      U.replaceChildren(reader, el("p", { className: "poem-loading" }, "The poems couldn’t be loaded. Try refreshing in a moment."));
    });
})();
