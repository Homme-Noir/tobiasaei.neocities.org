/**
 * Writings page: an index of poems beside a reader.
 * Data: data/vault-poems.json ({ title, content, datetime, series?, part? }).
 * Deep links: writings.html#poem-slug opens that poem.
 */
(function () {
  var U = window.TAEUtils;
  var el = U.el;
  var index = document.getElementById("writings-index");
  var reader = document.getElementById("poem-reader");
  var tabsRow = document.getElementById("writings-tabs");
  var search = document.getElementById("writings-search");
  var sortSelect = document.getElementById("writings-sort");
  var countLabel = document.getElementById("writings-count");
  if (!index || !reader) return;

  var poems = [];
  var state = { collection: "all", query: "", sort: "newest", current: null };

  function prepare(raw) {
    var seen = {};
    return raw
      .filter(function (p) {
        return p && p.title && p.content;
      })
      .map(function (p) {
        var slug = U.slugify(p.title);
        while (seen[slug]) slug += "-x";
        seen[slug] = true;
        var iso = U.parseISODate(p.datetime);
        return {
          title: String(p.title),
          content: String(p.content),
          iso: iso,
          dateLabel: iso ? U.formatDate(iso) : "date forgotten",
          series: p.series ? String(p.series) : "",
          part: Number(p.part) || 0,
          slug: slug,
          lines: String(p.content).split("\n").filter(function (l) {
            return l.trim();
          }).length,
          haystack: (p.title + "\n" + p.content).toLowerCase(),
        };
      });
  }

  function compare(a, b) {
    if (state.sort === "title")
      return a.title.localeCompare(b.title, "en", { sensitivity: "base" });
    // Within a series, keep reading order.
    if (a.series && a.series === b.series && a.part && b.part) return a.part - b.part;
    if (a.iso !== b.iso) {
      if (!a.iso) return 1;
      if (!b.iso) return -1;
      return a.iso < b.iso ? 1 : -1;
    }
    return a.title.localeCompare(b.title, "en", { sensitivity: "base" });
  }

  function visible() {
    var q = state.query;
    return poems
      .filter(function (p) {
        if (state.collection !== "all" && p.series !== state.collection) return false;
        return !q || p.haystack.indexOf(q) !== -1;
      })
      .sort(state.collection === "all" ? compare : function (a, b) {
        return (a.part || 999) - (b.part || 999) || compare(a, b);
      });
  }

  function buildTabs() {
    var names = [];
    poems.forEach(function (p) {
      if (p.series && names.indexOf(p.series) === -1) names.push(p.series);
    });
    names.sort();
    names.forEach(function (name) {
      tabsRow.appendChild(
        el(
          "button",
          {
            type: "button",
            role: "tab",
            "aria-selected": "false",
            "aria-controls": "writings-index",
            className: "chip",
            dataset: { collection: name },
          },
          "[" + name + "]",
        ),
      );
    });
    U.bindTabs(tabsRow.querySelectorAll(".chip"), "data-collection", function (value) {
      state.collection = value || "all";
      renderIndex();
      var list = visible();
      if (list.length && (!state.current || list.indexOf(state.current) === -1)) open(list[0], false);
    });
  }

  function renderIndex() {
    var list = visible();
    countLabel.textContent =
      list.length === poems.length ? poems.length + " poems" : list.length + " of " + poems.length;
    if (!list.length) {
      U.replaceChildren(index, el("li", { className: "index-empty" }, "No poems match “" + state.query + "”."));
      return;
    }
    U.replaceChildren(
      index,
      list.map(function (p) {
        var meta = [p.iso ? p.iso : "undated", p.lines + " lines"];
        return el("li", null, [
          el(
            "a",
            {
              href: "#" + p.slug,
              className: "index-link" + (p === state.current ? " is-current" : ""),
              "aria-current": p === state.current ? "true" : null,
              on: {
                click: function (e) {
                  e.preventDefault();
                  open(p, true);
                },
              },
            },
            [
              el("span", { className: "index-title" }, p.title),
              p.series
                ? el("span", { className: "index-series" }, p.series + (p.part ? " · " + p.part : ""))
                : null,
              el("span", { className: "index-meta" }, meta.join(" · ")),
            ],
          ),
        ]);
      }),
    );
  }

  function neighbour(step) {
    var list = visible();
    var i = list.indexOf(state.current);
    return i === -1 ? null : list[i + step] || null;
  }

  function navButton(p, label, rel) {
    if (!p)
      return el("span", { className: "poem-nav-link is-empty", "aria-hidden": "true" });
    return el(
      "a",
      {
        href: "#" + p.slug,
        className: "poem-nav-link",
        rel: rel,
        on: {
          click: function (e) {
            e.preventDefault();
            open(p, true);
          },
        },
      },
      [el("span", { className: "poem-nav-dir" }, label), el("span", { className: "poem-nav-title" }, p.title)],
    );
  }

  function renderReader(p) {
    var meta = [
      el("time", { datetime: p.iso || null }, p.dateLabel),
      el("span", null, p.lines + " lines"),
    ];
    if (p.series) meta.unshift(el("span", { className: "poem-series" }, p.series + (p.part ? " · part " + p.part : "")));
    U.replaceChildren(reader, [
      el("header", { className: "poem-head" }, [
        el("p", { className: "poem-kicker" }, "Poetry"),
        el("h2", { className: "poem-title", id: "poem-title" }, p.title),
        el("p", { className: "poem-meta" }, meta),
      ]),
      el("div", { className: "poem-body" }, U.renderPoem(p.content)),
      el("nav", { className: "poem-nav", "aria-label": "Next and previous poems" }, [
        navButton(neighbour(-1), "← previous", "prev"),
        navButton(neighbour(1), "next →", "next"),
      ]),
    ]);
    reader.setAttribute("aria-labelledby", "poem-title");
  }

  function open(p, fromUser) {
    state.current = p;
    renderReader(p);
    renderIndex();
    if (fromUser) {
      if (history.replaceState) history.replaceState(null, "", "#" + p.slug);
      var top = reader.getBoundingClientRect().top;
      if (top < 0 || top > window.innerHeight * 0.6) reader.scrollIntoView({ block: "start" });
      reader.focus({ preventScroll: true });
    }
    var current = index.querySelector(".is-current");
    if (current && current.scrollIntoView) current.scrollIntoView({ block: "nearest" });
  }

  function fromHash() {
    var slug = decodeURIComponent((location.hash || "").slice(1));
    for (var i = 0; i < poems.length; i++) if (poems[i].slug === slug) return poems[i];
    return null;
  }

  function showError(message) {
    countLabel.textContent = "unavailable";
    U.replaceChildren(reader, el("p", { className: "poem-loading" }, message));
  }

  U.fetchJSON("data/vault-poems.json")
    .then(function (data) {
      if (!Array.isArray(data) || !data.length) throw new Error("empty");
      poems = prepare(data);
      buildTabs();
      var list = visible();
      open(fromHash() || list[0], false);
      U.refreshStagger();
    })
    .catch(function () {
      showError("The poems couldn’t be loaded. Try refreshing in a moment.");
    });

  var searchTimer;
  search.addEventListener("input", function () {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(function () {
      state.query = search.value.trim().toLowerCase();
      renderIndex();
    }, 120);
  });

  sortSelect.addEventListener("change", function () {
    state.sort = sortSelect.value;
    renderIndex();
    if (state.current) renderReader(state.current);
  });

  window.addEventListener("hashchange", function () {
    var p = fromHash();
    if (p && p !== state.current) open(p, false);
  });

  document.addEventListener("keydown", function (e) {
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      if (!reader.contains(document.activeElement) && document.activeElement !== document.body) return;
      var p = neighbour(e.key === "ArrowRight" ? 1 : -1);
      if (p) open(p, true);
    }
  });
})();
