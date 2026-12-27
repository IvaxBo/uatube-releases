(function start() {
  'use strict';
  if (window.__uaFilter) return;
  if (!document.documentElement) { setTimeout(start, 0); return; }
  var S = window.__uaFilter = { cache: {}, tries: {}, busy: {}, queue: [], active: 0, fails: 0, quickFails: 0,
    judge: judge, stats: { yes: 0, no: 0, bad: 0 } }; // The guard uses these two to spot a broken filter.
  var CARDS = 'ytd-rich-item-renderer,ytd-video-renderer,ytd-compact-video-renderer,ytd-grid-video-renderer,' +
    'ytd-playlist-renderer,ytd-radio-renderer,ytd-compact-radio-renderer,ytd-reel-item-renderer,' +
    'ytd-playlist-video-renderer,ytd-playlist-panel-video-renderer,yt-lockup-view-model,' +
    'ytm-shorts-lockup-view-model,ytm-video-with-context-renderer,ytm-compact-video-renderer,' +
    'ytm-rich-item-renderer,ytm-playlist-video-renderer,ytm-playlist-panel-video-renderer,' +
    'ytm-compact-radio-renderer,ytm-compact-playlist-renderer,ytm-reel-item-renderer';
  var SECTIONS = 'ytd-rich-section-renderer,ytm-rich-section-renderer,ytd-reel-shelf-renderer,grid-shelf-view-model';
  var KEY = 'uaVerdicts4', PARALLEL = 4, MAX_CARDS = 400, BATCH = 20;
  var ENGLISH = false; // Whether videos with English audio and no Ukrainian track are shown (below the Ukrainian ones).
  var SUBTITLES = 'uk'; // Subtitle language for English audio: 'uk' or 'en'.
  // Two lists of channels: "hidden" ones are hidden everywhere whatever the language, "top" ones are in the
  // "Топ" tab. Each comes with the app and, when there is a newer one, over the air. See lists/README.md.
  function list(name) {
    return [window.__uaBundledLists, window.__uaLists].reduce(function (best, all) {
      var l = all && all[name];
      return l && Array.isArray(l.channels) && l.version > best.version ? l : best;
    }, { version: 0, channels: [] }).channels.filter(function (c) { return /^UC[\w-]{22}$/.test(c.id); });
  }
  var BLOCKED = {}, TOP = list('top');
  list('hidden').forEach(function (c) { BLOCKED[c.id] = String(c.handle || '').replace(/["\\]/g, ''); });
  // Older versions could save wrong verdicts.
  ['uaVerdicts1', 'uaVerdicts2', 'uaVerdicts3'].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
  try { S.cache = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}

  function el(tag, css, text) {
    var e = document.createElement(tag);
    e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  }
  // The language YouTube shows. The filter's own words exist in Ukrainian and English.
  function ukrainian() { return /^uk\b/.test(document.documentElement.lang || navigator.language); }
  function say(uk, en) { return ukrainian() ? uk : en; }
  // YouTube keeps its language in the PREF cookie and may take it from the account. It has to follow the phone:
  // the app hands the phone's languages to the browser engine. The version check is for apps that do not yet.
  function followLanguage() {
    if (!window.__uaSystemLanguage) return;
    var wanted = navigator.language.split('-')[0], now = /(?:^|; )PREF=([^;]*)/.exec(document.cookie);
    var parts = (now ? now[1].split('&') : []).filter(function (x) { return x && !/^hl=/.test(x); }).concat('hl=' + wanted);
    if (!now || parts.slice().sort().join('&') !== now[1].split('&').sort().join('&')) {
      document.cookie = 'PREF=' + parts.join('&') + '; domain=.youtube.com; path=/; max-age=31536000; secure';
    }
    var shown = (document.documentElement.lang || '').split('-')[0], KEY = 'uaLanguage';
    // This page came in another language: load it again, but only once, in case YouTube insists.
    if (shown && shown !== wanted && sessionStorage.getItem(KEY) !== wanted) {
      sessionStorage.setItem(KEY, wanted);
      location.reload();
    }
  }
  function videoId(href) {
    var m = /[?&]v=([\w-]{11})/.exec(href || '') || /\/shorts\/([\w-]{11})/.exec(href || '');
    return m && m[1];
  }

  // 'uk' = Ukrainian original, 'dub' = has a Ukrainian track, 'en' = English original, 'no' = hide,
  // 'off' = hide because of the channel; kept apart so that the guard does not take it for a broken filter.
  // Throws when YouTube did not describe the video: that is a failed check, not a verdict.
  function judge(resp) {
    var play = (resp && resp.playabilityStatus) || {};
    if (play.status !== 'OK') throw new Error(play.reason || play.status || 'no data');
    if (BLOCKED[(resp.videoDetails || {}).channelId]) return 'off';
    // Age-restricted: remembered apart from the language, because only the "Топ" tab leaves these out.
    var facts = (resp.microformat || {}).playerMicroformatRenderer || {};
    if (facts.isFamilySafe === false) S.cache['18:' + resp.videoDetails.videoId] = 1;
    var tracks = {};
    ((resp.streamingData || {}).adaptiveFormats || []).forEach(function (f) {
      if (f.audioTrack && f.audioTrack.id) tracks[f.audioTrack.id] = 1;
    });
    var ids = Object.keys(tracks);
    if (ids.length) {
      var uk = ids.filter(function (i) { return /^uk\b/.test(i); });
      if (uk.length) return uk.some(function (i) { return /\.4$/.test(i); }) ? 'uk' : 'dub';
      return ids.some(function (i) { return /^en\b.*\.4$/.test(i); }) ? 'en' : 'no';
    }
    var title = (resp.videoDetails || {}).title || '';
    var caps = (((resp.captions || {}).playerCaptionsTracklistRenderer || {}).captionTracks || [])
      .filter(function (c) { return c.kind === 'asr'; });
    if (caps.length) {
      if (/^uk\b/.test(caps[0].languageCode)) return 'uk';
      // YouTube marks some Russian cartoons with little speech as English; the title gives them away.
      return /^en\b/.test(caps[0].languageCode) && !/[ыэъё]|мультик|серии/i.test(title) ? 'en' : 'no';
    }
    // No language data at all: trust only a title that says it is in Ukrainian.
    return /українськ/i.test(title) ? 'uk' : 'no';
  }
  function save() {
    clearTimeout(S.saver);
    S.saver = setTimeout(function () {
      var k = Object.keys(S.cache);
      if (k.length > 4000) k.slice(0, 1500).forEach(function (i) { delete S.cache[i]; });
      try { localStorage.setItem(KEY, JSON.stringify(S.cache)); } catch (e) {}
    }, 1000);
  }
  // Not in judge(): the guard in the app checks that it still recognises English.
  function allowed(v) { return v === 'uk' || v === 'dub' || (v === 'en' && ENGLISH); }
  function verdict(id) { return S.cache[id] || (S.tries[id] > 2 ? 'fail' : undefined); }
  function want(id, first) {
    if (!verdict(id) && !S.busy[id] && S.queue.indexOf(id) < 0) { S.queue[first ? 'unshift' : 'push'](id); pump(); }
  }
  function pump() {
    if (Date.now() < (S.pauseUntil || 0)) return;
    while (S.active < PARALLEL && S.queue.length) check(S.queue.shift());
  }

  // Both requests carry the page's own cookies, like YouTube's own requests do. Without them YouTube
  // redirects to another site, which the browser engine blocks. Neither request plays the video.
  function request(url, options, read) {
    var stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 20000);
    options.credentials = 'same-origin';
    options.redirect = 'manual';
    options.signal = stop.signal;
    return fetch(url, options).then(function (r) {
      if (r.type === 'opaqueredirect') throw new Error('redirect');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return read(r, stop);
    }).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
  }
  // Quick one: a small API answer. YouTube refuses it without visitorData ("The page needs to be reloaded").
  function callApi(method, body, language) {
    var cfg = window.ytcfg && window.ytcfg.get ? window.ytcfg : null, ctx = cfg && cfg.get('INNERTUBE_CONTEXT');
    if (!ctx) return Promise.reject(new Error('no context'));
    var client = Object.assign({}, ctx.client, language ? { hl: language } : {});
    if (!client.visitorData) client.visitorData = cfg.get('VISITOR_DATA');
    return request('/youtubei/v1/' + method + '?prettyPrint=false', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-visitor-id': client.visitorData || '' },
      body: JSON.stringify(Object.assign({ context: { client: client } }, body))
    }, function (r) { return r.json(); });
  }
  function askApi(id) {
    if (S.quickFails > 1) return Promise.reject(new Error(S.quickError));
    return callApi('player', { videoId: id }).then(judge).then(function (v) { S.quickFails = 0; return v; },
      function (e) { S.quickFails++; S.quickError = brief(e); throw e; });
  }
  // Slower one: the video's own page. Reading stops as soon as the player data has arrived.
  function askPage(id) {
    var MARK = 'ytInitialPlayerResponse = {', text = '', at = -1;
    return request('/watch?v=' + id, {}, function (r, stop) {
      var reader = r.body.getReader(), decoder = new TextDecoder();
      return (function next() {
        return reader.read().then(function (part) {
          if (part.value) text += decoder.decode(part.value, { stream: true });
          if (at < 0) at = text.indexOf(MARK);
          var done = at >= 0 && (part.done || text.indexOf('</script>', at) >= 0);
          if (!done && !part.done) return next();
          stop.abort();
          var json = done && cutObject(text, at + MARK.length - 1);
          return judge(json && JSON.parse(json));
        });
      })();
    });
  }
  function brief(e) { return String(e && e.message || e).slice(0, 45); }
  function cutObject(s, from) {
    for (var i = from, depth = 0, quoted = false; i < s.length; i++) {
      var c = s[i];
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && !--depth) return s.slice(from, i + 1);
    }
    return null;
  }
  function check(id) {
    S.active++;
    S.busy[id] = true;
    askApi(id).catch(function (first) {
      return askPage(id).catch(function (second) { throw new Error('1: ' + brief(first) + '; 2: ' + brief(second)); });
    }).then(function (v) {
      S.fails = 0;
      S.cache[id] = v;
      if (v !== 'off') S.stats[v === 'no' ? 'no' : 'yes']++;
      save();
    }).catch(function (e) {
      S.stats.bad++;
      S.lastError = e.message;
      S.tries[id] = (S.tries[id] || 0) + 1;
      if (++S.fails > 3) S.pauseUntil = Date.now() + Math.min(30000, 1000 * S.fails);
    }).then(function () { S.active--; delete S.busy[id]; scan(); pump(); });
  }

  function scan() {
    var nodes = document.querySelectorAll(CARDS + ',' + SECTIONS), n = { uk: 0, en: 0, no: 0, fail: 0, wait: 0 }, i = 0;
    nodes.forEach(function (c) {
      var isCard = c.matches(CARDS), state = 'section';
      if (isCard) {
        var a = c.querySelector('a[href*="/watch?"],a[href*="/shorts/"]'), id = a && videoId(a.getAttribute('href'));
        var v = id && verdict(id);
        state = v ? (v === 'dub' ? 'uk' : v === 'fail' || allowed(v) ? v : 'no') : id ? 'wait' : 'no';
        if (c.getAttribute('data-ua') !== state) c.setAttribute('data-ua', state);
        if (state === 'wait') want(id);
        if (id && !c.parentElement.closest(CARDS)) n[state]++;
        i++;
      }
      // English goes below Ukrainian, but only within its batch, so the list does not jump while scrolling.
      var order = String(2 * Math.floor(i / BATCH) + (state === 'en' || !isCard ? 1 : 0));
      if (c.style.order !== order) c.style.order = order;
    });
    S.counts = n;
    // Hidden cards take no space, so without this YouTube would keep loading pages endlessly.
    document.documentElement.classList.toggle('ua-hold', n.wait > 8 || nodes.length > MAX_CARDS);
  }

  function block(on) {
    if (on && !S.block) {
      if (!document.body) return;
      S.block = el('div', 'position:fixed;inset:0;z-index:100000;background:#0057b7;color:#fff;display:flex;' +
        'flex-direction:column;align-items:center;justify-content:center;gap:24px;font:22px sans-serif;text-align:center');
      S.block.appendChild(el('div', '', say('Це відео тут недоступне', 'This video is not available here')));
      var b = el('button', 'background:#ffd700;color:#000;border:0;border-radius:24px;padding:14px 28px;' +
        'font:18px sans-serif;cursor:pointer', say('Інші відео', 'Other videos'));
      b.onclick = function () {
        var a = document.querySelector('[data-ua=uk] a[href*="/watch?"]');
        location.href = a ? a.href : '/';
      };
      S.block.appendChild(b);
      document.body.appendChild(S.block);
    }
    if (S.block) S.block.style.display = on ? 'flex' : 'none';
  }

  function trackId(t) {
    var m = t && /"id":"([a-z]{2,3}(?:-[\w-]+)?\.\d+)"/.exec(JSON.stringify(t));
    return m && m[1];
  }
  // The Ukrainian track is chosen once per video. After that English may be picked by hand, nothing else.
  function keepTrack(p, id, v) {
    if (!p || !p.getAvailableAudioTracks || !p.getAudioTrack) return;
    var cur = trackId(p.getAudioTrack());
    if (!cur) return;
    var wanted = v === 'en' ? /^en\b/ : /^uk\b/;
    if (wanted.test(cur)) S.trackFor = id;
    if (S.trackFor === id ? /^(uk|en)\b/.test(cur) : wanted.test(cur)) return;
    var right = p.getAvailableAudioTracks().filter(function (t) { return wanted.test(trackId(t) || ''); })[0];
    if (right) p.setAudioTrack(right);
  }
  // Ukrainian audio plays without subtitles, English audio with them. This is set once per video and
  // audio language; after that the subtitles button works as usual.
  function keepSubtitles(p, id, v) {
    if (!p || !p.setOption || !p.isSubtitlesOn || p.getPlayerState() !== 1 || p.classList.contains('ad-showing')) return;
    var audio = (trackId(p.getAudioTrack && p.getAudioTrack()) || (v === 'en' ? 'en' : 'uk')).slice(0, 2), key = id + audio;
    if (S.subsKey !== key) { S.subsKey = key; S.subsTicks = S.subsSteady = 0; S.subsDone = false; }
    if (S.subsDone) return;
    S.subsTicks++;
    if (audio === 'uk') {
      if (p.isSubtitlesOn()) p.setOption('captions', 'track', {});
      if (S.subsTicks > 8) S.subsDone = true; // YouTube may restore the last choice a moment after the start.
      return;
    }
    // Switching the audio reloads the player and drops the subtitles, so check that they stay on.
    if (S.subsSteady && p.isSubtitlesOn()) { if (++S.subsSteady > 5) S.subsDone = true; return; }
    if (S.subsTicks > 25) { S.subsDone = true; return; }
    p.loadModule('captions');
    var list = p.getOption('captions', 'tracklist', { includeAsr: true }) || [];
    if (!list.length) return;
    var pick = function (lang) {
      var same = list.filter(function (t) { return t.languageCode.slice(0, 2) === lang; });
      return same.filter(function (t) { return t.kind !== 'asr'; })[0] || same[0];
    };
    var track = pick(SUBTITLES), english = pick('en');
    if (!track && english) {
      track = Object.assign({}, english, { translationLanguage: { languageCode: 'uk', languageName: 'Українська' } });
    }
    if (track) p.setOption('captions', 'track', track);
    S.subsSteady = 1;
  }
  // The opened video's own player already knows its tracks, whatever happened to the check.
  function fromPlayer(p, id) {
    try {
      var resp = p.getPlayerResponse();
      if (resp.videoDetails.videoId !== id || !(resp.captions || (resp.streamingData.adaptiveFormats || []).length)) return;
      S.cache[id] = judge(resp);
      save();
      return S.cache[id];
    } catch (e) {}
  }
  function guard() {
    var id = /^\/watch/.test(location.pathname) && videoId(location.search);
    if (!id) { block(false); return; }
    var v = verdict(id), p = document.getElementById('movie_player');
    var media = p && p.querySelector('video') || document.querySelector('video');
    if (!S.cache[id]) v = fromPlayer(p, id) || v;
    if (!v) want(id);
    if (allowed(v)) {
      block(false);
      if (S.held === id) { S.held = null; if (p && p.playVideo) p.playVideo(); }
      keepTrack(p, id, v);
      keepSubtitles(p, id, v);
      watched(p, id);
      return;
    }
    if (media && !media.paused) {
      if (!v) S.held = id;
      if (p && p.pauseVideo) p.pauseVideo();
      media.pause();
    }
    block(!!v);
  }

  // The "Топ" tab: cards of the TOP channels, each with its most watched recent videos.
  // It is open while the address is /#top, so "back" works.
  var TOP_KEY = 'uaTop2', SEEN_KEY = 'uaSeen', TOP_AGE = 12 * 3600 * 1000, TOP_SHOWN = 3, TOP_TRIED = 8;
  function plain(t) { return !t ? '' : t.simpleText || (t.runs || []).map(function (r) { return r.text; }).join(''); }
  function stored(key) { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; } }
  function store(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }

  function loadChannel(channel) {
    // The parameter is YouTube's own code for the "Videos" tab of a channel.
    return callApi('browse', { browseId: channel.id, params: 'EgZ2aWRlb3PyBgQKAjoA' }, say('uk', 'en')).then(function (data) {
      var videos = [], about = (data.metadata || {}).channelMetadataRenderer || {};
      (function walk(o) {
        if (!o || typeof o !== 'object') return;
        // Without a length it is a stream or has not come out yet.
        if (o.videoId && o.title && o.lengthText) {
          videos.push({ id: o.videoId, title: plain(o.title), time: plain(o.lengthText),
            views: Number(plain(o.viewCountText).replace(/\D/g, '')) });
          return;
        }
        Object.keys(o).forEach(function (k) { walk(o[k]); });
      })(data);
      if (!videos.length) throw new Error('no videos');
      videos.sort(function (a, b) { return b.views - a.views; });
      return { at: Date.now(), videos: videos.slice(0, TOP_TRIED),
        picture: (((about.avatar || {}).thumbnails || [])[0] || {}).url || '' };
    });
  }
  // Channels that have not been opened or watched on this phone come first. Within each half the order
  // is new every day.
  function topOrder() {
    var seen = stored(SEEN_KEY), day = new Date().toDateString();
    function mixed(id) {
      var h = 7;
      for (var i = 0, s = day + id; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
      return h;
    }
    return TOP.slice().sort(function (a, b) {
      return !!seen[a.id] - !!seen[b.id] || mixed(a.id) - mixed(b.id);
    });
  }
  function markSeen(id) {
    if (S.seen === id || !TOP.some(function (c) { return c.id === id; })) return;
    var seen = stored(SEEN_KEY);
    S.seen = id;
    seen[id] = Date.now();
    store(SEEN_KEY, seen);
  }
  function openedChannel() {
    var path = location.pathname.toLowerCase();
    try { path = decodeURIComponent(path); } catch (e) {}
    TOP.forEach(function (c) {
      var at = ['/channel/' + c.id.toLowerCase(), '/' + String(c.handle).toLowerCase()];
      if (at.some(function (a) { return path === a || path.indexOf(a + '/') === 0; })) markSeen(c.id);
    });
  }

  function part(tag, name, text) { var e = el(tag, '', text); e.className = name; return e; }
  function picture(name, url) {
    var img = part('img', name);
    img.loading = 'lazy';
    if (/^https:\/\/[\w.-]+\.(ytimg|ggpht|googleusercontent)\.com\//.test(url)) img.src = url;
    return img;
  }
  function topCard(channel) {
    var box = part('div', 'ua-card'), head = part('a', 'ua-head'), words = part('div', 'ua-words');
    head.href = '/channel/' + channel.id;
    head.addEventListener('click', function () { markSeen(channel.id); });
    words.appendChild(part('div', 'ua-name', channel.name));
    words.appendChild(part('div', 'ua-more', say(channel.uk, channel.en)));
    head.appendChild(words);
    box.appendChild(head);
    return { channel: channel, box: box, head: head, strip: box.appendChild(part('div', 'ua-strip')) };
  }
  function topVideo(v) {
    var a = part('a', 'ua-video'), pic = part('div', 'ua-pic');
    a.href = '/watch?v=' + v.id;
    pic.appendChild(picture('', 'https://i.ytimg.com/vi/' + v.id + '/hqdefault.jpg'));
    pic.appendChild(part('div', 'ua-time', v.time));
    a.appendChild(pic);
    a.appendChild(part('div', 'ua-title', v.title));
    return a;
  }
  function openTop() {
    S.topPage.textContent = '';
    S.topCards = topOrder().map(topCard);
    S.topCards.forEach(function (c) { S.topPage.appendChild(c.box); });
    S.topPage.appendChild(S.topNote = part('div', 'ua-note'));
    S.topPage.scrollTop = 0;
  }
  // Only cards on the screen and right below it ask YouTube for anything.
  function drawTop() {
    if (!S.topCards || !topIsOpen()) return;
    var edge = S.topPage.clientHeight * 1.5, shown = 0, failed = 0;
    S.topCards.forEach(function (c) {
      if (c.off || c.box.getBoundingClientRect().top < edge) fillCard(c);
      if (!c.off) shown++;
      if (c.failed) failed++;
    });
    S.topNote.textContent = shown && failed < S.topCards.length ? '' :
      say('Зараз не вийшло завантажити. Спробуйте трохи пізніше.', 'Could not load right now. Try again a little later.');
  }
  function fillCard(c) {
    var key = say('uk', 'en') + c.channel.id, all, info;
    if (!c.info) {
      info = stored(TOP_KEY)[key];
      if (info && info.videos) c.info = info;
    }
    if ((!c.info || Math.abs(Date.now() - c.info.at) > TOP_AGE) && !c.loading && Date.now() > (c.retry || 0)) {
      c.loading = true;
      loadChannel(c.channel).then(function (found) {
        all = stored(TOP_KEY);
        all[key] = found;
        store(TOP_KEY, all);
        c.failed = false;
        if (!c.info) c.info = found; // A card on the screen does not change; the next opening shows the fresh one.
        else c.info.at = found.at;
      }, function () {
        c.failed = !c.info;
        c.retry = Date.now() + 60000;
      }).then(function () { c.loading = false; drawTop(); });
    }
    if (!c.info) return;
    if (!c.avatar && c.info.picture) c.head.insertBefore(c.avatar = picture('ua-avatar', c.info.picture), c.head.firstChild);
    // The most watched videos that pass the same check as everywhere else.
    var good = [], waiting = 0;
    c.info.videos.some(function (v) {
      var known = verdict(v.id);
      if (!known) { waiting++; want(v.id, true); }
      if ((known === 'uk' || known === 'dub') && !S.cache['18:' + v.id]) good.push(v);
      return good.length + waiting >= TOP_SHOWN;
    });
    var ids = good.map(function (v) { return v.id; }).join();
    if (c.shown !== ids) {
      c.shown = ids;
      c.strip.textContent = '';
      good.forEach(function (v) { c.strip.appendChild(topVideo(v)); });
    }
    // Nothing here is in Ukrainian any more: no reason to offer the channel.
    c.off = !good.length && !waiting && c.info.videos.every(function (v) { return /^(no|en|off)$/.test(verdict(v.id)); });
    c.box.style.display = c.off ? 'none' : '';
  }
  // YouTube drops the "#top" part of the address while it starts, so after a full load it is put back.
  function loadTop() {
    try { sessionStorage.setItem('uaOpenTop', '1'); } catch (e) {}
    if (topIsOpen()) location.reload();
    else location.href = '/#top';
  }
  try { S.holdTop = !!sessionStorage.getItem('uaOpenTop'); sessionStorage.removeItem('uaOpenTop'); } catch (e) {}
  function keepTop(bar) {
    if (!S.holdTop) return;
    if (location.pathname !== '/' || performance.now() > 10000) S.holdTop = false;
    else if (bar && !location.hash) history.replaceState(history.state, '', '/#top');
  }
  function topIsOpen() { return location.pathname === '/' && location.hash === '#top'; }
  function star(filled) {
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', filled ? 'ua-star ua-full' : 'ua-star');
    path.setAttribute('d', 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z' +
      (filled ? '' : 'M12 7.1l-1.6 3.3-3.6.5 2.6 2.5-.6 3.6 3.2-1.7 3.2 1.7-.6-3.6 2.6-2.5-3.6-.5z'));
    path.setAttribute('fill-rule', 'evenodd');
    svg.appendChild(path);
    return svg;
  }
  // The colours of the page itself, so the tab is as light or dark as the rest of YouTube.
  function matchTheme() {
    var from = document.querySelector('ytm-mobile-topbar-renderer') || document.body, ink = getComputedStyle(document.body).color;
    var paper = [from, document.querySelector('ytm-app'), document.body, document.documentElement].map(function (e) {
      return e ? getComputedStyle(e).backgroundColor : '';
    }).filter(function (c) { return /^rgb\(/.test(c); })[0];
    var style = S.topPage.style;
    if (paper && style.backgroundColor !== paper) style.backgroundColor = paper;
    if (style.color !== ink) style.color = ink;
  }
  function topTab() {
    if (!TOP.length || !document.body) return;
    var bar = document.querySelector('ytm-pivot-bar-renderer'), tab = document.getElementById('ua-tab');
    keepTop(bar);
    var open = topIsOpen();
    if (bar && bar.children.length && !(tab && bar.contains(tab))) {
      if (tab) tab.remove();
      tab = bar.children[bar.children.length > 1 ? 1 : 0].cloneNode(true);
      tab.id = 'ua-tab';
      var title = tab.querySelector('.pivot-bar-item-title');
      if (title) title.textContent = say('Топ', 'Top');
      // YouTube draws its own icons later, so ours does not wait for them.
      tab.querySelectorAll('c3-icon').forEach(function (icon, i) { icon.replaceWith(star(i > 0)); });
      bar.insertBefore(tab, bar.children[1] || null);
    }
    if (!S.topPage || !S.topPage.isConnected) {
      S.topPage = S.topPage || el('div', '');
      S.topPage.id = 'ua-page';
      S.topPage.addEventListener('scroll', drawTop, { passive: true });
      document.body.appendChild(S.topPage);
    }
    document.documentElement.classList.toggle('ua-top', open);
    if (bar) {
      Array.prototype.forEach.call(bar.children, function (item, i) {
        var part = item.querySelector('[role=tab]'), mine = item === tab;
        if (part && (mine || open)) part.setAttribute('aria-selected', String(mine ? open : false));
        else if (part && S.topWasOpen && !i) part.setAttribute('aria-selected', 'true');
      });
    }
    matchTheme();
    openedChannel();
    if (open && !S.topWasOpen) openTop();
    S.topWasOpen = open;
    drawTop();
  }
  // A line with the version at the very end of the "You" page. It opens the app's updates window.
  function versionLine() {
    if (!window.__uaApp) return;
    var line = document.getElementById('ua-version'), page = document.querySelector('.page-container');
    if (!/^\/feed\/(library|you)\b/.test(location.pathname)) { if (line) line.remove(); return; }
    if (!page || (line && line === page.lastElementChild)) return;
    if (!line) {
      line = el('div', 'padding:24px 12px 32px;text-align:center;font-size:12px;line-height:18px;opacity:.6',
        say('Версія ', 'Version ') + window.__uaApp +
        (window.__uaVersion ? say(', фільтр ', ', filter ') + window.__uaVersion : '') + ' · ' + say('Оновлення', 'Updates'));
      line.id = 'ua-version';
      line.addEventListener('click', function () { document.dispatchEvent(new CustomEvent('ua-updates')); });
    }
    line.style.color = getComputedStyle(document.body).color;
    page.appendChild(line);
  }
  function onTab(e) {
    var item = e.target.closest && e.target.closest('ytm-pivot-bar-item-renderer');
    if (!item) return;
    var mine = item.id === 'ua-tab', home = item === item.parentElement.firstElementChild;
    S.holdTop = false;
    if (!mine && !(home && topIsOpen())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (mine && topIsOpen()) S.topPage.scrollTop = 0;
    else if (mine && location.pathname === '/') location.hash = 'top';
    else if (mine) loadTop();
    else history.replaceState(history.state, '', '/');
    setTimeout(topTab, 50);
  }

  // A channel counts as known once one of its videos has played here.
  function watched(p, id) {
    try {
      var about = p.getPlayerResponse().videoDetails;
      if (p.getPlayerState() === 1 && about.videoId === id) markSeen(about.channelId);
    } catch (e) {}
  }

  // Pulling the page down loads it again. Browsers do this themselves, the engine inside the app does not.
  var PULL = 90; // How far the finger has to go, in CSS pixels.
  function canPull(e) {
    if (e.touches.length !== 1 || document.fullscreenElement || scrollY > 0) return false;
    if (/^\/(watch|shorts)/.test(location.pathname)) return false; // It would interrupt the video.
    for (var n = e.target; n && n !== document.body && n.nodeType === 1; n = n.parentElement) {
      if (n.scrollTop > 0) return false;
      // Bars, menus and windows over the page.
      if (n !== S.topPage && getComputedStyle(n).position === 'fixed') return false;
    }
    return true;
  }
  function pullStart(e) {
    S.pull = canPull(e) ? { x: e.touches[0].clientX, y: e.touches[0].clientY, far: 0 } : null;
    if (S.pullMark && !S.reloading) S.pullMark.style.opacity = 0;
  }
  function pullMove(e) {
    if (!S.pull || S.reloading) return;
    var dx = Math.abs(e.touches[0].clientX - S.pull.x), dy = e.touches[0].clientY - S.pull.y;
    // The first movement decides: sideways or up is not a pull.
    if (e.touches.length > 1 || scrollY > 0 || (!S.pull.far && Math.max(dx, -dy) > 10 && dy < 2 * dx)) {
      pullEnd();
      return;
    }
    if (!S.pull.far && dy < 12) return;
    S.pull.far = Math.max(dy, 1);
    if (!S.pullMark) {
      S.pullMark = el('div', '');
      S.pullMark.id = 'ua-pull';
      S.pullMark.appendChild(el('div', ''));
    }
    if (!S.pullMark.isConnected) document.body.appendChild(S.pullMark);
    var part = Math.min(S.pull.far / PULL, 1);
    S.pullMark.style.opacity = part;
    S.pullMark.style.transform = 'translateY(' + part * 64 + 'px) rotate(' + part * 270 + 'deg)';
    S.pullMark.className = part === 1 ? 'ua-ready' : '';
  }
  function pullEnd(e) {
    var far = S.pull ? S.pull.far : 0;
    S.pull = null;
    if (S.reloading || !far) return;
    if (!e || e.type !== 'touchend' || far < PULL) { S.pullMark.style.opacity = 0; return; }
    S.reloading = true;
    S.pullMark.className = 'ua-ready ua-turning';
    if (topIsOpen()) {
      // Ask for the channels' videos anew, but not on every pull: YouTube refuses too many requests.
      var all = stored(TOP_KEY);
      Object.keys(all).forEach(function (k) { if (Date.now() - all[k].at > 10 * 60 * 1000) delete all[k]; });
      store(TOP_KEY, all);
      loadTop();
    } else location.reload();
  }

  function openShort(id) { location.href = '/watch?v=' + id; }
  function route() {
    var id = /^\/shorts\//.test(location.pathname) && videoId(location.pathname);
    if (id && !S.leaving) { S.leaving = true; location.replace('/watch?v=' + id); }
  }

  var shown = ':not([data-ua=uk]):not([data-ua=en])', css = document.createElement('style');
  css.textContent = CARDS.split(',').map(function (c) { return c + shown; }).join(',') + ',' +
    SECTIONS.split(',').map(function (c) { return c + ':not(:has([data-ua=uk],[data-ua=en]))'; }).join(',') +
    ',.ytp-ce-element,.ytp-endscreen-content,.ytp-fullscreen-grid{display:none!important}' +
    // The Shorts shelf keeps two cards per row. Without the rows the visible cards close the gaps.
    ':has(>.ytGridShelfViewModelGridShelfRow){display:flex!important;flex-wrap:wrap;gap:8px}' +
    '.ytGridShelfViewModelGridShelfRow{display:contents!important}' +
    '.ytGridShelfViewModelGridShelfItem{margin:0!important;width:calc(50% - 4px)}' +
    '.ytGridShelfViewModelGridShelfItem:not(:has([data-ua=uk],[data-ua=en])){display:none!important}' +
    // The channel's own card in search results.
    Object.keys(BLOCKED).map(function (id) {
      return ['/channel/' + id, '/' + BLOCKED[id]].map(function (path) {
        return ':is(ytd-channel-renderer,ytm-compact-channel-renderer):has(a[href="' + path + '" i])';
      }).join(',');
    }).join(',') + '{display:none!important}' +
    // The "Топ" tab.
    '#ua-page{display:none;position:fixed;inset:48px 0;z-index:3;overflow-y:auto;overscroll-behavior:contain;' +
    'background:#fff;color:#0f0f0f}' +
    '.ua-top #ua-page{display:block}.ua-top ytm-browse{visibility:hidden}' +
    '#ua-page a{color:inherit;text-decoration:none}#ua-page .ua-card{padding:12px 0 4px;min-height:200px}' +
    '#ua-page .ua-head{display:flex;align-items:center;gap:12px;padding:0 12px 10px}' +
    '#ua-page .ua-avatar{width:48px;height:48px;border-radius:50%;flex:none}' +
    '#ua-page .ua-name{font-size:16px;line-height:22px;font-weight:500}#ua-page .ua-more{font-size:13px;opacity:.7}' +
    '#ua-page .ua-strip{display:flex;gap:8px;overflow-x:auto;padding:0 12px;scrollbar-width:none}' +
    '#ua-page .ua-video{flex:none;width:58%}' +
    '#ua-page .ua-pic{position:relative;aspect-ratio:16/9;background:#8883;border-radius:8px;overflow:hidden}' +
    '#ua-page .ua-pic img{width:100%;height:100%;object-fit:cover;display:block}' +
    '#ua-page .ua-time{position:absolute;right:6px;bottom:6px;background:#000c;color:#fff;border-radius:4px;' +
    'padding:1px 4px;font-size:12px}' +
    '#ua-page .ua-title{font-size:14px;line-height:19px;padding:6px 0;display:-webkit-box;-webkit-line-clamp:2;' +
    '-webkit-box-orient:vertical;overflow:hidden}' +
    '.ua-star{width:24px;height:24px;fill:currentcolor}' +
    '#ua-tab [aria-selected=false] .ua-full,#ua-tab [aria-selected=true] .ua-star:not(.ua-full){display:none}' +
    // Pulling down to load the page again.
    '#ua-pull{position:fixed;top:0;left:calc(50% - 20px);width:40px;height:40px;z-index:4;opacity:0;pointer-events:none;' +
    'box-sizing:border-box;padding:9px;border-radius:50%;background:#fff;box-shadow:0 1px 6px #0006}' +
    '#ua-pull div{box-sizing:border-box;width:22px;height:22px;border:3px solid #999;border-top-color:transparent;' +
    'border-radius:50%}#ua-pull.ua-ready div{border-color:#f03 #f03 #f03 transparent}' +
    '#ua-pull.ua-turning div{animation:ua-turn .8s linear infinite}@keyframes ua-turn{to{transform:rotate(360deg)}}' +
    '#ua-page .ua-note{padding:32px 24px;text-align:center;font-size:16px}' +
    '.ua-hold ytd-continuation-item-renderer,.ua-hold ytm-continuation-item-renderer{display:none!important}' +
    'lazy-list:has(>[data-ua]),ytd-item-section-renderer>#contents:has(>[data-ua])' +
    '{display:flex!important;flex-direction:column}' +
    'ytd-continuation-item-renderer,ytm-continuation-item-renderer{order:99999}' +
    // The floating window is far smaller than any screen: leave only the video in it.
    '@media (max-width:500px) and (max-height:300px) and (min-aspect-ratio:3/2){' +
    'html:has(#movie_player){overflow:hidden!important}' +
    'body:has(#movie_player) *{visibility:hidden!important}' +
    'html body #movie_player,#movie_player video,#movie_player .caption-window,#movie_player .caption-window *' +
    '{visibility:visible!important}' +
    ':has(#movie_player){transform:none!important;contain:none!important;filter:none!important}' +
    '#movie_player{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;' +
    'z-index:2147483647!important;background:#000!important}' +
    '#movie_player .html5-video-container{position:static!important}' +
    '#movie_player video{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;' +
    'object-fit:contain!important;transform:none!important}}';
  document.documentElement.appendChild(css);

  // Shorts open in the normal player, so swiping cannot lead to unchecked videos.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href*="/shorts/"]'), id = a && videoId(a.getAttribute('href'));
    if (id) { e.preventDefault(); e.stopImmediatePropagation(); openShort(id); }
  }, true);
  document.addEventListener('click', onTab, true);
  document.addEventListener('play', guard, true);
  [['touchstart', pullStart], ['touchmove', pullMove], ['touchend', pullEnd], ['touchcancel', pullEnd]].forEach(function (x) {
    document.addEventListener(x[0], x[1], { capture: true, passive: true });
  });
  new MutationObserver(function () {
    if (!S.timer) S.timer = setTimeout(function () { S.timer = 0; scan(); }, 150);
  }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(function () { route(); guard(); pump(); topTab(); versionLine(); }, 400);
  setInterval(function () { S.tries = {}; S.quickFails = 0; scan(); }, 60000); // Failed checks get another chance.
  followLanguage();
  route(); scan(); guard();
})();
