/**
 * Small Last.fm client for the music page.
 *
 * Neocities' Content Security Policy blocks fetch() to other origins, so calls
 * go through JSONP (a <script> tag). Responses are cached briefly in
 * localStorage, and each method has at most one request in flight.
 *
 *   var client = TAELastfm.create({ apiKey: "...", user: "..." });
 *   client.recentTrack().then(track => ...)   // null when nothing recent
 *   client.weeklyTopTracks().then(tracks => ...)
 *
 * Errors carry err.kind: "timeout" | "api" | "network".
 */
(function () {
  var RECENT_TTL_MS = 60 * 1000; // now-playing changes often
  var WEEKLY_TTL_MS = 30 * 60 * 1000; // the weekly chart barely moves
  var TIMEOUT_MS = 10000;
  var CACHE_PREFIX = "tae-lastfm:";
  var ENDPOINT = "https://ws.audioscrobbler.com/2.0/?";

  function fail(kind, message) {
    var err = new Error(message);
    err.kind = kind;
    return err;
  }

  // Storage can be missing, full or blocked; every access is guarded.
  function cacheGet(key, ttl) {
    try {
      var item = JSON.parse(window.localStorage.getItem(CACHE_PREFIX + key) || "null");
      return item && Date.now() - item.at <= ttl ? item.data : null;
    } catch (e) {
      return null;
    }
  }

  function cacheSet(key, data) {
    try {
      window.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), data: data }));
    } catch (e) {
      /* carry on without caching */
    }
  }

  var jsonpCounter = 0;
  function jsonp(url) {
    return new Promise(function (resolve, reject) {
      var name = "taeLastfmCb" + Date.now() + "_" + jsonpCounter++;
      var script = document.createElement("script");
      var timer = window.setTimeout(function () {
        cleanup();
        reject(fail("timeout", "Last.fm request timed out"));
      }, TIMEOUT_MS);

      function cleanup() {
        window.clearTimeout(timer);
        if (script.parentNode) script.parentNode.removeChild(script);
        try {
          delete window[name];
        } catch (e) {
          window[name] = undefined;
        }
      }

      window[name] = function (data) {
        cleanup();
        resolve(data);
      };
      script.src = url + "&callback=" + encodeURIComponent(name);
      script.onerror = function () {
        cleanup();
        reject(fail("network", "Last.fm script failed to load"));
      };
      document.body.appendChild(script);
    });
  }

  function create(config) {
    var apiKey = config && config.apiKey;
    var user = config && config.user;
    if (!apiKey || !user) throw fail("api", "Last.fm config incomplete");
    var inFlight = {};

    function request(name, ttl, params) {
      var key = name + "|" + user;
      var cached = cacheGet(key, ttl);
      if (cached) return Promise.resolve(cached);
      if (inFlight[key]) return inFlight[key];
      var url =
        ENDPOINT +
        params +
        "&user=" + encodeURIComponent(user) +
        "&api_key=" + encodeURIComponent(apiKey) +
        "&format=json";
      inFlight[key] = jsonp(url)
        .then(function (data) {
          if (!data || data.error) throw fail("api", (data && data.message) || "Last.fm error");
          cacheSet(key, data);
          return data;
        })
        .finally(function () {
          delete inFlight[key];
        });
      return inFlight[key];
    }

    return {
      user: user,

      recentTrack: function () {
        return request("recent", RECENT_TTL_MS, "method=user.getrecenttracks&limit=1").then(function (data) {
          var tracks = data.recenttracks && data.recenttracks.track;
          if (tracks && !Array.isArray(tracks)) tracks = [tracks];
          return tracks && tracks[0] && tracks[0].name ? tracks[0] : null;
        });
      },

      weeklyTopTracks: function (limit) {
        return request(
          "weekly",
          WEEKLY_TTL_MS,
          "method=user.gettoptracks&period=7day&limit=" + (limit || 8),
        ).then(function (data) {
          if (!data.toptracks || !Array.isArray(data.toptracks.track))
            throw fail("api", "Last.fm returned an invalid weekly chart");
          return data.toptracks.track.filter(function (t) {
            return t && t.name;
          });
        });
      },
    };
  }

  function describeError(err) {
    if (err && err.kind === "timeout") return "Last.fm took too long to answer.";
    if (err && err.kind === "api") return "Last.fm returned an error.";
    return "Couldn’t reach Last.fm.";
  }

  window.TAELastfm = { create: create, describeError: describeError };
})();
