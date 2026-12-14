/**
 * Journal page: entries grouped by year on a timeline, Markdown rendered,
 * long entries folded until opened.
 * Data: data/vault-journal.json ({ title, content, datetime, isIndex }).
 * Deep links: journal.html#entry-slug opens and scrolls to that entry.
 */
(function () {
  var U = window.TAEUtils;
  var el = U.el;
  var root = document.getElementById("journal-entries");
  var tabs = document.querySelectorAll("#journal-tabs .chip");
  var search = document.getElementById("journal-search");
  var countLabel = document.getElementById("journal-count");
  if (!root) return;

  var FOLD_WORDS = 160; // entries longer than this start folded
  var entries = [];
  var state = { filter: "journal", query: "" };

  function prepare(raw) {
    var seen = {};
    return raw
      .filter(function (e) {
        return e && e.title && e.content;
      })
      .map(function (e) {
        var iso = U.parseISODate(e.datetime);
        var slug = U.slugify(e.title);
        while (seen[slug]) slug += "-x";
        seen[slug] = true;
        var words = U.wordCount(e.content);
        return {
          title: String(e.title),
          content: String(e.content),
          iso: iso,
          isIndex: !!e.isIndex,
          slug: slug,
          words: words,
          minutes: U.readingMinutes(e.content),
          haystack: (e.title + "\n" + e.content).toLowerCase(),
        };
      })
      .sort(function (a, b) {
        if (a.iso !== b.iso) {
          if (!a.iso) return 1;
          if (!b.iso) return -1;
          return a.iso < b.iso ? 1 : -1;
        }
        return a.title.localeCompare(b.title, "en", { sensitivity: "base" });
      });
  }

  function visible() {
    return entries.filter(function (e) {
      if (state.filter === "journal" && e.isIndex) return false;
      if (state.filter === "indexes" && !e.isIndex) return false;
      return !state.query || e.haystack.indexOf(state.query) !== -1;
    });
  }

  function stamp(entry) {
    if (!entry.iso)
      return el("div", { className: "entry-stamp is-undated", "aria-hidden": "true" }, [
        el("span", { className: "stamp-day" }, "∅"),
        el("span", { className: "stamp-month" }, "forgotten"),
      ]);
    var p = U.dateParts(entry.iso);
    return el("time", { className: "entry-stamp", datetime: entry.iso }, [
      el("span", { className: "stamp-day" }, p.day.padStart(2, "0")),
      el("span", { className: "stamp-month" }, p.month),
      el("span", { className: "stamp-weekday" }, p.weekday),
    ]);
  }

  function renderEntry(entry, startOpen) {
    var bodyId = "entry-body-" + entry.slug;
    var foldable = entry.words > FOLD_WORDS;
    var isDateTitle = entry.iso && entry.title === entry.iso;
    var heading = isDateTitle ? U.formatDate(entry.iso) : entry.title;
    var meta = [];
    if (!isDateTitle && entry.iso) meta.push(U.formatDate(entry.iso));
    if (entry.isIndex) meta.push("index");
    meta.push(entry.minutes + " min read");

    var body = el(
      "div",
      { className: "entry-body md" + (foldable && !startOpen ? " is-folded" : ""), id: bodyId },
      // Daily notes open with an Obsidian "## Notes" heading; on the site it's noise.
      U.renderMarkdown(entry.content.replace(/^\s*#{1,6}\s+Notes\s*\n/i, "")),
    );

    var toggle = null;
    if (foldable) {
      toggle = el(
        "button",
        {
          type: "button",
          className: "entry-toggle",
          "aria-expanded": startOpen ? "true" : "false",
          "aria-controls": bodyId,
          on: {
            click: function () {
              var open = body.classList.toggle("is-folded") === false;
              toggle.setAttribute("aria-expanded", open ? "true" : "false");
              toggle.textContent = open ? "fold entry ↑" : "read full entry ↓";
              if (!open) article.scrollIntoView({ block: "nearest" });
            },
          },
        },
        startOpen ? "fold entry ↑" : "read full entry ↓",
      );
    }

    var article = el("article", { className: "journal-entry" + (entry.isIndex ? " is-index" : ""), id: entry.slug }, [
      stamp(entry),
      el("div", { className: "entry-card" }, [
        el("header", { className: "entry-head" }, [
          el("h3", { className: "entry-title" }, [
            heading,
            el("a", { className: "entry-permalink", href: "#" + entry.slug, "aria-label": "Link to " + heading }, "#"),
          ]),
          el("p", { className: "entry-meta" }, meta.join(" · ")),
        ]),
        body,
        toggle,
      ]),
    ]);
    return article;
  }

  function render() {
    var list = visible();
    var nouns = state.filter === "indexes" ? ["index", "indexes"] : ["entry", "entries"];
    countLabel.textContent =
      list.length + " " + nouns[list.length === 1 ? 0 : 1] +
      (state.query ? " matching “" + state.query + "”" : "");

    if (!list.length) {
      U.replaceChildren(root, el("p", { className: "journal-empty" }, "Nothing here matches. Try another word or filter."));
      return;
    }

    var target = decodeURIComponent((location.hash || "").slice(1));
    var groups = [];
    list.forEach(function (entry) {
      var key = entry.iso ? entry.iso.slice(0, 4) : "Undated";
      var group = groups[groups.length - 1];
      if (!group || group.key !== key) groups.push((group = { key: key, items: [] }));
      group.items.push(entry);
    });

    U.replaceChildren(
      root,
      groups.map(function (g) {
        return el("section", { className: "journal-year", "aria-label": g.key }, [
          el("h2", { className: "year-marker" }, [g.key, el("span", null, g.items.length + "")]),
          g.items.map(function (entry) {
            return renderEntry(entry, !!state.query || entry.slug === target);
          }),
        ]);
      }),
    );
    U.refreshStagger();
  }

  function scrollToHash() {
    var id = decodeURIComponent((location.hash || "").slice(1));
    if (!id) return;
    var node = document.getElementById(id);
    if (!node) return;
    var body = node.querySelector(".entry-body.is-folded");
    var toggle = node.querySelector(".entry-toggle");
    if (body && toggle) toggle.click();
    node.scrollIntoView({ block: "start" });
  }

  U.bindTabs(tabs, "data-journal-filter", function (value) {
    state.filter = value || "journal";
    render();
  });

  var timer;
  search.addEventListener("input", function () {
    window.clearTimeout(timer);
    timer = window.setTimeout(function () {
      state.query = search.value.trim().toLowerCase();
      render();
    }, 150);
  });

  window.addEventListener("hashchange", function () {
    var id = decodeURIComponent((location.hash || "").slice(1));
    var match = entries.filter(function (e) {
      return e.slug === id;
    })[0];
    // Switch filter if the linked entry is hidden by the current one.
    if (match && visible().indexOf(match) === -1) {
      state.query = "";
      search.value = "";
      tabs[2].click();
    }
    scrollToHash();
  });

  U.fetchJSON("data/vault-journal.json")
    .then(function (data) {
      if (!Array.isArray(data)) throw new Error("bad data");
      entries = prepare(data);
      var id = decodeURIComponent((location.hash || "").slice(1));
      var match = entries.filter(function (e) {
        return e.slug === id;
      })[0];
      if (match && match.isIndex) tabs[2].click();
      else render();
      scrollToHash();
    })
    .catch(function () {
      countLabel.textContent = "Journal unavailable";
      U.replaceChildren(root, el("p", { className: "journal-empty" }, "The journal couldn’t be loaded. Try refreshing in a moment."));
    });
})();
