/**
 * Faceted filter bar shared by the writings and journal pages.
 *
 * Each facet is a radio group rendered as chips, each with a live count of
 * how many items it would show given the other active filters. Options with
 * no matches are hidden (unless selected), facets can hide themselves, and
 * the state is mirrored into the URL query string so a filtered view can be
 * shared. Search is a plain text input combined with the facets.
 *
 *   var bar = TAEFilters.create({
 *     root: element,                 // where the fieldsets go
 *     items: [...],                  // prepared items
 *     facets: [{
 *       key: "year", label: "Year", any: "Any year",
 *       options: function (items, state) { return [{ value, label }] },
 *       test: function (item, value) { return bool },
 *       visible: function (state) { return bool },   // optional
 *       resets: ["month"],                             // optional: dependent facets cleared when this changes
 *     }],
 *     search: { input: el, text: function (item) { return "..." } },
 *     drawer: detailsElement,        // optional: folds the facets on phones
 *     onChange: function (visibleItems, state) {},
 *   });
 *   bar.clear();  bar.state;  bar.set({ key: value });
 */
(function () {
  var U = window.TAEUtils;
  var el = U.el;
  var ANY = "";

  function create(config) {
    var facets = config.facets;
    var items = config.items;
    var searchInput = config.search && config.search.input;
    var state = { q: "" };
    facets.forEach(function (f) {
      state[f.key] = ANY;
    });

    // ---- URL state ----
    var params = new URLSearchParams(location.search);
    facets.forEach(function (f) {
      if (params.has(f.key)) state[f.key] = params.get(f.key);
    });
    if (params.has("q")) state.q = params.get("q");
    if (searchInput) searchInput.value = state.q;

    function writeUrl() {
      var p = new URLSearchParams(location.search);
      facets.forEach(function (f) {
        if (state[f.key]) p.set(f.key, state[f.key]);
        else p.delete(f.key);
      });
      if (state.q) p.set("q", state.q);
      else p.delete("q");
      var qs = p.toString();
      if (history.replaceState)
        history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    }

    // ---- matching ----
    var searchCache = new Map();
    function searchText(item) {
      if (!searchCache.has(item)) searchCache.set(item, config.search.text(item).toLowerCase());
      return searchCache.get(item);
    }

    function matches(item, s, skipKey) {
      for (var i = 0; i < facets.length; i++) {
        var f = facets[i];
        if (f.key === skipKey || !s[f.key]) continue;
        if (f.visible && !f.visible(s)) continue;
        if (!f.test(item, s[f.key])) return false;
      }
      if (s.q && config.search) {
        var text = searchText(item);
        var words = s.q.toLowerCase().split(/\s+/).filter(Boolean);
        for (var w = 0; w < words.length; w++) if (text.indexOf(words[w]) === -1) return false;
      }
      return true;
    }

    function visibleItems() {
      return items.filter(function (item) {
        return matches(item, state);
      });
    }

    // ---- rendering ----
    var groups = {};

    function renderFacet(f) {
      var visible = !f.visible || f.visible(state);
      var group = groups[f.key];
      if (!group) {
        group = groups[f.key] = el("fieldset", { className: "facet", dataset: { facet: f.key } }, [
          el("legend", { className: "facet-legend" }, f.label),
          el("div", { className: "facet-options" }),
        ]);
        config.root.appendChild(group);
      }
      group.hidden = !visible;
      if (!visible) return;

      // If the selected option no longer exists (e.g. a month after the year changed), reset it.
      var options = f.options(items, state);
      if (state[f.key] && !options.some(function (o) { return o.value === state[f.key]; })) state[f.key] = ANY;

      var focused = document.activeElement;
      var refocus = focused && group.contains(focused) ? focused.value : null;
      var name = "facet-" + f.key;
      var box = group.querySelector(".facet-options");
      box.textContent = "";

      var all = [{ value: ANY, label: f.any || "Any" }].concat(options);
      all.forEach(function (o) {
        var probe = {};
        for (var k in state) probe[k] = state[k];
        probe[f.key] = o.value;
        if (o.value !== state[f.key]) (f.resets || []).forEach(function (r) { probe[r] = ANY; });
        var count = items.filter(function (item) {
          return matches(item, probe);
        }).length;
        var checked = state[f.key] === o.value;
        if (!count && !checked && o.value !== ANY) return;
        var id = name + "-" + (o.value || "any").replace(/[^a-z0-9-]/gi, "_");
        var input = el("input", {
          type: "radio",
          className: "chip-input",
          name: name,
          id: id,
          value: o.value,
          on: {
            change: function () {
              var change = {};
              change[f.key] = o.value;
              (f.resets || []).forEach(function (r) { change[r] = ANY; });
              set(change);
            },
          },
        });
        input.checked = checked;
        box.appendChild(input);
        box.appendChild(
          el("label", { className: "chip" + (checked ? " active" : ""), for: id }, [
            o.label,
            el("span", { className: "chip-count", "aria-label": count + (count === 1 ? " item" : " items") }, String(count)),
          ]),
        );
        if (refocus !== null && refocus === o.value) input.focus();
      });
    }

    // On phones the facets fold into a drawer; on wider screens it is always open.
    var drawer = config.drawer;
    var narrow = window.matchMedia("(max-width: 820px)");
    if (drawer) {
      var syncDrawer = function () {
        drawer.open = !narrow.matches;
      };
      syncDrawer();
      if (narrow.addEventListener) narrow.addEventListener("change", syncDrawer);
      drawer.querySelector("summary").addEventListener("click", function (e) {
        if (!narrow.matches) e.preventDefault();
      });
    }

    function render() {
      facets.forEach(renderFacet);
      if (drawer) {
        var active = facets.filter(function (f) {
          return state[f.key] && (!f.visible || f.visible(state));
        }).length;
        var badge = drawer.querySelector("[data-facet-active]");
        if (badge) badge.textContent = active ? active + " active" : "";
      }
      var list = visibleItems();
      writeUrl();
      config.onChange(list, state, isFiltered());
    }

    function isFiltered() {
      return !!state.q || facets.some(function (f) {
        return state[f.key] && (!f.visible || f.visible(state));
      });
    }

    function set(key, value) {
      if (typeof key === "object") {
        for (var k in key) state[k] = key[k];
      } else state[key] = value;
      render();
    }

    function clear() {
      facets.forEach(function (f) {
        state[f.key] = ANY;
      });
      state.q = "";
      if (searchInput) searchInput.value = "";
      render();
    }

    if (searchInput) {
      var timer;
      searchInput.addEventListener("input", function () {
        window.clearTimeout(timer);
        timer = window.setTimeout(function () {
          state.q = searchInput.value.trim();
          render();
        }, 140);
      });
    }

    render();
    return { state: state, set: set, clear: clear, visibleItems: visibleItems, refresh: render };
  }

  window.TAEFilters = { create: create };
})();
