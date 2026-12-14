/* Shared floating radio player, modelled on cliamp's radio view.
 *
 * cliamp (https://github.com/bjarneo/cliamp, docs/radio.md) lists the channels
 * on radio.cliamp.stream: a channel with a song library opens as a playlist
 * ("Omarchy · 33 tracks") you can seek and skip with < and >, and a channel
 * without one plays its live stream ("Lofi · live"). Playlists come first.
 *
 * Neocities' CSP blocks cross-origin fetch(), so the catalogue is snapshotted
 * at deploy time by scripts/sync_cliamp_radio.py into /data/cliamp-radio.json
 * (same origin). Until that loads, or if it is missing, the built-in live
 * channels below are used. Audio itself plays straight from cliamp's server.
 */
(function () {
  var RADIO_STATE_KEY = "taeiRadioStateV2";
  var CATALOGUE_URL = "/data/cliamp-radio.json";
  var BASE = "https://radio.cliamp.stream/";
  var FALLBACK_CHANNELS = [
    ["lofi", "Lofi"], ["synthwave", "Synthwave"], ["chiptune", "Chiptunes"], ["amiga", "Amiga"],
    ["meditative", "Meditative"], ["omarchy", "Omarchy"], ["edm", "EDM"], ["ncs", "NCS"],
    ["ncs-chill", "NCS Chill"], ["ncs-house", "NCS House"], ["ncs-pop", "NCS Pop"],
    ["ncs-dubstep", "NCS Dubstep"], ["ncs-dnb", "NCS Drum & Bass"], ["ncs-trap", "NCS Trap"],
    ["ncs-phonk", "NCS Phonk"],
  ].map(function (c) {
    return { id: c[0], name: c[1], stream: BASE + c[0] + "/stream" };
  });

  function make(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === "text") node.textContent = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    [].concat(children || []).forEach(function (c) {
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return node;
  }

  function readState() {
    try {
      var parsed = JSON.parse(window.localStorage.getItem(RADIO_STATE_KEY) || "null");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (err) {
      return {};
    }
  }

  function writeState(value) {
    try {
      window.localStorage.setItem(RADIO_STATE_KEY, JSON.stringify(value));
    } catch (err) {
      /* storage unavailable */
    }
  }

  function clamp(n, lo, hi, fallback) {
    n = Number(n);
    if (!isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, n));
  }

  function fmtTime(s) {
    if (!isFinite(s) || s < 0) return "--:--";
    s = Math.floor(s);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r;
  }

  function isTyping(target) {
    if (!target) return false;
    var tag = target.tagName;
    return target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  }

  function initLofiPlayer() {
    if (document.querySelector("[data-lofi-player]")) return;

    /* ---------- DOM ---------- */
    var toggle = make("button", { type: "button", class: "lofi-toggle", "aria-pressed": "false" }, "Play radio");
    var channelBtn = make("button", {
      type: "button", class: "lofi-channel", "aria-haspopup": "true", "aria-expanded": "false",
      "aria-controls": "lofi-panel", title: "cliamp radio channels",
    });
    var volume = make("input", {
      type: "range", class: "lofi-volume", min: "0", max: "1", step: "0.05", value: "0.45", "aria-label": "Radio volume",
    });

    var nowTitle = make("span", { class: "lofi-now-title" });
    var nowMeta = make("span", { class: "lofi-now-meta" });
    var prevBtn = make("button", { type: "button", class: "lofi-ctl", "aria-label": "Previous song (<)", title: "Previous (<)" }, "⏮");
    var nextBtn = make("button", { type: "button", class: "lofi-ctl", "aria-label": "Next song (>)", title: "Next (>)" }, "⏭");
    var shuffleBtn = make("button", { type: "button", class: "lofi-ctl lofi-shuffle", "aria-pressed": "false", title: "Shuffle" }, "shuf");
    var seek = make("input", { type: "range", class: "lofi-seek", min: "0", max: "100", step: "1", value: "0", "aria-label": "Seek" });
    var timeLabel = make("span", { class: "lofi-time" }, "--:-- / --:--");
    var transport = make("div", { class: "lofi-transport" }, [prevBtn, nextBtn, shuffleBtn, seek, timeLabel]);
    var list = make("ul", { class: "lofi-channels", role: "list" });
    var syncedNote = make("p", { class: "lofi-foot" });

    var panel = make("div", { class: "lofi-panel", id: "lofi-panel", hidden: "" }, [
      make("p", { class: "lofi-panel-head", "aria-hidden": "true" }, "── cliamp radio ──"),
      list,
      make("div", { class: "lofi-now", "aria-live": "polite" }, [nowTitle, nowMeta]),
      transport,
      syncedNote,
    ]);

    var root = make("div", { class: "lofi-player", "data-lofi-player": "" }, [
      panel,
      make("div", { class: "lofi-bar" }, [toggle, channelBtn, volume]),
    ]);

    var audio = document.createElement("audio");
    audio.setAttribute("data-lofi-audio", "");
    audio.preload = "none";
    audio.crossOrigin = "anonymous"; // lets the music page's analyser read the stream
    root.appendChild(audio);
    document.body.appendChild(root);

    /* ---------- state ---------- */
    var stored = readState();
    var channels = FALLBACK_CHANNELS;
    var state = {
      channelId: stored.channelId || "lofi",
      trackIndex: Math.max(0, parseInt(stored.trackIndex, 10) || 0),
      position: clamp(stored.position, 0, 1e6, 0),
      volume: clamp(stored.volume, 0, 1, 0.45),
      shuffle: !!stored.shuffle,
      playing: false,
    };
    var wantPlaying = !!stored.isPlaying;
    var corsRetried = {};
    var lastSave = 0;

    function channel() {
      for (var i = 0; i < channels.length; i++) if (channels[i].id === state.channelId) return channels[i];
      return channels[0];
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
        position: isPlaylist(channel()) ? Math.floor(audio.currentTime || state.position || 0) : 0,
        volume: state.volume,
        shuffle: state.shuffle,
        isPlaying: state.playing,
      });
    }

    /* ---------- rendering ---------- */
    function channelLabel(ch) {
      return isPlaylist(ch) ? ch.name + " · " + ch.tracks.length + " tracks" : ch.name + " · live";
    }

    function renderList() {
      list.textContent = "";
      channels.forEach(function (ch) {
        var active = ch.id === channel().id;
        var btn = make("button", { type: "button", class: "lofi-channel-row" + (active ? " is-active" : ""), "data-id": ch.id }, [
          make("span", { class: "lofi-caret", "aria-hidden": "true" }, active ? "▸" : " "),
          make("span", { class: "lofi-row-name" }, ch.name),
          make("span", { class: "lofi-row-kind" }, isPlaylist(ch) ? ch.tracks.length + " tracks" : "live"),
        ]);
        if (active) btn.setAttribute("aria-current", "true");
        btn.addEventListener("click", function () {
          selectChannel(ch.id, true);
        });
        list.appendChild(make("li", {}, btn));
      });
    }

    function renderNow() {
      var ch = channel();
      var tr = currentTrack();
      channelBtn.textContent = channelLabel(ch) + " ▾";
      transport.hidden = !tr;
      if (tr) {
        nowTitle.textContent = tr.title;
        nowMeta.textContent = (tr.artist ? tr.artist + " · " : "") + ch.name + " " + (state.trackIndex + 1) + "/" + ch.tracks.length;
      } else {
        nowTitle.textContent = ch.name;
        nowMeta.textContent = "● live stream";
      }
      shuffleBtn.setAttribute("aria-pressed", String(state.shuffle));
      shuffleBtn.classList.toggle("is-on", state.shuffle);
      renderTime();
    }

    function renderTime() {
      var tr = currentTrack();
      if (!tr) return;
      var dur = isFinite(audio.duration) && audio.duration > 0 ? audio.duration : tr.duration || 0;
      var pos = audio.currentTime || state.position || 0;
      seek.max = String(Math.max(1, Math.round(dur)));
      if (!seek.matches(":active")) seek.value = String(Math.round(pos));
      timeLabel.textContent = fmtTime(pos) + " / " + fmtTime(dur);
    }

    function setPlaying(playing, blocked) {
      state.playing = !!playing;
      toggle.classList.toggle("is-playing", state.playing);
      toggle.classList.toggle("is-blocked", !!blocked);
      toggle.setAttribute("aria-pressed", String(state.playing));
      toggle.textContent = blocked ? "Tap to resume radio" : state.playing ? "Pause radio" : "Play radio";
      root.classList.toggle("is-playing", state.playing);
      persist();
    }

    /* ---------- playback ---------- */
    function sourceFor(ch) {
      var tr = isPlaylist(ch) ? ch.tracks[state.trackIndex % ch.tracks.length] : null;
      return tr ? tr.url : ch.stream;
    }

    function load(resumeAt) {
      var src = sourceFor(channel());
      if (audio.getAttribute("src") !== src) {
        audio.crossOrigin = corsRetried[src] ? null : "anonymous";
        audio.src = src;
      }
      if (resumeAt > 0) {
        var jump = function () {
          audio.removeEventListener("loadedmetadata", jump);
          try {
            audio.currentTime = resumeAt;
          } catch (err) {
            /* not seekable yet */
          }
        };
        audio.addEventListener("loadedmetadata", jump);
      }
      renderNow();
    }

    function play(opts) {
      opts = opts || {};
      audio.volume = state.volume;
      return audio.play().then(
        function () {
          setPlaying(true, false);
        },
        function () {
          if (!opts.mutedBootstrap) return setPlaying(false, true);
          audio.muted = true; // autoplay policies allow muted starts
          return audio.play().then(
            function () {
              audio.muted = false;
              setPlaying(true, false);
            },
            function () {
              audio.muted = false;
              setPlaying(false, true);
            },
          );
        },
      );
    }

    function selectChannel(id, startPlaying) {
      if (id === state.channelId && state.playing) return;
      if (id !== state.channelId) {
        state.channelId = id;
        var ch = channel();
        state.trackIndex = isPlaylist(ch) && state.shuffle ? Math.floor(Math.random() * ch.tracks.length) : 0;
        state.position = 0;
      }
      renderList();
      load(0);
      if (startPlaying || state.playing) play();
      else persist();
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

    /* ---------- events ---------- */
    toggle.addEventListener("click", function () {
      if (state.playing) {
        audio.pause();
        state.position = audio.currentTime || 0;
        setPlaying(false, false);
        return;
      }
      if (!audio.getAttribute("src")) load(state.position);
      play();
    });

    channelBtn.addEventListener("click", function () {
      var open = panel.hidden;
      panel.hidden = !open;
      channelBtn.setAttribute("aria-expanded", String(open));
      if (open) {
        var active = list.querySelector(".is-active");
        if (active) active.focus();
      }
    });

    document.addEventListener("click", function (e) {
      // A re-rendered row is detached by the time this runs; that click was inside.
      if (!panel.hidden && e.target.isConnected && !root.contains(e.target)) {
        panel.hidden = true;
        channelBtn.setAttribute("aria-expanded", "false");
      }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !panel.hidden) {
        panel.hidden = true;
        channelBtn.setAttribute("aria-expanded", "false");
        channelBtn.focus();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      // cliamp's skip keys; only while a playlist channel is loaded.
      if ((e.key === ">" || e.key === "<") && isPlaylist(channel())) {
        e.preventDefault();
        step(e.key === ">" ? 1 : -1);
      }
    });

    prevBtn.addEventListener("click", function () {
      // Like most players: restart the song unless it has barely begun.
      if ((audio.currentTime || 0) > 3) audio.currentTime = 0;
      else step(-1);
    });
    nextBtn.addEventListener("click", function () {
      step(1);
    });
    shuffleBtn.addEventListener("click", function () {
      state.shuffle = !state.shuffle;
      renderNow();
      persist();
    });
    seek.addEventListener("change", function () {
      if (!audio.getAttribute("src")) load(0);
      try {
        audio.currentTime = Number(seek.value);
      } catch (err) {
        /* not seekable */
      }
      state.position = Number(seek.value);
      renderTime();
      persist();
    });

    volume.addEventListener("input", function () {
      state.volume = clamp(volume.value, 0, 1, 0.45);
      audio.volume = state.volume;
      persist();
    });

    audio.addEventListener("timeupdate", function () {
      renderTime();
      var now = Date.now();
      if (now - lastSave > 5000) {
        lastSave = now;
        persist();
      }
    });
    audio.addEventListener("loadedmetadata", renderTime);
    audio.addEventListener("ended", function () {
      if (isPlaylist(channel())) step(1); // next song, like cliamp's playlist
      else setPlaying(false, false);
    });
    audio.addEventListener("error", function () {
      var src = audio.getAttribute("src");
      // A host without CORS headers refuses crossOrigin requests: retry plainly
      // (the analyser then reads silence, but the music still plays).
      if (src && !corsRetried[src] && audio.crossOrigin) {
        corsRetried[src] = true;
        var at = state.position;
        audio.removeAttribute("src");
        load(at);
        if (state.playing || wantPlaying) play();
        return;
      }
      if (isPlaylist(channel()) && state.playing) step(1); // skip a dead song
      else setPlaying(false, true);
    });

    /* ---------- catalogue ---------- */
    function applyCatalogue(data) {
      var next = (data && data.channels) || [];
      next = next.filter(function (c) {
        return c && c.id && /^https?:\/\//.test(c.stream || "");
      });
      if (!next.length) return;
      var wasSrc = audio.getAttribute("src");
      channels = next;
      var ch = channel();
      if (ch.id !== state.channelId) state.channelId = ch.id;
      if (isPlaylist(ch)) state.trackIndex %= ch.tracks.length;
      if (data.syncedAt) syncedNote.textContent = "channel list from radio.cliamp.stream · " + String(data.syncedAt).slice(0, 10);
      renderList();
      // Don't cut off what is already playing; pick up the new source on the next change.
      if (!state.playing || !wasSrc) load(state.position);
      else renderNow();
    }

    volume.value = String(state.volume);
    audio.volume = state.volume;
    syncedNote.textContent = "channels from radio.cliamp.stream";
    renderList();
    renderNow();
    setPlaying(false, false);

    var ready = fetch(CATALOGUE_URL, { cache: "no-cache" })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(applyCatalogue)
      .catch(function () {
        /* keep the built-in live channels */
      });

    ready.then(function () {
      load(state.position);
      document.dispatchEvent(new CustomEvent("taei:lofi-audio", { detail: { audio: audio } }));
      if (wantPlaying) play({ mutedBootstrap: true });
    });
  }

  var audioSubscribers = [];
  function onAudioElement(fn) {
    audioSubscribers.push(fn);
    return function () {
      var i = audioSubscribers.indexOf(fn);
      if (i >= 0) audioSubscribers.splice(i, 1);
    };
  }

  window.TAE_LOFI_PLAYER = { init: initLofiPlayer, onAudioElement: onAudioElement };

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
