(function () {
  var fullText = "Home of a failing bard...";
  var typed = document.getElementById("typed-line");
  var enter = document.getElementById("enter-link");
  if (!typed || !enter) return;
  function goHome() {
    window.location.assign("home.html");
  }
  enter.addEventListener("click", goHome);
  var i = 0;
  var timer = setInterval(function () {
    i += 1;
    typed.textContent = fullText.slice(0, i);
    if (i >= fullText.length) {
      clearInterval(timer);
      setTimeout(function () {
        enter.disabled = false;
        enter.classList.add("is-ready");
      }, 800);
    }
  }, 95);

  // Enter key goes in once the button is ready (terminal feel).
  document.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !enter.disabled && document.activeElement !== enter) goHome();
  });

  /* ---------- VHS on-screen display ---------- */
  var timeEl = document.getElementById("osd-time");
  var dateEl = document.getElementById("osd-date");
  if (timeEl && dateEl) {
    var started = Date.now();
    var now = new Date();
    var MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    dateEl.textContent = MONTHS[now.getMonth()] + " " + String(now.getDate()).padStart(2, "0") + " " + now.getFullYear();
    var tick = function () {
      var s = Math.floor((Date.now() - started) / 1000);
      timeEl.textContent =
        Math.floor(s / 3600) + ":" + String(Math.floor(s / 60) % 60).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
    };
    tick();
    setInterval(tick, 1000);
  }

  /* ---------- film grain on a small local canvas ---------- */
  var canvas = document.getElementById("vhs-grain");
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (canvas && canvas.getContext && !reduce) {
    var ctx = canvas.getContext("2d");
    // About one grain per 2.5 screen pixels: fine like film, cheap to redraw.
    var W = Math.min(640, Math.ceil(window.innerWidth / 2.5));
    var H = Math.min(400, Math.ceil(window.innerHeight / 2.5));
    canvas.width = W;
    canvas.height = H;
    var img = ctx.createImageData(W, H);
    var px = new Uint32Array(img.data.buffer);
    var last = 0;
    var draw = function (ts) {
      if (ts - last > 80) {
        last = ts;
        for (var k = 0; k < px.length; k++) {
          var v = (Math.random() * 255) | 0;
          px[k] = (255 << 24) | (v << 16) | (v << 8) | v;
        }
        ctx.putImageData(img, 0, 0);
      }
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }
})();
