/**
 * Journal page: a filterable timeline of entries.
 *
 * Data:   data/vault-journal.json ({ title, content, datetime, isIndex })
 * Types:  daily note (title is its date) · reflection (titled, usually undated) · index
 * URL:    ?q=&type=&topic=&year=&month=&order=oldest   #entry-slug
 * Keys:   / search
 */
(function () {
  var U = window.TAEUtils;
  var el = U.el;
  var $ = function (id) {
    return document.getElementById(id);
  };
  var root = $("journal-entries");
  if (!root) return;

  var search = $("journal-search");
  var orderSelect = $("journal-order");
  var expandBtn = $("journal-expand");
  var summary = $("journal-summary");
  var clearBtn = $("journal-clear");
  var railNav = $("journal-rail-nav");

  var FOLD_WORDS = 160; // entries longer than this start folded
  var TYPES = [
    { value: "daily", label: "Daily notes", one: "daily note" },
    { value: "reflection", label: "Reflections", one: "reflection" },
    { value: "index", label: "Index", one: "index" },
  ];
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  var entries = [];
  var shown = [];
  var fstate = { q: "" };
  var filters = null;
  var expandAll = false;
  var opened = {}; // slugs the reader unfolded by hand
  var order = new URLSearchParams(location.search).get("order") === "oldest" ? "oldest" : "newest";
  orderSelect.value = order;

  /* ---------- data ---------- */

  function prepare(raw) {
    var seen = {};
    var list = raw
      .filter(function (e) {
        return e && e.title && e.content;
      })
      .map(function (e) {
        var iso = U.parseISODate(e.datetime);
        var slug = U.slugify(e.title);
        while (seen[slug]) slug += "-x";
        seen[slug] = true;
        var title = String(e.title);
        var words = U.wordCount(e.content);
        return {
          title: title,
          content: String(e.content).replace(/^\s*#{1,6}\s+Notes\s*\n/i, ""), // Obsidian daily-note heading
          iso: iso,
          year: iso ? iso.slice(0, 4) : "undated",
          month: iso ? iso.slice(5, 7) : "",
          type: e.isIndex ? "index" : iso && title === iso ? "daily" : "reflection",
          slug: slug,
          words: words,
          minutes: U.readingMinutes(e.content),
          tags: Array.isArray(e.tags) ? e.tags.map(String) : [],
        };
      });
    linkIndexes(list);
    return list;
  }

  // In index entries, a list line that names another entry becomes a link to it.
  function linkIndexes(list) {
    var byTitle = {};
    list.forEach(function (e) {
      byTitle[e.title.toLowerCase()] = e;
    });
    var titles = Object.keys(byTitle).sort(function (a, b) {
      return b.length - a.length;
    });
    list.forEach(function (e) {
      var linkSuffix = e.type === "index";
      e.content = e.content
        .split("\n")
        .map(function (line) {
          var m = /^(\s*[-*+]\s+)(.*?)\s*$/.exec(line);
          if (!m || /\]\(/.test(m[2])) return line;
          var text = m[2].toLowerCase();
          for (var i = 0; i < titles.length; i++) {
            var t = titles[i];
            var target = byTitle[t];
            if (target === e) continue;
            var exact = text === t;
            var suffix = linkSuffix && text.length > t.length && text.slice(-t.length) === t && /\s/.test(text.charAt(text.length - t.length - 1));
            if (exact || suffix) {
              var cut = m[2].length - t.length;
              return m[1] + m[2].slice(0, cut) + "[" + m[2].slice(cut) + "](#" + target.slug + ")";
            }
          }
          return line;
        })
        .join("\n");
    });
  }

  function compare(a, b) {
    var dir = order === "oldest" ? -1 : 1;
    if (a.iso !== b.iso) {
      if (!a.iso) return 1; // undated always last
      if (!b.iso) return -1;
      return (a.iso < b.iso ? 1 : -1) * dir;
    }
    if (a.type !== b.type) return a.type === "index" ? -1 : b.type === "index" ? 1 : 0;
    return a.title.localeCompare(b.title, "en", { sensitivity: "base" });
  }

  /* ---------- rendering ---------- */

  function typeInfo(v) {
    return TYPES.filter(function (t) { return t.value === v; })[0];
  }

  function stamp(e) {
    if (!e.iso)
      return el("div", { className: "entry-stamp is-undated", "aria-hidden": "true" }, [
        el("span", { className: "stamp-day" }, e.type === "index" ? "≡" : "∅"),
        el("span", { className: "stamp-month" }, e.type === "index" ? "index" : "undated"),
      ]);
    var p = U.dateParts(e.iso);
    return el("time", { className: "entry-stamp", datetime: e.iso, "aria-hidden": "true" }, [
      el("span", { className: "stamp-day" }, p.day.padStart(2, "0")),
      el("span", { className: "stamp-month" }, p.month),
      el("span", { className: "stamp-weekday" }, p.weekday),
    ]);
  }

  function fullDate(iso) {
    var d = new Date(iso + "T00:00:00Z");
    return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
  }

  function renderEntry(e) {
    var bodyId = "body-" + e.slug;
    var foldable = e.words > FOLD_WORDS;
    var startOpen = expandAll || !!fstate.q || opened[e.slug] || decodeURIComponent(location.hash.slice(1)) === e.slug;
    var heading = e.type === "daily" ? fullDate(e.iso) : e.title;

    var body = el("div", { className: "entry-body md" + (foldable && !startOpen ? " is-folded" : ""), id: bodyId }, U.renderMarkdown(e.content));
    if (fstate.q) U.highlight(body, fstate.q);

    var article;
    var toggle = null;
    if (foldable) {
      var label = function (open) {
        return open ? "fold entry ↑" : "read full entry ↓  · " + e.words + " words";
      };
      toggle = el("button", {
        type: "button",
        className: "entry-toggle",
        "aria-expanded": startOpen ? "true" : "false",
        "aria-controls": bodyId,
        on: {
          click: function () {
            var open = body.classList.toggle("is-folded") === false;
            opened[e.slug] = open;
            toggle.setAttribute("aria-expanded", open ? "true" : "false");
            toggle.textContent = label(open);
            if (!open) article.scrollIntoView({ block: "nearest" });
          },
        },
      }, label(startOpen));
    }

    var meta = [el("span", { className: "entry-type is-" + e.type }, typeInfo(e.type).one)];
    if (e.type !== "daily" && e.iso) meta.push(el("span", null, U.formatDate(e.iso)));
    meta.push(el("span", null, e.words + " words"));
    meta.push(el("span", null, e.minutes + " min read"));

    article = el("article", { className: "journal-entry is-" + e.type, id: e.slug, "aria-labelledby": "h-" + e.slug }, [
      stamp(e),
      el("div", { className: "entry-card" }, [
        el("header", { className: "entry-head" }, [
          el("h3", { className: "entry-title", id: "h-" + e.slug }, [
            heading,
            el("a", { className: "entry-permalink", href: "#" + e.slug, "aria-label": "Permalink to " + heading }, "#"),
          ]),
          el("p", { className: "entry-meta" }, meta),
          e.tags.length
            ? el("p", { className: "tag-row", "aria-label": "Topics" }, e.tags.map(function (t) {
                return el("button", {
                  type: "button",
                  className: "tag-chip" + (fstate.topic === t ? " is-active" : ""),
                  "aria-pressed": fstate.topic === t ? "true" : "false",
                  title: "Show entries tagged " + t,
                  on: { click: function () { filters.set("topic", fstate.topic === t ? "" : t); } },
                }, "#" + t);
              }))
            : null,
        ]),
        body,
        toggle,
      ]),
    ]);
    return article;
  }

  function groupsOf(list) {
    // year → month (dated) or a single "Undated" group
    var years = [];
    list.forEach(function (e) {
      var y = years[years.length - 1];
      if (!y || y.key !== e.year) years.push((y = { key: e.year, label: e.iso ? e.year : "Undated", months: [], count: 0 }));
      var mKey = e.iso ? e.month : "--";
      var m = y.months[y.months.length - 1];
      if (!m || m.key !== mKey) y.months.push((m = { key: mKey, label: e.iso ? MONTHS[Number(e.month) - 1] : "Reflections and indexes", items: [] }));
      m.items.push(e);
      y.count++;
    });
    return years;
  }

  function render() {
    if (!shown.length) {
      U.replaceChildren(root, el("div", { className: "journal-empty" }, [
        el("p", null, "Nothing here matches."),
        el("button", { type: "button", className: "filter-clear", on: { click: function () { filters.clear(); } } }, "clear filters ✕"),
      ]));
      U.replaceChildren(railNav, []);
      return;
    }
    var years = groupsOf(shown);
    U.replaceChildren(
      root,
      years.map(function (y) {
        return el("section", { className: "journal-year", id: "y-" + y.key, "aria-labelledby": "yh-" + y.key }, [
          el("h2", { className: "year-marker", id: "yh-" + y.key }, [y.label, el("span", null, y.count + (y.count === 1 ? " entry" : " entries"))]),
          y.months.map(function (m) {
            return el("section", { className: "journal-month", id: "m-" + y.key + "-" + m.key }, [
              el("h3", { className: "month-marker" }, m.label),
              m.items.map(renderEntry),
            ]);
          }),
        ]);
      }),
    );
    // "On this page" navigator
    U.replaceChildren(
      railNav,
      el("ol", { className: "rail-years" }, years.map(function (y) {
        return el("li", null, [
          el("a", { href: "#y-" + y.key, className: "rail-year" }, [y.label, el("span", null, String(y.count))]),
          y.key === "undated" ? null : el("ol", { className: "rail-months" }, y.months.map(function (m) {
            return el("li", null, el("a", { href: "#m-" + y.key + "-" + m.key }, [m.label.slice(0, 3), el("span", null, String(m.items.length))]));
          })),
        ]);
      })),
    );
    U.refreshStagger();
  }

  function describe(state, filtered) {
    var bits = [];
    if (state.type) bits.push(typeInfo(state.type).label.toLowerCase());
    if (state.year) bits.push(state.year === "undated" ? "undated" : state.month ? MONTHS[Number(state.month) - 1] + " " + state.year : state.year);
    if (state.topic) bits.push("#" + state.topic);
    var text = "Showing " + shown.length + " of " + entries.length + " entries";
    if (bits.length) text += " · " + bits.join(", ");
    if (state.q) text += " · matching “" + state.q + "”";
    text += " · " + (order === "oldest" ? "oldest" : "newest") + " first";
    summary.textContent = text;
    clearBtn.hidden = !filtered;
  }

  function onFilter(list, state, filtered) {
    fstate = state;
    shown = list.slice().sort(compare);
    describe(state, filtered);
    render();
  }

  function scrollToHash() {
    var id = decodeURIComponent((location.hash || "").slice(1));
    if (!id) return;
    var node = document.getElementById(id);
    if (node) node.scrollIntoView({ block: "start" });
  }

  function start(data) {
    entries = prepare(data);
    var dated = entries.filter(function (e) { return e.iso; }).map(function (e) { return e.iso; }).sort();
    var counts = {};
    entries.forEach(function (e) { counts[e.type] = (counts[e.type] || 0) + 1; });
    $("journal-stats").textContent =
      entries.length + " entries · " +
      TYPES.filter(function (t) { return counts[t.value]; }).map(function (t) {
        return counts[t.value] + " " + (counts[t.value] === 1 ? t.one : t.label.toLowerCase());
      }).join(", ") +
      (dated.length ? " · " + dated[0].slice(0, 4) + "–" + dated[dated.length - 1].slice(0, 4) : "");

    // A link to a specific entry shouldn't be hidden by filters left in the URL.
    var target = decodeURIComponent((location.hash || "").slice(1));

    filters = TAEFilters.create({
      root: $("journal-facets"),
      drawer: $("journal-facet-drawer"),
      items: entries,
      search: { input: search, text: function (e) { return e.title + "\n" + e.content; } },
      facets: [
        {
          key: "type",
          label: "Type",
          any: "Everything",
          options: function () {
            return TYPES.map(function (t) { return { value: t.value, label: t.label }; });
          },
          test: function (e, v) { return e.type === v; },
        },
        {
          key: "topic",
          label: "Topic",
          any: "Any topic",
          options: function (items) {
            var counts = {};
            items.forEach(function (e) { e.tags.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; }); });
            return Object.keys(counts)
              .sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); })
              .map(function (t) { return { value: t, label: "#" + t }; });
          },
          test: function (e, v) { return e.tags.indexOf(v) !== -1; },
        },
        {
          key: "year",
          label: "Year",
          any: "Any year",
          options: function (items) {
            var ys = {};
            items.forEach(function (e) { if (e.iso) ys[e.year] = true; });
            return Object.keys(ys).sort().reverse().map(function (y) { return { value: y, label: y }; })
              .concat([{ value: "undated", label: "Undated" }]);
          },
          test: function (e, v) { return e.year === v; },
          resets: ["month"],
        },
        {
          key: "month",
          label: "Month",
          any: "Whole year",
          visible: function (s) { return !!s.year && s.year !== "undated"; },
          options: function (items, s) {
            var ms = {};
            items.forEach(function (e) { if (e.year === s.year) ms[e.month] = true; });
            return Object.keys(ms).sort().map(function (m) { return { value: m, label: MONTHS[Number(m) - 1].slice(0, 3) }; });
          },
          test: function (e, v) { return e.month === v; },
        },
      ],
      onChange: onFilter,
    });

    if (target && !document.getElementById(target) && entries.some(function (e) { return e.slug === target; })) filters.clear();
    scrollToHash();
  }

  /* ---------- wiring ---------- */

  $("journal-filters").addEventListener("submit", function (e) {
    e.preventDefault();
    var first = root.querySelector(".journal-entry");
    if (first) first.scrollIntoView({ block: "start" });
  });
  clearBtn.addEventListener("click", function () { filters.clear(); });

  orderSelect.addEventListener("change", function () {
    order = orderSelect.value;
    var p = new URLSearchParams(location.search);
    if (order === "newest") p.delete("order"); else p.set("order", order);
    var qs = p.toString();
    if (history.replaceState) history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    filters.refresh();
  });

  expandBtn.addEventListener("click", function () {
    expandAll = !expandAll;
    if (!expandAll) opened = {};
    expandBtn.setAttribute("aria-pressed", expandAll ? "true" : "false");
    expandBtn.querySelector("[data-label]").textContent = expandAll ? "fold long entries" : "expand all";
    render();
  });

  window.addEventListener("hashchange", function () {
    var id = decodeURIComponent((location.hash || "").slice(1));
    if (/^(y|m)-/.test(id)) return; // navigator jumps
    var match = entries.filter(function (e) { return e.slug === id; })[0];
    if (!match) return;
    opened[id] = true;
    if (shown.indexOf(match) === -1) filters.clear();
    else render();
    scrollToHash();
  });

  document.addEventListener("keydown", function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    var typing = e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName);
    if (e.key === "/" && !typing) {
      e.preventDefault();
      search.focus();
    } else if (e.key === "Escape" && e.target === search && search.value) {
      search.value = "";
      filters.set("q", "");
    }
  });

  U.fetchJSON("data/vault-journal.json")
    .then(function (data) {
      if (!Array.isArray(data)) throw new Error("bad data");
      start(data);
    })
    .catch(function () {
      summary.textContent = "Journal unavailable";
      U.replaceChildren(root, el("p", { className: "journal-empty" }, "The journal couldn’t be loaded. Try refreshing in a moment."));
    });
})();
