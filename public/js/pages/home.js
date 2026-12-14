(function () {
  var guestbook = document.getElementById("guestbook");
  var guestbookToggles = document.querySelectorAll(".guestbook-toggle");

  function setGuestbookExpanded(expanded) {
    if (!guestbook) return;
    guestbook.hidden = !expanded;
    document.body.classList.toggle("has-open-guestbook", expanded);
    for (var i = 0; i < guestbookToggles.length; i++) {
      var toggle = guestbookToggles[i];
      toggle.setAttribute("aria-expanded", String(expanded));
      var label = toggle.querySelector("[data-guestbook-toggle-label]");
      if (label) {
        label.textContent = expanded ? "Hide visitor logs" : "Visitor logs";
      }
    }
  }

  for (var i = 0; i < guestbookToggles.length; i++) {
    guestbookToggles[i].addEventListener("click", function () {
      setGuestbookExpanded(guestbook ? guestbook.hidden : false);
    });
  }

  // Blinking block cursor at the end of the terminal prompt line.
  var promptTitle = document.getElementById("deck-welcome-title");
  if (promptTitle && !promptTitle.querySelector(".deck-cursor")) {
    var cursor = document.createElement("span");
    cursor.className = "deck-cursor";
    cursor.setAttribute("aria-hidden", "true");
    promptTitle.appendChild(cursor);
  }

  var el = document.getElementById("neocities-visitor-count");
  var note = document.getElementById("visitor-count-note");
  var clock = document.querySelector("[data-deck-clock]");
  var uptime = document.querySelector("[data-deck-uptime]");
  var startedAt = Date.now();
  var clockFormatter = clock
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "UTC",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      })
    : null;

  function updateDeckClock() {
    if (clock) {
      clock.textContent = clockFormatter.format(new Date()) + " UTC";
    }
    if (uptime) {
      var total = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
      var hours = Math.floor(total / 3600);
      var minutes = Math.floor((total % 3600) / 60);
      var seconds = total % 60;
      uptime.textContent =
        String(hours).padStart(2, "0") +
        ":" +
        String(minutes).padStart(2, "0") +
        ":" +
        String(seconds).padStart(2, "0");
    }
  }

  if (clock || uptime) {
    updateDeckClock();
    window.setInterval(updateDeckClock, 1000);
  }

  if (!el) return;

  var snapshotFormatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  function formatCommas(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  // "7 Dec 2026, 22:19 UTC", or "" when the timestamp is missing or invalid.
  function formatSnapshotTime(value) {
    if (!value) return "";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    var parts = {};
    snapshotFormatter.formatToParts(date).forEach(function (part) {
      parts[part.type] = part.value;
    });
    return (
      parts.day + " " + parts.month + " " + parts.year + ", " +
      parts.hour + ":" + parts.minute + " UTC"
    );
  }

  function showUnavailable() {
    el.textContent = "—";
    el.title = "Visitor count unavailable";
    if (note) note.textContent = "Visitor count unavailable";
  }

  fetch("data/neocities-site-stats.json", { cache: "no-store" })
    .then(function (res) {
      if (!res.ok) throw new Error("bad status");
      return res.json();
    })
    .then(function (data) {
      var views = data && data.info ? data.info.views : undefined;
      var valid =
        data &&
        data.result === "success" &&
        typeof views === "number" &&
        Number.isInteger(views) &&
        views >= 0;
      if (!valid) throw new Error("bad payload");

      var when = formatSnapshotTime(data.generated_at);
      el.textContent = formatCommas(views);
      el.title = when
        ? "Neocities site views, snapshot updated " + when
        : "Neocities site views";
      if (note) {
        note.textContent = when
          ? "Snapshot updated " + when
          : "Snapshot time unknown";
      }
    })
    .catch(showUnavailable);
})();
