/**
 * Shared helpers for the data-driven pages (writings, journal, music, photography).
 *
 * Everything that puts user or API text on the page goes through `el()` or
 * text nodes, so content is never parsed as HTML.
 */
(function () {
  var dateFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  /* ---------- DOM ---------- */

  /**
   * Build an element.
   *   el("a", { className: "x", href: "...", text: "hi", on: { click: fn } }, [children])
   * Keys: className, text, attrs {}, dataset {}, on {}; any other key is set as an
   * attribute (null/false skips it, true sets ""). There is deliberately no html key.
   */
  function el(tag, props, children) {
    var node = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (key) {
      var value = props[key];
      if (value === null || value === undefined || value === false) return;
      if (key === "className") node.className = value;
      else if (key === "text") node.textContent = String(value);
      else if (key === "on")
        Object.keys(value).forEach(function (evt) {
          node.addEventListener(evt, value[evt]);
        });
      else if (key === "dataset")
        Object.keys(value).forEach(function (k) {
          node.dataset[k] = value[k];
        });
      else if (key === "attrs")
        Object.keys(value).forEach(function (k) {
          if (value[k] !== null && value[k] !== undefined && value[k] !== false)
            node.setAttribute(k, value[k] === true ? "" : String(value[k]));
        });
      else node.setAttribute(key, value === true ? "" : String(value));
    });
    append(node, children);
    return node;
  }

  function append(parent, children) {
    if (children === null || children === undefined || children === false)
      return parent;
    if (!Array.isArray(children)) children = [children];
    children.forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      if (Array.isArray(child)) append(parent, child);
      else if (typeof child === "string" || typeof child === "number")
        parent.appendChild(document.createTextNode(String(child)));
      else parent.appendChild(child);
    });
    return parent;
  }

  function replaceChildren(parent, children) {
    parent.textContent = "";
    return append(parent, children);
  }

  /** Kept for older callers; prefer el()/text nodes. */
  function escapeHtml(value) {
    var div = document.createElement("div");
    div.textContent = String(value == null ? "" : value);
    return div.innerHTML;
  }

  function stripHtml(value) {
    var doc = new DOMParser().parseFromString(String(value || ""), "text/html");
    return (doc.body.textContent || "").trim();
  }

  /* ---------- data ---------- */

  function fetchJSON(url) {
    return fetch(url, { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error(url + " returned " + res.status);
      return res.json();
    });
  }

  function slugify(text) {
    var s = String(text || "")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return s || "entry";
  }

  /** "2026-12-01" for ISO dates, "" for "Forgotten", blanks and nonsense. */
  function parseISODate(text) {
    var value = String(text || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
    var ms = Date.parse(value + "T00:00:00Z");
    return Number.isFinite(ms) ? value : "";
  }

  function dateParts(iso) {
    var d = new Date(iso + "T00:00:00Z");
    var parts = {};
    dateFormatter.formatToParts(d).forEach(function (p) {
      parts[p.type] = p.value;
    });
    return parts; // { weekday, day, month, year }
  }

  /** "Mon 1 Dec 2026", or the original text when it isn't an ISO date. */
  function formatDate(value) {
    var iso = parseISODate(value);
    if (!iso) return String(value || "Forgotten");
    var p = dateParts(iso);
    return p.weekday + " " + p.day + " " + p.month + " " + p.year;
  }

  function wordCount(text) {
    var m = String(text || "").match(/\S+/g);
    return m ? m.length : 0;
  }

  function readingMinutes(text) {
    return Math.max(1, Math.round(wordCount(text) / 220));
  }

  /* ---------- tabs ---------- */

  /**
   * Wire a set of role="tab" buttons. Click and arrow keys select;
   * onChange(value) receives the button's data attribute.
   */
  function bindTabs(buttons, attr, onChange) {
    buttons = Array.prototype.slice.call(buttons);
    function select(btn, focus) {
      buttons.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
      if (focus) btn.focus();
      onChange(btn.getAttribute(attr));
    }
    buttons.forEach(function (btn, i) {
      btn.tabIndex = btn.classList.contains("active") ? 0 : -1;
      btn.addEventListener("click", function () {
        select(btn, false);
      });
      btn.addEventListener("keydown", function (e) {
        var step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
          e.key
        ];
        if (!step) return;
        e.preventDefault();
        select(buttons[(i + step + buttons.length) % buttons.length], true);
      });
    });
    return { select: select };
  }

  /* ---------- light Markdown (safe: builds DOM, never parses HTML) ---------- */

  var INLINE_RE =
    /(\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+|#[a-z0-9-]+)\))/g;

  /** Inline bits: **bold**, *italic*, `code`, [text](https://...) and [text](#on-this-page). */
  function renderInline(text) {
    var frag = document.createDocumentFragment();
    var last = 0;
    var src = String(text || "");
    src.replace(INLINE_RE, function (match, _all, bold, italic, code, label, href, offset) {
      if (offset > last) frag.appendChild(document.createTextNode(src.slice(last, offset)));
      if (bold) frag.appendChild(el("strong", { text: bold }));
      else if (italic) frag.appendChild(el("em", { text: italic }));
      else if (code) frag.appendChild(el("code", { text: code }));
      else if (href.charAt(0) === "#")
        frag.appendChild(el("a", { href: href, className: "internal-link", text: label }));
      else
        frag.appendChild(
          el("a", { href: href, target: "_blank", rel: "noopener noreferrer", text: label }),
        );
      last = offset + match.length;
      return match;
    });
    if (last < src.length) frag.appendChild(document.createTextNode(src.slice(last)));
    return frag;
  }

  function linesWithBreaks(lines) {
    var frag = document.createDocumentFragment();
    lines.forEach(function (line, i) {
      if (i) frag.appendChild(el("br"));
      frag.appendChild(renderInline(line));
    });
    return frag;
  }

  /**
   * Block Markdown for journal entries: #-headings, - / * / 1. lists,
   * > quotes and paragraphs (single line breaks kept).
   */
  function renderMarkdown(text) {
    var frag = document.createDocumentFragment();
    var lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      var heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        var level = Math.min(6, heading[1].length + 2);
        frag.appendChild(el("h" + level, { className: "md-heading" }, renderInline(heading[2])));
        i++;
        continue;
      }
      var listMatch = /^\s*(?:[-*+]|(\d+)[.)])\s+/.exec(line);
      if (listMatch) {
        var ordered = !!listMatch[1];
        var list = el(ordered ? "ol" : "ul", { className: "md-list" });
        while (i < lines.length && /^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i])) {
          var item = [lines[i].replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")];
          i++;
          // continuation lines that aren't a new block belong to the item
          while (i < lines.length && lines[i].trim() && !/^\s*(?:[-*+]|\d+[.)])\s+|^#{1,6}\s|^>/.test(lines[i])) {
            item.push(lines[i].trim());
            i++;
          }
          list.appendChild(el("li", null, linesWithBreaks(item)));
        }
        frag.appendChild(list);
        continue;
      }
      if (/^\s*>/.test(line)) {
        var quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          quote.push(lines[i].replace(/^\s*>\s?/, ""));
          i++;
        }
        frag.appendChild(el("blockquote", { className: "md-quote" }, linesWithBreaks(quote)));
        continue;
      }
      var para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*(?:[-*+]|\d+[.)])\s+|\s*>)/.test(lines[i])) {
        para.push(lines[i]);
        i++;
      }
      frag.appendChild(el("p", null, linesWithBreaks(para)));
    }
    return frag;
  }

  /**
   * Poems keep every line break. Blank lines split stanzas; a lone number is a
   * section marker; a closing "-T" style line is the signature.
   */
  function renderPoem(text) {
    var frag = document.createDocumentFragment();
    var stanzas = String(text || "")
      .replace(/\r\n?/g, "\n")
      .split(/\n\s*\n/);
    stanzas.forEach(function (block) {
      var lines = block.split("\n").filter(function (l, idx, arr) {
        return l.trim() || (idx > 0 && idx < arr.length - 1);
      });
      if (!lines.length) return;
      var stanza = el("p", { className: "poem-stanza" });
      lines.forEach(function (line, n) {
        var trimmed = line.trim();
        if (/^\d{1,2}$/.test(trimmed)) {
          if (stanza.childNodes.length) frag.appendChild(stanza);
          frag.appendChild(el("span", { className: "poem-section", attrs: { "aria-label": "Part " + trimmed } }, trimmed));
          stanza = el("p", { className: "poem-stanza" });
          return;
        }
        if (/^-\s?[A-Z]{1,3}$/.test(trimmed) && n === lines.length - 1) {
          if (stanza.childNodes.length) frag.appendChild(stanza);
          stanza = el("p", { className: "poem-signature" }, trimmed);
          return;
        }
        if (stanza.childNodes.length) stanza.appendChild(el("br"));
        stanza.appendChild(renderInline(line));
      });
      if (stanza.childNodes.length) frag.appendChild(stanza);
    });
    return frag;
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function queryWords(query) {
    return String(query || "").toLowerCase().split(/\s+/).filter(function (w) {
      return w.length > 0;
    });
  }

  /** Wrap every match of the query's words in <mark>, touching text nodes only. */
  function highlight(root, query) {
    var words = queryWords(query);
    if (!words.length || !root) return 0;
    var re = new RegExp("(" + words.map(escapeRegExp).join("|") + ")", "gi");
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    var hits = 0;
    nodes.forEach(function (node) {
      var text = node.nodeValue;
      re.lastIndex = 0;
      if (!re.test(text)) return;
      var frag = document.createDocumentFragment();
      var last = 0;
      text.replace(re, function (m, _g, offset) {
        if (offset > last) frag.appendChild(document.createTextNode(text.slice(last, offset)));
        frag.appendChild(el("mark", { className: "hit" }, m));
        hits++;
        last = offset + m.length;
        return m;
      });
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
    return hits;
  }

  /** The first line of text containing any query word, trimmed to ~90 chars around it. */
  function matchSnippet(text, query) {
    var words = queryWords(query);
    if (!words.length) return "";
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i++) {
      var lower = lines[i].toLowerCase();
      for (var w = 0; w < words.length; w++) {
        var at = lower.indexOf(words[w]);
        if (at === -1) continue;
        var line = lines[i].trim().replace(/^[-*>#\s]+/, "");
        if (line.length <= 90) return line;
        var start = Math.max(0, line.toLowerCase().indexOf(words[w]) - 35);
        return (start ? "…" : "") + line.slice(start, start + 85).trim() + "…";
      }
    }
    return "";
  }

  function refreshStagger() {
    if (typeof window.TAE_REFRESH_STAGGER === "function") {
      window.TAE_REFRESH_STAGGER();
    }
  }

  window.TAEUtils = {
    el: el,
    append: append,
    replaceChildren: replaceChildren,
    escapeHtml: escapeHtml,
    stripHtml: stripHtml,
    fetchJSON: fetchJSON,
    slugify: slugify,
    parseISODate: parseISODate,
    dateParts: dateParts,
    formatDate: formatDate,
    wordCount: wordCount,
    readingMinutes: readingMinutes,
    bindTabs: bindTabs,
    renderInline: renderInline,
    renderMarkdown: renderMarkdown,
    renderPoem: renderPoem,
    highlight: highlight,
    matchSnippet: matchSnippet,
    refreshStagger: refreshStagger,
  };
})();
