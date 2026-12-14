/* Shared floating radio player: a pocket-sized take on cliamp's web player
 * (https://cliamp.stream, site/src/components/Player.astro) and its radio view
 * (docs/radio.md).
 *
 * Collapsed it is a small bar: play, a mini LED spectrum, what's on, state.
 * Expanded it is a narrow cliamp terminal: song and state, time / LIVE, the
 * ClassicLED spectrum (v switches to Bars), a progress line you can seek, a
 * block volume meter in dB, and the numbered channel list. Channels with a
 * song library play as playlists (< and > skip, the next song starts on its
 * own); the rest play their live stream.
 *
 * Neocities' CSP blocks cross-origin fetch(), so the channel list is
 * snapshotted at deploy time by scripts/sync_cliamp_radio.py into
 * /data/cliamp-radio.json. Without it the built-in live channels are used.
 *
 * The player owns the Web Audio graph (an element can only be routed once);
 * other scripts get their own analyser from TAE_LOFI_PLAYER.tap().
 */
(function () {
  var STATE_KEY = "taeiRadioStateV2";
  var CATALOGUE_URL = "/data/cliamp-radio.json";
  var BASE = "https://radio.cliamp.stream/";
  var FALLBACK_CHANNELS = [
    ["lofi", "Lofi"], ["meditative", "Meditative"], ["synthwave", "Synthwave"], ["edm", "EDM"],
    ["omarchy", "Omarchy"], ["chiptune", "Chiptunes"], ["amiga", "Amiga"], ["ncs", "NCS"],
    ["ncs-house", "NCS House"], ["ncs-dubstep", "NCS Dubstep"], ["ncs-dnb", "NCS Drum & Bass"],
    ["ncs-trap", "NCS Trap"], ["ncs-phonk", "NCS Phonk"], ["ncs-pop", "NCS Pop"], ["ncs-chill", "NCS Chill"],
  ].map(function (c) {
    return { id: c[0], name: c[1], stream: BASE + c[0] + "/stream" };
  });
  // cliamp's idle frame: the spectrum shape shown while nothing plays.
  var PREVIEW = [5, 8, 9, 7, 12, 15, 14, 17, 19, 16, 12, 14, 10, 9, 6, 7, 4, 6, 9, 8, 11, 14, 13, 16, 12, 11, 8, 6, 9, 10, 8,
    12, 15, 18, 16, 14, 17, 13, 10, 11, 8, 6, 4, 7, 6, 10, 12, 14, 12, 10, 12, 9, 7, 5, 8, 6, 4, 5, 3, 4];

  /* ---------- small helpers ---------- */
  function make(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      node.setAttribute(k, attrs[k]);
    });
    [].concat(children || []).forEach(function (c) {
      if (c != null) node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }
  function kbd(key, label) {
    return [make("kbd", {}, key), make("span", {}, label)];
  }
  function readState() {
    try {
      var v = JSON.parse(window.localStorage.getItem(STATE_KEY) || "null");
      return v && typeof v === "object" ? v : {};
    } catch (err) {
      return {};
    }
  }
  function writeState(v) {
    try {
      window.localStorage.setItem(STATE_KEY, JSON.stringify(v));
    } catch (err) {
      /* storage unavailable */
    }
  }
  function clamp(n, lo, hi, fallback) {
    n = Number(n);
    return isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  }
  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }
  function fmtTime(s) {
    if (!isFinite(s) || s < 0) return "--:--";
    s = Math.floor(s);
    return pad2(Math.floor(s / 60)) + ":" + pad2(s % 60);
  }
  function isTyping(t) {
    if (!t) return false;
    return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  }
  var reducedMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };

  /* ---------- Web Audio (owned here, shared via tap) ---------- */
  var graph = { ctx: null, source: null, analyser: null, el: null, taps: [] };

  function ensureGraph(el) {
    if (graph.el === el) return graph.analyser;
    if (el.crossOrigin !== "anonymous") return null; // routing a non-CORS stream would silence it
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      graph.ctx = graph.ctx || new AC();
      graph.source = graph.ctx.createMediaElementSource(el);
      graph.analyser = graph.ctx.createAnalyser();
      graph.analyser.fftSize = 2048;
      graph.analyser.smoothingTimeConstant = 0.72;
      graph.source.connect(graph.analyser);
      graph.analyser.connect(graph.ctx.destination);
      graph.el = el;
      graph.taps.forEach(function (t) {
        graph.source.connect(t);
      });
    } catch (err) {
      graph.analyser = null;
    }
    return graph.analyser;
  }

  function tap(fftSize, smoothing) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    graph.ctx = graph.ctx || new AC();
    var a = graph.ctx.createAnalyser();
    a.fftSize = fftSize || 256;
    if (smoothing != null) a.smoothingTimeConstant = smoothing;
    graph.taps.push(a);
    if (graph.source) graph.source.connect(a);
    return a;
  }

  function resumeGraph() {
    if (graph.ctx && graph.ctx.state === "suspended") graph.ctx.resume().catch(function () {});
  }

  /* ---------- the player ---------- */
  function initLofiPlayer() {
    if (document.querySelector("[data-lofi-player]")) return;

    // Mini bar
    var miniPlay = make("button", { type: "button", class: "radio-mini-play", "aria-label": "Play radio", "aria-pressed": "false" });
    var miniViz = make("canvas", { class: "radio-mini-viz", "aria-hidden": "true" });
    var miniName = make("span", { class: "radio-mini-name" });
    var miniState = make("span", { class: "radio-mini-state" });
    var openBtn = make("button", {
      type: "button", class: "radio-mini-open", "aria-expanded": "false", "aria-controls": "radio-deck",
      "aria-label": "Open radio", title: "Open radio",
    }, [miniViz, make("span", { class: "radio-mini-text" }, [miniName, miniState])]);
    var mini = make("div", { class: "radio-mini" }, [miniPlay, openBtn]);

    // Deck
    var closeBtn = make("button", { type: "button", class: "radio-close", "aria-label": "Close radio", title: "Close (Esc)" }, "×");
    var modeTag = make("span", {}, "[Live]");
    var songName = make("strong", { class: "radio-song", "aria-live": "polite" });
    var stateLabel = make("span", { class: "radio-state", role: "status" }, "Stopped");
    var infoLeft = make("span", { class: "radio-info-left" });
    var timeLabel = make("span", { class: "radio-time" }, "00:00 / LIVE");
    var viz = make("canvas", { class: "radio-viz", "aria-hidden": "true" });
    var seek = make("input", { type: "range", class: "radio-seek", min: "0", max: "100", step: "1", value: "0", "aria-label": "Seek" });
    var progress = make("div", { class: "radio-progress" }, [make("span", {}, "STREAMING"), seek]);
    var blocks = make("span", { class: "radio-blocks", "aria-hidden": "true" });
    var volume = make("input", { type: "range", class: "radio-volume", min: "0", max: "100", value: "45", "aria-label": "Volume" });
    var db = make("span", { class: "radio-db" });
    var shuffleBtn = make("button", { type: "button", class: "radio-shuffle", "aria-pressed": "false", title: "Shuffle (s)" }, "SHUF");
    var settings = make("div", { class: "radio-row radio-settings" }, [
      make("span", { class: "radio-dim" }, "VOL"), make("label", { class: "radio-meter" }, [blocks, volume]), db, shuffleBtn,
    ]);
    var indexLabel = make("span", { class: "radio-index" });
    var browse = make("button", { type: "button", class: "radio-browse", "aria-expanded": "false", "aria-controls": "radio-list" },
      ["Channels", make("span", { class: "radio-rule" }), indexLabel]);
    var list = make("div", { class: "radio-list", id: "radio-list", role: "group", "aria-label": "Radio channels" });
    var playHint = make("button", { type: "button", class: "radio-hint-play" }, kbd("Space", "Play"));
    var prevHint = make("button", { type: "button", title: "Previous song" }, kbd("<", "Prev"));
    var nextHint = make("button", { type: "button", title: "Next song" }, kbd(">", "Next"));
    var vizHint = make("button", { type: "button", title: "Switch to Bars" }, kbd("v", "Viz"));
    var deck = make("section", { class: "radio-deck", id: "radio-deck", "aria-label": "cliamp radio", hidden: "" }, [
      make("div", { class: "radio-titlebar" }, [
        make("span", { class: "radio-lights", "aria-hidden": "true" }, [make("i"), make("i"), make("i")]),
        make("span", { class: "radio-titletext" }, "cliamp radio"),
        closeBtn,
      ]),
      make("div", { class: "radio-terminal" }, [
        make("div", { class: "radio-row radio-head" }, [make("strong", {}, "C L I A M P"), modeTag]),
        make("div", { class: "radio-row" }, [make("span", { class: "radio-note", "aria-hidden": "true" }, "♪"), songName, stateLabel]),
        make("div", { class: "radio-row radio-info" }, [infoLeft, timeLabel]),
        viz,
        progress,
        settings,
        browse,
        list,
        make("div", { class: "radio-hints" }, [playHint, prevHint, nextHint, vizHint]),
      ]),
    ]);

    var root = make("div", { class: "lofi-player radio", "data-lofi-player": "", "data-state": "stopped" }, [deck, mini]);
    document.body.appendChild(root);

    /* ---------- state ---------- */
    var stored = readState();
    var channels = FALLBACK_CHANNELS;
    var state = {
      channelId: stored.channelId || null, // none yet: the first channel, a playlist when there are any
      trackIndex: Math.max(0, parseInt(stored.trackIndex, 10) || 0),
      position: clamp(stored.position, 0, 1e6, 0),
      volume: clamp(stored.volume, 0, 1, 0.45),
      shuffle: !!stored.shuffle,
      led: stored.led !== false,
      playing: false,
    };
    var wantPlaying = !!stored.isPlaying;
    var noCors = {}; // sources that refused a CORS request
    var lastSave = 0;
    var audio = null;

    function channel() {
      for (var i = 0; i < channels.length; i++) if (channels[i].id === state.channelId) return channels[i];
      return channels[0];
    }
    function channelIndex() {
      return Math.max(0, channels.indexOf(channel()));
    }
    function isPlaylist(ch) {
      return !!(ch && ch.tracks && ch.tracks.length);
    }
    function currentTrack() {
      var ch = channel();
      return isPlaylist(ch) ? ch.tracks[state.trackIndex % ch.tracks.length] : null;
    }
    function persist() {
      writeState({
        channelId: state.channelId,
        trackIndex: state.trackIndex,
        position: currentTrack() && audio ? Math.floor(audio.currentTime || state.position || 0) : 0,
        volume: state.volume,
        shuffle: state.shuffle,
        led: state.led,
        isPlaying: state.playing,
      });
    }

    /* ---------- audio element (swappable) ---------- */
    function newAudio(cors) {
      var el = document.createElement("audio");
      el.setAttribute("data-lofi-audio", "");
      el.preload = "none";
      if (cors) el.crossOrigin = "anonymous";
      el.volume = state.volume;
      el.addEventListener("timeupdate", onTime);
      el.addEventListener("loadedmetadata", renderTime);
      el.addEventListener("waiting", function () {
        if (state.playing) setState("loading");
      });
      el.addEventListener("playing", function () {
        setState("playing");
      });
      el.addEventListener("ended", function () {
        if (isPlaylist(channel())) step(1);
        else setPlaying(false);
      });
      el.addEventListener("error", onError);
      if (audio) audio.replaceWith(el);
      else root.appendChild(el);
      audio = el;
      document.dispatchEvent(new CustomEvent("taei:lofi-audio", { detail: { audio: el } }));
      return el;
    }

    function onError() {
      var src = audio.getAttribute("src");
      if (src && audio.crossOrigin && !noCors[src]) {
        // No CORS headers: play it on a plain element. The visualiser then
        // shows its idle frame, but the music isn't silenced.
        noCors[src] = true;
        var at = audio.currentTime || state.position || 0;
        audio.pause();
        newAudio(false);
        load(at);
        if (state.playing || wantPlaying) play();
        return;
      }
      if (isPlaylist(channel()) && state.playing) step(1); // skip a dead song
      else setPlaying(false, true);
    }

    /* ---------- rendering ---------- */
    function renderList() {
      list.textContent = "";
      channels.forEach(function (ch, i) {
        var active = ch.id === channel().id;
        var btn = make("button", { type: "button", "aria-current": active ? "true" : "false", "data-id": ch.id }, [
          make("span", { class: "radio-cursor", "aria-hidden": "true" }, "▶"),
          make("span", { class: "radio-num" }, pad2(i + 1) + "."),
          make("span", { class: "radio-name" }, ch.name),
          make("span", { class: "radio-kind" }, isPlaylist(ch) ? String(ch.tracks.length) : "live"),
        ]);
        btn.addEventListener("click", function () {
          selectChannel(ch.id);
        });
        list.appendChild(btn);
      });
      indexLabel.textContent = channelIndex() + 1 + "/" + channels.length;
      browse.style.setProperty("--slice", 100 / channels.length + "%");
      browse.style.setProperty("--offset", (100 * channelIndex()) / channels.length + "%");
    }

    function renderNow() {
      var ch = channel();
      var tr = currentTrack();
      modeTag.textContent = tr ? "[Playlist]" : "[Live]";
      root.classList.toggle("is-playlist", !!tr);
      songName.textContent = tr ? tr.title : ch.name;
      infoLeft.textContent = tr
        ? (tr.artist ? tr.artist + " · " : "") + ch.name + " " + (state.trackIndex + 1) + "/" + ch.tracks.length
        : ch.name + " · live stream";
      miniName.textContent = tr ? tr.title : ch.name;
      shuffleBtn.setAttribute("aria-pressed", String(state.shuffle));
      vizHint.title = state.led ? "Switch to Bars" : "Switch to ClassicLED";
      renderTime();
    }

    function renderTime() {
      var tr = currentTrack();
      var pos = (audio && audio.currentTime) || state.position || 0;
      if (!tr) {
        timeLabel.textContent = fmtTime(state.playing ? pos : 0) + " / LIVE";
        return;
      }
      var dur = audio && isFinite(audio.duration) && audio.duration > 0 ? audio.duration : tr.duration || 0;
      seek.max = String(Math.max(1, Math.round(dur)));
      if (document.activeElement !== seek) seek.value = String(Math.round(pos));
      seek.style.setProperty("--fill", (dur ? (100 * pos) / dur : 0) + "%");
      timeLabel.textContent = fmtTime(pos) + " / " + fmtTime(dur);
    }

    function renderVolume() {
      var v = state.volume;
      var filled = Math.round(v * 10);
      blocks.textContent = new Array(filled + 1).join("█") + new Array(11 - filled).join("░");
      db.textContent = v <= 0 ? "-∞ dB" : Math.round(20 * Math.log10(v)) + " dB";
      volume.value = String(Math.round(v * 100));
    }

    function setState(s, label) {
      root.setAttribute("data-state", s);
      var text = label || { playing: "Playing", loading: "Loading", stopped: "Stopped", blocked: "Tap play" }[s];
      stateLabel.textContent = text;
      miniState.textContent = text;
    }

    function setPlaying(playing, blocked) {
      state.playing = !!playing;
      setState(blocked ? "blocked" : state.playing ? (audio && audio.readyState < 3 ? "loading" : "playing") : "stopped");
      miniPlay.setAttribute("aria-pressed", String(state.playing));
      miniPlay.setAttribute("aria-label", state.playing ? "Pause radio" : "Play radio");
      playHint.lastChild.textContent = state.playing ? "Pause" : "Play";
      persist();
      kickViz();
    }

    /* ---------- playback ---------- */
    function load(resumeAt) {
      var ch = channel();
      var tr = currentTrack();
      var src = tr ? tr.url : ch.stream;
      if (noCors[src] && audio.crossOrigin) newAudio(false);
      else if (!noCors[src] && !audio.crossOrigin && graph.el !== audio) newAudio(true);
      if (audio.getAttribute("src") !== src) audio.src = src;
      if (resumeAt > 0) {
        var jump = function () {
          audio.removeEventListener("loadedmetadata", jump);
          try {
            audio.currentTime = resumeAt;
          } catch (err) {
            /* not seekable */
          }
        };
        audio.addEventListener("loadedmetadata", jump);
      }
      renderNow();
    }

    function play(opts) {
      opts = opts || {};
      audio.volume = state.volume;
      if (!opts.mutedBootstrap) {
        ensureGraph(audio); // inside a user gesture, so the context may start
        resumeGraph();
      }
      setState("loading");
      return audio.play().then(
        function () {
          setPlaying(true);
        },
        function () {
          if (!opts.mutedBootstrap) return setPlaying(false, true);
          audio.muted = true; // autoplay policies allow muted starts
          return audio.play().then(
            function () {
              audio.muted = false;
              setPlaying(true);
            },
            function () {
              audio.muted = false;
              setPlaying(false, true);
            },
          );
        },
      );
    }

    function togglePlay() {
      if (state.playing) {
        audio.pause();
        state.position = audio.currentTime || 0;
        setPlaying(false);
        return;
      }
      if (!audio.getAttribute("src")) load(state.position);
      play();
    }

    function selectChannel(id) {
      if (id !== state.channelId) {
        state.channelId = id;
        var ch = channel();
        state.trackIndex = isPlaylist(ch) && state.shuffle ? Math.floor(Math.random() * ch.tracks.length) : 0;
        state.position = 0;
        renderList();
        load(0);
      }
      play();
    }

    function step(delta) {
      var ch = channel();
      if (!isPlaylist(ch)) return;
      var n = ch.tracks.length;
      if (state.shuffle && n > 1) {
        var next;
        do next = Math.floor(Math.random() * n); while (next === state.trackIndex);
        state.trackIndex = next;
      } else {
        state.trackIndex = (state.trackIndex + delta + n) % n;
      }
      state.position = 0;
      load(0);
      if (state.playing) play();
      else persist();
    }

    function onTime() {
      renderTime();
      var now = Date.now();
      if (now - lastSave > 5000) {
        lastSave = now;
        persist();
      }
    }

    function openDeck(open) {
      deck.hidden = !open;
      root.classList.toggle("is-open", open);
      openBtn.setAttribute("aria-expanded", String(open));
      if (open) {
        renderList();
        kickViz();
        var cur = list.querySelector('[aria-current="true"]');
        if (cur) list.scrollTop = cur.offsetTop - list.offsetTop - 2 * cur.offsetHeight;
        closeBtn.focus();
      }
    }

    /* ---------- spectrum (cliamp's ClassicLED / Bars) ---------- */
    var bins = new Uint8Array(0);
    var bands = {};
    var vizFrame = 0;
    var lastPaint = 0;
    var gradients = {};

    function cssVar(name, fallback) {
      var v = getComputedStyle(root).getPropertyValue(name).trim();
      return v || fallback;
    }

    function sizeCanvas(c) {
      var ratio = Math.min(2, window.devicePixelRatio || 1);
      var w = Math.round(c.clientWidth * ratio);
      var h = Math.round(c.clientHeight * ratio);
      if (!w || !h) return false;
      if (c.width !== w || c.height !== h || !gradients[c.className]) {
        c.width = w;
        c.height = h;
        var g = c.getContext("2d").createLinearGradient(0, h, 0, 0);
        g.addColorStop(0, cssVar("--radio-low", "#8370fc"));
        g.addColorStop(0.45, cssVar("--radio-mid", "#bda6ff"));
        g.addColorStop(1, cssVar("--radio-peak", "#ffab80"));
        gradients[c.className] = g;
      }
      return true;
    }

    function levels(count, analyser) {
      var out = new Array(count);
      for (var i = 0; i < count; i++) out[i] = PREVIEW[Math.floor((i * PREVIEW.length) / count)];
      if (!analyser) return out;
      if (bins.length !== analyser.frequencyBinCount) bins = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(bins);
      // Nine octaves from 32 Hz to 16 kHz, spaced like cliamp's scale.
      var edges = bands[count];
      if (!edges) {
        edges = bands[count] = [];
        for (var b = 0; b <= count; b++) {
          edges.push(Math.round((32 * Math.pow(2, (9 * b) / count) * analyser.fftSize) / analyser.context.sampleRate));
        }
      }
      for (var j = 0; j < count; j++) {
        var peak = 0;
        for (var k = edges[j]; k < Math.max(edges[j] + 1, edges[j + 1]); k++) peak = Math.max(peak, bins[k] || 0);
        out[j] = Math.max(1, Math.round(peak / 13));
      }
      return out;
    }

    function drawViz(c, count, rows) {
      if (!c.getClientRects().length || !sizeCanvas(c)) return;
      var ctx = c.getContext("2d");
      var live = state.playing && !reducedMotion.matches && graph.el === audio ? graph.analyser : null;
      var lv = levels(count, live);
      var w = c.width;
      var h = c.height;
      var stepX = w / count;
      var row = h / rows;
      var scale = rows / 22;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = gradients[c.className];
      ctx.globalAlpha = live ? 1 : 0.5;
      for (var i = 0; i < count; i++) {
        var level = Math.min(rows - 2, Math.max(1, Math.round(lv[i] * scale)));
        var x = Math.round(i * stepX);
        var bw = Math.max(1, Math.round(stepX * 0.74));
        if (state.led) {
          for (var j = 1; j <= level; j++) ctx.fillRect(x, Math.round(h - j * row), bw, Math.max(1, Math.round(row * 0.63)));
          ctx.fillRect(x, Math.round(h - (level + 1.7) * row), bw, Math.max(1, Math.round(row * 0.45)));
        } else {
          ctx.fillRect(x, h - level * row, bw, level * row);
        }
      }
    }

    function paint() {
      drawViz(miniViz, 12, 12);
      if (!deck.hidden) drawViz(viz, 48, 22);
    }

    function animate(now) {
      vizFrame = 0;
      if (now - lastPaint > 1000 / 30) {
        paint();
        lastPaint = now;
      }
      if (state.playing && !document.hidden && !reducedMotion.matches) vizFrame = requestAnimationFrame(animate);
    }

    function kickViz() {
      paint();
      if (!vizFrame && state.playing && !document.hidden && !reducedMotion.matches) vizFrame = requestAnimationFrame(animate);
    }

    /* ---------- events ---------- */
    miniPlay.addEventListener("click", togglePlay);
    playHint.addEventListener("click", togglePlay);
    openBtn.addEventListener("click", function () {
      openDeck(deck.hidden);
    });
    closeBtn.addEventListener("click", function () {
      openDeck(false);
      openBtn.focus();
    });
    prevHint.addEventListener("click", function () {
      if (audio && audio.currentTime > 3 && currentTrack()) audio.currentTime = 0;
      else step(-1);
    });
    nextHint.addEventListener("click", function () {
      step(1);
    });
    vizHint.addEventListener("click", function () {
      state.led = !state.led;
      renderNow();
      persist();
      paint();
    });
    shuffleBtn.addEventListener("click", function () {
      state.shuffle = !state.shuffle;
      renderNow();
      persist();
    });
    browse.addEventListener("click", function () {
      var open = browse.getAttribute("aria-expanded") !== "true";
      browse.setAttribute("aria-expanded", String(open));
    });
    seek.addEventListener("input", function () {
      timeLabel.textContent = fmtTime(Number(seek.value)) + " / " + fmtTime(Number(seek.max));
    });
    seek.addEventListener("change", function () {
      if (!audio.getAttribute("src")) load(0);
      try {
        audio.currentTime = Number(seek.value);
      } catch (err) {
        /* not seekable */
      }
      state.position = Number(seek.value);
      seek.blur();
      renderTime();
      persist();
    });
    volume.addEventListener("input", function () {
      state.volume = clamp(Number(volume.value) / 100, 0, 1, 0.45);
      audio.volume = state.volume;
      renderVolume();
      persist();
    });

    // A restored session starts muted-autoplay without a gesture, so the
    // graph waits for the first click anywhere to come alive.
    document.addEventListener(
      "pointerdown",
      function () {
        if (state.playing && graph.el !== audio) ensureGraph(audio);
        resumeGraph();
      },
      true,
    );
    document.addEventListener("click", function (e) {
      if (!deck.hidden && e.target.isConnected && !root.contains(e.target)) openDeck(false);
    });
    document.addEventListener("keydown", function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      var inside = root.contains(e.target);
      if (e.key === "Escape" && !deck.hidden) {
        openDeck(false);
        openBtn.focus();
      } else if ((e.key === ">" || e.key === "<") && isPlaylist(channel())) {
        // cliamp's skip keys work anywhere on the page while a playlist is loaded.
        e.preventDefault();
        step(e.key === ">" ? 1 : -1);
      } else if (inside && e.key === " " && e.target.tagName !== "BUTTON") {
        e.preventDefault();
        togglePlay();
      } else if (inside && (e.key === "v" || e.key === "s")) {
        (e.key === "v" ? vizHint : shuffleBtn).click();
      }
    });
    document.addEventListener("visibilitychange", kickViz);
    window.addEventListener("resize", paint);

    /* ---------- catalogue ---------- */
    function applyCatalogue(data) {
      var next = ((data && data.channels) || []).filter(function (c) {
        return c && c.id && /^https?:\/\//.test(c.stream || "");
      });
      if (!next.length) return;
      channels = next;
      var ch = channel();
      state.channelId = ch.id;
      if (isPlaylist(ch)) state.trackIndex %= ch.tracks.length;
    }

    newAudio(true);
    renderVolume();
    renderList();
    renderNow();
    setPlaying(false);

    fetch(CATALOGUE_URL, { cache: "no-cache" })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(applyCatalogue)
      .catch(function () {
        /* keep the built-in live channels */
      })
      .then(function () {
        renderList();
        load(state.position);
        if (wantPlaying) play({ mutedBootstrap: true });
      });
  }

  /* ---------- public API ---------- */
  var audioSubscribers = [];
  function onAudioElement(fn) {
    audioSubscribers.push(fn);
    return function () {
      var i = audioSubscribers.indexOf(fn);
      if (i >= 0) audioSubscribers.splice(i, 1);
    };
  }

  window.TAE_LOFI_PLAYER = {
    init: initLofiPlayer,
    onAudioElement: onAudioElement,
    /* An analyser fed by the radio (connected once the radio first plays).
       Never route the <audio> element yourself: an element can only be
       routed once, and the player does it. */
    tap: tap,
    resume: resumeGraph,
  };

  document.addEventListener("taei:lofi-audio", function (e) {
    var el = e && e.detail && e.detail.audio;
    if (!el) return;
    for (var i = 0; i < audioSubscribers.length; i++) {
      try {
        audioSubscribers[i](el);
      } catch (err) {
        /* a broken subscriber must not take down the player */
      }
    }
  });
})();
