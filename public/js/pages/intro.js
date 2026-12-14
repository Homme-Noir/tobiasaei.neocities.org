/**
 * Start page: a CRT that boots, prints a log, then waits at a shell prompt.
 *   - Enter (or the button) goes to home.html; any other key skips the boot.
 *   - Repeat visits in the same session boot fast.
 *   - prefers-reduced-motion shows everything at once, without the grain.
 *   - Counts come from the same-origin data files; the log falls back to "?".
 */
(function () {
  var log = document.getElementById("boot-log");
  var title = document.getElementById("title-block");
  var promptBlock = document.getElementById("prompt-block");
  var promptCmd = document.getElementById("prompt-cmd");
  var enter = document.getElementById("enter-link");
  if (!log || !enter) return;

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var SEEN_KEY = "tae-booted";
  var seen = false;
  try {
    seen = sessionStorage.getItem(SEEN_KEY) === "1";
    sessionStorage.setItem(SEEN_KEY, "1");
  } catch (e) {
    /* storage blocked: boot normally */
  }
  var speed = reduce ? 0 : seen ? 0.25 : 1; // multiplier for every delay
  var skipped = false;
  var timers = [];

  function later(fn, ms) {
    if (skipped || !speed) return fn();
    timers.push(window.setTimeout(fn, ms * speed));
  }

  function count(url) {
    return fetch(url, { cache: "no-store" })
      .then(function (r) {
        return r.ok ? r.json() : [];
      })
      .then(function (d) {
        return Array.isArray(d) ? d.length : "?";
      })
      .catch(function () {
        return "?";
      });
  }

  function line(status, text, value) {
    var li = document.createElement("li");
    li.className = "boot-line is-" + status;
    var tag = document.createElement("span");
    tag.className = "boot-tag";
    tag.textContent = status === "ok" ? "[ ok ]" : status === "warn" ? "[ !! ]" : "[ .. ]";
    li.appendChild(tag);
    li.appendChild(document.createTextNode(" " + text));
    if (value !== undefined) {
      var v = document.createElement("span");
      v.className = "boot-value";
      v.textContent = String(value);
      li.appendChild(v);
    }
    log.appendChild(li);
  }

  function typeCommand(text, done) {
    var i = 0;
    (function step() {
      if (skipped || !speed) {
        promptCmd.textContent = text;
        return done();
      }
      i += 1;
      promptCmd.textContent = text.slice(0, i);
      if (i < text.length) timers.push(window.setTimeout(step, 70 * speed));
      else done();
    })();
  }

  function ready() {
    title.classList.add("is-on");
    promptBlock.classList.add("is-on");
    document.body.classList.add("is-ready");
    typeCommand("./enter --home", function () {
      enter.classList.add("is-ready");
      if (!reduce) enter.focus({ preventScroll: true });
    });
  }

  // Print the whole log at once and go straight to the prompt.
  function finish() {
    timers.forEach(window.clearTimeout);
    log.textContent = "";
    boot.forEach(function (b) {
      b();
    });
    ready();
  }

  function skip() {
    if (skipped) return;
    skipped = true;
    if (boot.length) finish(); // otherwise finish() runs once the counts arrive
  }

  var boot = [];
  Promise.all([count("data/vault-poems.json"), count("data/vault-journal.json")]).then(function (n) {
    boot = [
      function () { line("ok", "DREAMLESS-OS v4.2 · tty1 · power on"); },
      function () { line("ok", "mounting /fragments"); },
      function () { line("ok", "indexing poems", n[0]); },
      function () { line("ok", "indexing journal entries", n[1]); },
      function () { line("warn", "imagination.dll · error occurred"); },
      function () { line("ok", "tuning radio", "cliamp"); },
      function () { line("warn", "ambition.exe not found"); },
      function () { line("ok", "dissociation buffer online"); },
    ];
    if (skipped) return finish();
    var t = 400;
    boot.forEach(function (b, i) {
      later(b, (t += 260 + (i === 4 ? 420 : 0)));
    });
    later(ready, t + 500);
  });

  document.addEventListener("keydown", function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Enter" && enter.classList.contains("is-ready")) {
      if (document.activeElement !== enter) window.location.assign(enter.href);
      return;
    }
    if (!enter.classList.contains("is-ready")) skip();
  });
  document.querySelector(".crt-screen").addEventListener("click", function (e) {
    if (e.target !== enter && !enter.classList.contains("is-ready")) skip();
  });

  /* ---------- VHS on-screen display ---------- */
  var timeEl = document.getElementById("osd-time");
  var dateEl = document.getElementById("osd-date");
  var started = Date.now();
  var now = new Date();
  var months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  dateEl.textContent = months[now.getMonth()] + " " + String(now.getDate()).padStart(2, "0") + " " + now.getFullYear();
  function tick() {
    var s = Math.floor((Date.now() - started) / 1000);
    timeEl.textContent = Math.floor(s / 3600) + ":" + String(Math.floor(s / 60) % 60).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }
  tick();
  window.setInterval(tick, 1000);

  /* ---------- film grain, drawn locally (no outside image) ---------- */
  var canvas = document.getElementById("noise");
  if (canvas && !reduce) {
    var ctx = canvas.getContext("2d");
    var W = 160, H = 100;
    canvas.width = W;
    canvas.height = H;
    var img = ctx.createImageData(W, H);
    var buf = new Uint32Array(img.data.buffer);
    var lastFrame = 0;
    (function draw(ts) {
      if (ts - lastFrame > 80) { // ~12 fps is enough for grain
        lastFrame = ts;
        for (var i = 0; i < buf.length; i++) {
          var v = (Math.random() * 255) | 0;
          buf[i] = (60 << 24) | (v << 16) | (v << 8) | v; // little-endian ABGR, alpha 60
        }
        ctx.putImageData(img, 0, 0);
      }
      if (!document.hidden) window.requestAnimationFrame(draw);
      else document.addEventListener("visibilitychange", function resume() {
        document.removeEventListener("visibilitychange", resume);
        window.requestAnimationFrame(draw);
      });
    })(0);
  }
})();
