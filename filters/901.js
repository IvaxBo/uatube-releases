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
  var SUBTITLES = 'uk'; // Subtitle language for English audio: 'uk' or 'en'.
  // Channels hidden everywhere, whatever the language. This file is published, so keep reasons out of it.
  var BLOCKED = {
    'UC2SAJd-6s1KtTPRDQFcd2mw': '@weezzykk', // Weezzy
    'UC8JSQsPmd_qYVK6YoA8E22g': '@dauross', // Dauross
    'UCJ2SldAqfHRbvU5t9TMkMYw': '@Eyexord', // EYEXORD
    'UC16XZ-CfHbi5MkGJWih4Fcg': '@romaheniy', // рома геній
    'UCX3zNLv5ZY1pAxUjPeCciuQ': '@thetremba', // thetremba
    'UC8APk2qmaKtqPZMcSNrI__A': '@YevhenMostovyk' // Yozhyk
  };
  // Channels of the "Топ" tab.
  var TOP = {
    // Only channels that have been checked. While this is empty, there is no tab.
    'UCByAV9NcjtfI7l7TpEuATCQ': 'В Ігоря',
    'UCvCz9XNCdiTr04Uh_9jgFOw': 'LOLka',
    'UCulflMIQOErPM4hhxLwKXhA': 'Бакі'
  };
  // Older versions could save wrong verdicts.
  ['uaVerdicts1', 'uaVerdicts2', 'uaVerdicts3'].forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
  try { S.cache = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}

  function el(tag, css, text) {
    var e = document.createElement(tag);
    e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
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
        state = v ? (v === 'dub' ? 'uk' : v === 'off' ? 'no' : v) : id ? 'wait' : 'no';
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
      S.block.appendChild(el('div', '', 'Це відео тут недоступне'));
      var b = el('button', 'background:#ffd700;color:#000;border:0;border-radius:24px;padding:14px 28px;' +
        'font:18px sans-serif;cursor:pointer', 'Інші відео');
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
    if (/^(uk|dub|en)$/.test(v)) {
      block(false);
      if (S.held === id) { S.held = null; if (p && p.playVideo) p.playVideo(); }
      keepTrack(p, id, v);
      keepSubtitles(p, id, v);
      return;
    }
    if (media && !media.paused) {
      if (!v) S.held = id;
      if (p && p.pauseVideo) p.pauseVideo();
      media.pause();
    }
    block(!!v);
  }

  // The "Топ" tab: new videos of the TOP channels. It is open while the address is /#top, so "back" works.
  var TOP_KEY = 'uaTop', TOP_AGE = 2 * 3600 * 1000, TOP_STEP = 12, TOP_EACH = 10;
  var UNITS = [[/^сек/, 1], [/^хв/, 60], [/^год/, 3600], [/^(день|дн)/, 86400], [/^тиж/, 604800], [/^міс/, 2592000], [/^р[оі]к/, 31536000]];
  function seconds(ago) {
    var m = /(\d+)\s+([а-яіїє]+)/i.exec(ago || ''), unit = m && UNITS.filter(function (u) { return u[0].test(m[2].toLowerCase()); })[0];
    return unit ? m[1] * unit[1] : 1e10;
  }
  function plain(t) { return !t ? '' : t.simpleText || (t.runs || []).map(function (r) { return r.text; }).join(''); }
  function channelVideos(channel) {
    // The parameter is YouTube's own code for the "Videos" tab of a channel, newest first.
    return callApi('browse', { browseId: channel, params: 'EgZ2aWRlb3PyBgQKAjoA' }, 'uk').then(function (data) {
      var found = [];
      (function walk(o) {
        if (!o || typeof o !== 'object' || found.length >= TOP_EACH) return;
        // Without a length it is a stream or has not come out yet.
        if (o.videoId && o.title && o.lengthText) {
          found.push({ id: o.videoId, by: channel, title: plain(o.title), ago: plain(o.publishedTimeText), time: plain(o.lengthText) });
          return;
        }
        Object.keys(o).forEach(function (k) { walk(o[k]); });
      })(data);
      return found;
    });
  }
  // The newest video of every channel, then the second newest of every channel, and so on.
  function mix(lists) {
    var all = [];
    for (var n = 0; n < TOP_EACH; n++) {
      all = all.concat(lists.map(function (l) { return l[n]; }).filter(Boolean)
        .sort(function (a, b) { return seconds(a.ago) - seconds(b.ago); }));
    }
    return all;
  }
  function loadTop() {
    var ids = Object.keys(TOP), names = ids.join(), saved = null;
    if (S.topLoading || Date.now() < (S.topRetry || 0)) return;
    try { saved = JSON.parse(localStorage.getItem(TOP_KEY)); } catch (e) {}
    if (saved && saved.names === names) {
      if (!S.top) showTop(saved.videos);
      if (Math.abs(Date.now() - saved.at) < TOP_AGE) return;
    }
    S.topLoading = true;
    var lists = [], next = 0;
    function one() {
      if (next >= ids.length) return;
      var i = next++;
      return channelVideos(ids[i]).then(function (l) { lists[i] = l; }, function () { lists[i] = []; }).then(one);
    }
    Promise.all([one(), one(), one()]).then(function () {
      var videos = mix(lists), missing = lists.filter(function (l) { return !l.length; }).length;
      S.topLoading = false;
      if (missing) S.topRetry = Date.now() + 60000;
      if (missing > ids.length / 2) { S.topFailed = true; drawTop(); return; } // Keep what there is, try again later.
      S.topFailed = false;
      try { localStorage.setItem(TOP_KEY, JSON.stringify({ names: names, at: Date.now() - (missing ? TOP_AGE - 600000 : 0), videos: videos })); } catch (e) {}
      // The list does not change under the finger: a fresh one waits for the next opening.
      if (!S.top || !S.topPage.scrollTop) showTop(videos);
    });
  }
  function showTop(videos) {
    S.top = videos;
    S.topLimit = TOP_STEP;
    S.topPage.textContent = '';
    S.topCards = [];
    S.topPage.appendChild(S.topNote = el('div', ''));
    S.topNote.className = 'ua-note';
    drawTop();
  }
  function topCard(v) {
    function part(name, text) { var e = el('div', '', text); e.className = name; return e; }
    var a = document.createElement('a'), pic = part('ua-pic'), img = document.createElement('img');
    a.href = '/watch?v=' + v.id;
    img.loading = 'lazy';
    img.src = 'https://i.ytimg.com/vi/' + v.id + '/hqdefault.jpg';
    pic.appendChild(img);
    pic.appendChild(part('ua-time', v.time));
    a.appendChild(pic);
    a.appendChild(part('ua-name', v.title));
    a.appendChild(part('ua-more', TOP[v.by] + (v.ago ? ' · ' + v.ago : '')));
    return a;
  }
  function drawTop() {
    if (!S.topPage || !topIsOpen()) return;
    var page = S.topPage, wait = 0, shown = 0, videos = S.top || [];
    if (page.scrollTop + 2 * page.clientHeight > page.scrollHeight && S.topReady) S.topLimit += TOP_STEP;
    videos.slice(0, S.topLimit).forEach(function (v, i) {
      if (!S.topCards[i]) page.insertBefore(S.topCards[i] = topCard(v), S.topNote);
      var known = verdict(v.id), on = (known === 'uk' || known === 'dub') && !S.cache['18:' + v.id];
      if (!known) { wait++; want(v.id, true); }
      if (on) shown++;
      S.topCards[i].classList.toggle('ua-on', on);
    });
    S.topReady = !wait;
    var more = wait || S.topLoading || S.topLimit < videos.length;
    if (!S.topNote) page.appendChild(S.topNote = el('div', '')).className = 'ua-note';
    S.topNote.textContent = more && !(S.topFailed && !videos.length) ? 'Завантажуємо…' :
      shown ? '' : 'Зараз не вийшло завантажити. Спробуйте трохи пізніше.';
  }
  function topIsOpen() { return location.pathname === '/' && location.hash === '#top'; }
  function topTab() {
    if (!Object.keys(TOP).length || !document.body) return;
    var bar = document.querySelector('ytm-pivot-bar-renderer'), tab = document.getElementById('ua-tab'), open = topIsOpen();
    if (bar && bar.children.length && !(tab && bar.contains(tab))) {
      if (tab) tab.remove();
      tab = bar.children[bar.children.length > 1 ? 1 : 0].cloneNode(true);
      tab.id = 'ua-tab';
      var title = tab.querySelector('.pivot-bar-item-title');
      if (title) title.textContent = 'Топ';
      tab.querySelectorAll('path').forEach(function (p, i) {
        p.setAttribute('d', 'M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z' +
          (i ? '' : 'M12 7.1l-1.6 3.3-3.6.5 2.6 2.5-.6 3.6 3.2-1.7 3.2 1.7-.6-3.6 2.6-2.5-3.6-.5z'));
        p.setAttribute('fill-rule', 'evenodd');
      });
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
    S.topWasOpen = open;
    if (open) { loadTop(); drawTop(); }
  }
  function onTab(e) {
    var item = e.target.closest && e.target.closest('ytm-pivot-bar-item-renderer');
    if (!item) return;
    var mine = item.id === 'ua-tab', home = item === item.parentElement.firstElementChild;
    if (!mine && !(home && topIsOpen())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (mine && topIsOpen()) S.topPage.scrollTop = 0;
    else if (mine && location.pathname === '/') location.hash = 'top';
    else if (mine) location.href = '/#top';
    else history.replaceState(history.state, '', '/');
    setTimeout(topTab, 50);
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
    // The channel's own card in search results.
    Object.keys(BLOCKED).map(function (id) {
      return ['/channel/' + id, '/' + BLOCKED[id]].map(function (path) {
        return ':is(ytd-channel-renderer,ytm-compact-channel-renderer):has(a[href="' + path + '" i])';
      }).join(',');
    }).join(',') + '{display:none!important}' +
    // The "Топ" tab.
    '#ua-page{display:none;position:fixed;inset:48px 0;z-index:3;overflow-y:auto;overscroll-behavior:contain;' +
    'background:var(--yt-spec-base-background,#fff);color:var(--yt-spec-text-primary,#0f0f0f)}' +
    '.ua-top #ua-page{display:block}.ua-top ytm-browse{visibility:hidden}' +
    '#ua-page a{display:none;color:inherit;text-decoration:none;padding-bottom:16px}#ua-page a.ua-on{display:block}' +
    '#ua-page .ua-pic{position:relative;aspect-ratio:16/9;background:#8883}' +
    '#ua-page img{width:100%;height:100%;object-fit:cover;display:block}' +
    '#ua-page .ua-time{position:absolute;right:8px;bottom:8px;background:#000c;color:#fff;border-radius:4px;' +
    'padding:2px 5px;font-size:12px}' +
    '#ua-page .ua-name{font-size:16px;line-height:22px;padding:10px 12px 2px}' +
    '#ua-page .ua-more{font-size:13px;padding:0 12px;color:var(--yt-spec-text-secondary,#606060)}' +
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
  new MutationObserver(function () {
    if (!S.timer) S.timer = setTimeout(function () { S.timer = 0; scan(); }, 150);
  }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(function () { route(); guard(); pump(); topTab(); }, 400);
  setInterval(function () { S.tries = {}; S.quickFails = 0; scan(); }, 60000); // Failed checks get another chance.
  route(); scan(); guard();
})();
