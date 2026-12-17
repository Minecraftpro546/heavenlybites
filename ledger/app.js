/* The Long Night Ledger reader. Plain JS.
   Routes: #/ home · #/read/N chapter · #/read/N/quiz chapter at its quiz · #/revise · #/codex */
(function () {
  'use strict';
  var NOVEL = window.NOVEL;
  var book = NOVEL.book, chapters = NOVEL.chapters, terms = NOVEL.terms || [], codex = NOVEL.codex || { groups: [] };
  var app = document.getElementById('app');
  var root = document.documentElement;

  /* ---------- storage ---------- */
  function load(key, fallback) { try { var v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; } }
  function save(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }
  var DEFAULTS = { theme: 'paper', font: 'serif', leading: 'comfortable', width: 'medium', size: null, study: 'on', pin: 'off', intro: 'on' };
  var settings = Object.assign({}, DEFAULTS, load('lnl:settings', {}));
  var progress = load('lnl:progress', {});   // furthest point reached per chapter, 0..1
  var position = load('lnl:position', {});   // last scroll point per chapter, 0..1
  var last = load('lnl:last', null);         // { ch, t }
  var quiz = load('lnl:quiz', {});           // { "1": { "0": 1, "1": 0 } }  1 = got it, 0 = missed
  var spans = load('lnl:spans', {});         // word/phrase highlights: { "1": [ { id, pi, snip, s, e, text, c, note, t } ] }
  var marks = load('lnl:marks', {});         // { "1": { "12": { hl: 'amber', note: '...', bm: true, snip: '...', t } } }
  var TTS = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

  /* ---------- helpers ---------- */
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function icon(id) { return '<svg class="icon" aria-hidden="true"><use href="#i-' + id + '"/></svg>'; }
  function chapterByNum(n) { for (var i = 0; i < chapters.length; i++) if (chapters[i].num === n) return chapters[i]; return null; }
  function isRead(c) { return (progress[c.num] || 0) >= 0.97; }
  function totalWords() { return chapters.reduce(function (a, c) { return a + c.words; }, 0); }
  function fmt(n) { return n.toLocaleString('en-US'); }
  function arcSplit(arc) { var m = arc.match(/^(.*?)\s*\(([^)]*)\)\s*$/); return m ? { en: m[1], hz: m[2].split(' ')[0] } : { en: arc, hz: '' }; }
  function furthest() {
    var n = last ? last.ch : 0;
    Object.keys(progress).forEach(function (k) { if (progress[k] > 0.01) n = Math.max(n, +k); });
    return n;
  }
  function quizScore(c) {
    if (!c.quiz) return null;
    var m = quiz[c.num] || {}, right = 0, done = 0;
    Object.keys(m).forEach(function (k) { done++; if (m[k] === 1) right++; });
    return { right: right, done: done, total: c.quiz.qs.length };
  }
  function docPct() { var max = document.documentElement.scrollHeight - innerHeight; return max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0; }
  function toPct(p) { var max = document.documentElement.scrollHeight - innerHeight; window.scrollTo(0, Math.round(p * max)); }
  function keepPlace(fn) { var p = docPct(); fn(); requestAnimationFrame(function () { toPct(p); }); }

  /* ---------- settings ---------- */
  function applySettings() {
    root.dataset.theme = settings.theme;
    root.dataset.font = settings.font;
    root.dataset.leading = settings.leading;
    root.dataset.width = settings.width;
    root.dataset.study = settings.study;
    if (settings.size) root.style.setProperty('--read-size', settings.size + 'px'); else root.style.removeProperty('--read-size');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#f6f1e7';
    save('lnl:settings', settings);
  }
  function currentSize() { return settings.size || parseFloat(getComputedStyle(root).getPropertyValue('--read-size')) || 19; }

  /* ---------- persistent chrome: scrim, drawer, settings sheet, term popover ---------- */
  function seg(name, options) {
    return '<div class="seg" role="group">' + options.map(function (o) {
      return '<button data-set="' + name + '" data-val="' + o[0] + '" aria-pressed="' + (settings[name] === o[0]) + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  var chrome = document.createElement('div');
  chrome.innerHTML =
    '<div class="scrim" id="scrim"></div>' +
    '<aside class="panel drawer" id="toc" aria-label="Chapters" aria-hidden="true">' +
      '<header><h2>Chapters</h2><button class="icon-btn" data-close aria-label="Close">' + icon('close') + '</button></header>' +
      '<div class="drawer-body" id="toc-body"></div>' +
      '<nav class="drawer-foot"><a href="#/revise">Revision</a><a href="#/codex">Codex</a><a href="#/notes">Notes</a></nav>' +
    '</aside>' +
    '<aside class="panel sheet" id="settings" aria-label="Reading settings" aria-hidden="true">' +
      '<div class="grab" aria-hidden="true"></div><header><h2>Reading settings</h2><button class="icon-btn" data-close aria-label="Close">' + icon('close') + '</button></header>' +
      '<div class="set"><h3>Theme</h3><div class="swatches">' + [['paper', 'Paper', '#f6f1e7', '#2a2520'], ['sepia', 'Sepia', '#efe2c8', '#3a2e21'], ['jade', 'Jade', '#e2eae4', '#1e2923'], ['night', 'Night', '#141210', '#dbd1c1']].map(function (t) {
        return '<button class="swatch" data-set="theme" data-val="' + t[0] + '" aria-pressed="' + (settings.theme === t[0]) + '"><span style="background:' + t[2] + ';color:' + t[3] + '">Aa</span>' + t[1] + '</button>';
      }).join('') + '</div></div>' +
      '<div class="set"><h3>Text size</h3><div class="stepper"><button id="size-down" aria-label="Smaller text">A−</button><output id="size-out"></output><button id="size-up" aria-label="Larger text">A+</button></div></div>' +
      '<div class="set"><h3>Font</h3>' + seg('font', [['serif', 'Serif'], ['sans', 'Sans']]) + '</div>' +
      '<div class="set"><h3>Line spacing</h3>' + seg('leading', [['compact', 'Compact'], ['comfortable', 'Comfortable'], ['airy', 'Airy']]) + '</div>' +
      '<div class="set"><h3>Page width</h3>' + seg('width', [['narrow', 'Narrow'], ['medium', 'Medium'], ['wide', 'Wide']]) + '</div>' +
      '<div class="set"><h3>Study mode</h3>' + seg('study', [['on', 'Show Dao Insights'], ['off', 'Story only']]) +
        '<p class="set-note">Story only hides the insight boxes inside chapters. Recaps and quizzes stay at the end.</p></div>' +
      '<div class="set"><h3>Opening scene</h3>' + seg('intro', [['on', 'Play when I arrive'], ['off', 'Off']]) +
        '<button class="row-btn" data-intro>' + icon('play') + '<span>Play it now<small>The river of time, about eight seconds</small></span></button></div>' +
      '<div class="set set-app"><h3>App</h3>' +
        '<button class="row-btn" data-install>' + icon('addhome') + '<span>Add to Home Screen<small>Opens like an app and works offline</small></span></button>' +
        '<button class="row-btn" data-share="site">' + icon('share') + '<span>Share the novel<small>Send the link to a friend</small></span></button>' +
      '</div>' +
      '<button class="reset" id="reset">Reset to defaults</button>' +
    '</aside>' +
    '<aside class="panel sheet install" id="install" aria-label="Add to Home Screen" aria-hidden="true">' +
      '<div class="grab" aria-hidden="true"></div><header><h2>Add to Home Screen</h2><button class="icon-btn" data-close aria-label="Close">' + icon('close') + '</button></header>' +
      '<div class="install-body" id="install-body"></div>' +
    '</aside>' +
    '<div class="toast" id="toast" role="status" aria-live="polite"></div>' +
    '<div class="pop" id="pop" role="dialog" aria-modal="false" aria-hidden="true"></div>' +
    '<div class="panel search" id="search" role="dialog" aria-label="Search" aria-hidden="true">' +
      '<div class="search-box">' + icon('search') + '<input id="search-in" type="search" placeholder="Search the story" autocomplete="off" aria-label="Search the story">' +
        '<button class="icon-btn" data-close aria-label="Close search">' + icon('close') + '</button></div>' +
      '<label class="search-opt"><input type="checkbox" id="search-all"> Include chapters I haven\u2019t started</label>' +
      '<div class="search-res" id="search-res" aria-live="polite"></div>' +
    '</div>' +
    '<div class="ptools" id="ptools" role="toolbar" aria-label="Paragraph tools" aria-hidden="true"></div>' +
    '<div class="player" id="player" aria-label="Read aloud" aria-hidden="true">' +
      '<button class="icon-btn" id="pl-back" aria-label="Previous paragraph">' + icon('back') + '</button>' +
      '<button class="pl-main" id="pl-play" aria-label="Pause">' + icon('pause') + '</button>' +
      '<button class="icon-btn" id="pl-fwd" aria-label="Next paragraph">' + icon('fwd') + '</button>' +
      '<button class="pl-speed" id="pl-speed" aria-label="Reading speed">1\u00d7</button>' +
      '<select id="pl-voice" aria-label="Voice"></select>' +
      '<button class="icon-btn" id="pl-x" aria-label="Stop reading aloud">' + icon('close') + '</button>' +
    '</div>';
  document.body.appendChild(chrome);

  var scrim = document.getElementById('scrim'), toc = document.getElementById('toc'), sheet = document.getElementById('settings'), pop = document.getElementById('pop');
  var searchEl = document.getElementById('search'), ptools = document.getElementById('ptools'), player = document.getElementById('player');
  var installEl = document.getElementById('install'), toastEl = document.getElementById('toast');
  var openPanel = null, lastFocus = null;
  function openP(panel, btn) {
    closeP(); closePop();
    if (panel === toc) document.getElementById('toc-body').innerHTML = chapterList(currentChapter);
    openPanel = panel; lastFocus = btn || null;
    panel.classList.add('is-open'); panel.setAttribute('aria-hidden', 'false');
    scrim.classList.add('is-open'); if (btn) btn.setAttribute('aria-expanded', 'true');
    var bar = document.getElementById('bar'); if (bar) bar.classList.remove('is-hidden');
    if (panel === sheet) showSize();
    if (panel === searchEl) { var si = document.getElementById('search-in'); si.focus(); si.select(); setTimeout(function () { if (openPanel === searchEl && document.activeElement !== si) si.focus(); }, 60); runSearch(); return; }
    var cur = panel.querySelector('.is-current') || panel.querySelector('button, a');
    if (cur) { cur.focus({ preventScroll: true }); if (cur.classList.contains('is-current')) cur.scrollIntoView({ block: 'center' }); }
  }
  function closeP() {
    if (!openPanel) return;
    openPanel.classList.remove('is-open'); openPanel.setAttribute('aria-hidden', 'true');
    scrim.classList.remove('is-open');
    document.querySelectorAll('[aria-expanded="true"]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); });
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
    openPanel = null;
  }
  scrim.onclick = closeP;
  chrome.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = closeP; });
  toc.addEventListener('click', function (e) { if (e.target.closest('a')) closeP(); });

  function showSize() {
    var s = currentSize();
    document.getElementById('size-out').textContent = s + ' px';
    document.getElementById('size-down').disabled = s <= 14;
    document.getElementById('size-up').disabled = s >= 28;
  }
  document.getElementById('size-down').onclick = function () { keepPlace(function () { settings.size = Math.max(14, currentSize() - 1); applySettings(); }); showSize(); };
  document.getElementById('size-up').onclick = function () { keepPlace(function () { settings.size = Math.min(28, currentSize() + 1); applySettings(); }); showSize(); };
  sheet.addEventListener('click', function (e) {
    var b = e.target.closest('[data-set]'); if (!b) return;
    var name = b.dataset.set;
    keepPlace(function () { settings[name] = b.dataset.val; applySettings(); });
    sheet.querySelectorAll('[data-set="' + name + '"]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
  });
  document.getElementById('reset').onclick = function () {
    keepPlace(function () { settings = Object.assign({}, DEFAULTS); applySettings(); });
    sheet.querySelectorAll('[data-set]').forEach(function (x) { x.setAttribute('aria-pressed', String(settings[x.dataset.set] === x.dataset.val)); });
    showSize();
  };

  // any [data-open] button opens a panel
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-open]'); if (!b) return;
    openP({ toc: toc, settings: sheet, search: searchEl, install: installEl }[b.dataset.open] || sheet, b);
  });

  /* ---------- glossary popover ---------- */
  var popFor = null;
  function closePop() {
    if (!popFor) return;
    pop.classList.remove('is-open'); pop.setAttribute('aria-hidden', 'true');
    popFor.setAttribute('aria-expanded', 'false');
    popFor = null;
  }
  function openPop(btn) {
    var t = terms[+btn.dataset.t]; if (!t) return;
    if (popFor === btn) return closePop();
    closePop();
    pop.innerHTML =
      '<div class="pop-head">' +
        (t.hz ? '<span class="pop-hz">' + esc(t.hz) + '</span>' : '') +
        '<span class="pop-names">' + (t.py ? '<span class="pop-py">' + esc(t.py) + '</span>' : '') + (t.en ? '<span class="pop-en">' + esc(t.en) + '</span>' : '') + '</span>' +
        '<button class="icon-btn pop-x" aria-label="Close">' + icon('close') + '</button>' +
      '</div>' +
      (t.story ? '<p class="pop-row"><span>In the story</span>' + t.story + '</p>' : '') +
      (t.real && !/^\(/.test(t.real.replace(/<[^>]+>/g, '')) ? '<p class="pop-row"><span>Real concept</span>' + t.real + '</p>' : '') +
      '<p class="pop-src">From Chapter ' + t.ch + ' · <a href="#/codex/terms">All terms</a></p>';
    pop.querySelector('.pop-x').onclick = closePop;
    popFor = btn; btn.setAttribute('aria-expanded', 'true');
    // position: under the term if it fits, otherwise above; phones get a bottom card (CSS)
    var r = btn.getBoundingClientRect(), w = Math.min(340, innerWidth - 24);
    pop.style.width = w + 'px';
    pop.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + 'px';
    pop.classList.add('is-measuring');
    var h = pop.offsetHeight;
    pop.classList.remove('is-measuring');
    var below = r.bottom + 10 + h < innerHeight;
    pop.style.top = (below ? r.bottom + 10 : Math.max(12, r.top - 10 - h)) + 'px';
    pop.dataset.side = below ? 'below' : 'above';
    pop.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(function () { pop.classList.add('is-open'); });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button.term');
    if (b) { e.preventDefault(); openPop(b); return; }
    if (popFor && !e.target.closest('#pop')) closePop();
  });
  window.addEventListener('scroll', function () { if (popFor && innerWidth > 600) closePop(); }, { passive: true });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closePop(); closeP(); closeTools(); return; }
    if (e.key === '/' && !openPanel && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) { e.preventDefault(); openP(searchEl, null); }
  });

  /* ---------- shared pieces ---------- */
  var currentChapter = null;
  function chapterList(currentNum) {
    var html = '', arc = null, inDrawer = currentNum !== undefined;
    chapters.forEach(function (c) {
      if (c.arc !== arc) {
        if (arc !== null) html += '</ol>';
        arc = c.arc; var a = arcSplit(arc);
        html += '<p class="arc-name">' + esc(a.en) + (a.hz ? '<span class="cjk">' + esc(a.hz) + '</span>' : '') + '</p><ol class="ch-list">';
      }
      var p = progress[c.num] || 0, status, qs = quizScore(c);
      if (p >= 0.97) status = icon('check') + 'Read';
      else if (p > 0.02) status = '<span class="pct">' + Math.round(p * 100) + '%</span>';
      else status = c.minutes + ' min';
      var meta = esc(c.topic) + (qs && qs.done ? ' · Quiz ' + qs.right + '/' + qs.total : '');
      var cls = 'ch-row' + (p >= 0.97 ? ' is-read' : '') + (c.num === currentNum ? ' is-current' : '');
      html += '<li><a class="' + cls + '" href="#/read/' + c.num + '"' + (c.num === currentNum ? ' aria-current="page"' : '') + '>' +
        '<span class="seal">' + c.num + '</span>' +
        '<span><span class="t">' + esc(c.title) + (c.hanzi ? '<span class="cjk">' + esc(c.hanzi) + '</span>' : '') + '</span>' +
        (!inDrawer ? '<span class="m">' + meta + '</span>' : '') + '</span>' +
        (!inDrawer ? '<span class="st">' + status + '</span>' : '') +
        '</a></li>';
    });
    return html + '</ol>';
  }
  function siteHeader(active) {
    function link(href, label, key) { return '<a href="' + href + '"' + (active === key ? ' aria-current="page"' : '') + '>' + label + '</a>'; }
    return '<header class="site-head">' +
      '<a class="brand" href="#/"><span class="seal brand-seal">长</span><span class="brand-t">' + esc(book.title) + '</span></a>' +
      '<nav class="site-nav" aria-label="Site">' + link('#/', 'Chapters', 'home') + link('#/revise', 'Revision', 'revise') + link('#/codex', 'Codex', 'codex') + link('#/notes', 'Notes', 'notes') + '</nav>' +
      '<button class="icon-btn" data-open="search" aria-label="Search" aria-controls="search" aria-expanded="false">' + icon('search') + '</button>' +
      '<button class="icon-btn" data-open="settings" aria-label="Reading settings" aria-controls="settings" aria-expanded="false">' + icon('type') + '</button>' +
    '</header>';
  }

  /* ---------- home ---------- */
  function renderHome() {
    document.title = book.title;
    var resume = last && chapterByNum(last.ch), primary;
    if (resume) {
      var pct = Math.round((position[resume.num] || 0) * 100);
      var done = isRead(resume) && resume.num < chapters[chapters.length - 1].num;
      var target = done ? chapterByNum(resume.num + 1) || resume : resume;
      primary = '<a class="btn btn-primary" href="#/read/' + target.num + '">' + icon('book') +
        (done ? 'Next: Chapter ' + target.num : 'Continue Chapter ' + target.num + (pct > 2 ? ' <small>' + pct + '%</small>' : '')) + '</a>';
    } else {
      primary = '<a class="btn btn-primary" href="#/read/' + chapters[0].num + '">' + icon('book') + 'Start reading</a>';
    }
    var arcs = chapters.reduce(function (s, c) { s[c.arc] = 1; return s; }, {});
    app.innerHTML = siteHeader('home') +
      '<main id="main" class="home">' +
        '<section class="hero">' +
          '<div class="cover">' + NOVEL.cover + '</div>' +
          '<div class="hero-text">' +
            '<h1 class="book-title">' + esc(book.title) + '</h1>' +
            '<p class="book-sub"><span class="cjk">' + esc(book.hanzi) + '</span>' + esc(book.pinyin) + ' · ' + esc(book.byline) + '</p>' +
            '<ul class="tags">' + book.tags.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' +
            '<div class="synopsis">' + book.synopsis.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>' +
            '<div class="stats"><span><b>' + chapters.length + '</b>Chapters</span><span><b>' + Object.keys(arcs).length + '</b>Arcs</span><span><b>' + fmt(totalWords()) + '</b>Words</span></div>' +
            '<div class="actions">' + primary + '<a class="btn btn-ghost" href="#/revise">Revision</a>' +
              '<div class="actions-sub"><button class="btn btn-ghost btn-sm" data-share="site">' + icon('share') + 'Share</button>' +
              (isStandalone() ? '' : '<button class="btn btn-ghost btn-sm" data-install>' + icon('addhome') + 'Add to Home Screen</button>') + '</div></div>' +
          '</div>' +
        '</section>' +
        '<section aria-labelledby="contents"><div class="toc-head"><h2 id="contents" tabindex="-1">Chapters</h2><span>' +
          chapters.filter(isRead).length + ' of ' + chapters.length + ' read</span></div>' + chapterList() + '</section>' +
        '<p class="foot">Progress, quiz scores and settings are saved on this device.</p>' +
      '</main>';
    window.scrollTo(0, 0);
  }

  /* ---------- quiz ---------- */
  function quizBlock(c) {
    if (!c.quiz) return c.exam ? '<section class="study" id="quiz"><p class="study-label">考核 · Test yourself</p><h2>Sect Examination</h2><div class="prose">' + c.exam + '</div></section>' : '';
    var marks = quiz[c.num] || {};
    var items = c.quiz.qs.map(function (q, i) {
      var m = marks[i], state = m === 1 ? ' is-right' : m === 0 ? ' is-wrong' : '';
      var open = m !== undefined;
      return '<li class="q' + state + (open ? ' is-open' : '') + '" data-i="' + i + '">' +
        '<div class="q-text">' + q + '</div>' +
        '<button class="q-reveal" aria-expanded="' + open + '">' + (open ? 'Hide answer' : 'Show answer') + '</button>' +
        '<div class="q-ans"><div class="q-ans-in">' +
          '<div class="q-ans-text">' + c.quiz.as[i] + '</div>' +
          '<div class="q-mark" role="group" aria-label="How did you do?">' +
            '<button data-mark="1" aria-pressed="' + (m === 1) + '">' + icon('check') + 'Got it</button>' +
            '<button data-mark="0" aria-pressed="' + (m === 0) + '">' + icon('close') + 'Missed it</button>' +
          '</div>' +
        '</div></div>' +
      '</li>';
    }).join('');
    return '<section class="study quiz" id="quiz">' +
      '<p class="study-label">考核 · Test yourself</p><h2>Sect Examination</h2>' +
      '<p class="q-help">Answer in your head or on paper, then open the answer and mark yourself honestly.</p>' +
      '<div class="q-score" aria-live="polite"></div>' +
      '<ol class="q-list">' + items + '</ol>' +
      '<button class="q-reset">Reset this quiz</button>' +
    '</section>';
  }
  function wireQuiz(c, el) {
    if (!el || !c.quiz) return;
    function score() {
      var s = quizScore(c);
      el.querySelector('.q-score').innerHTML = s.done
        ? '<b>' + s.right + '</b> of ' + s.total + ' right' + (s.done < s.total ? ' · ' + (s.total - s.done) + ' left' : '') + '<span class="q-bar"><i style="transform:scaleX(' + (s.right / s.total) + ')"></i></span>'
        : s.total + ' questions';
    }
    score();
    el.addEventListener('click', function (e) {
      var li = e.target.closest('.q');
      if (e.target.closest('.q-reveal')) {
        var open = li.classList.toggle('is-open');
        var b = li.querySelector('.q-reveal'); b.setAttribute('aria-expanded', String(open)); b.textContent = open ? 'Hide answer' : 'Show answer';
        return;
      }
      var mb = e.target.closest('[data-mark]');
      if (mb) {
        var v = +mb.dataset.mark, i = li.dataset.i;
        quiz[c.num] = quiz[c.num] || {};
        if (quiz[c.num][i] === v) delete quiz[c.num][i]; else quiz[c.num][i] = v;
        save('lnl:quiz', quiz);
        var m = quiz[c.num][i];
        li.classList.toggle('is-right', m === 1); li.classList.toggle('is-wrong', m === 0);
        li.querySelectorAll('[data-mark]').forEach(function (x) { x.setAttribute('aria-pressed', String(+x.dataset.mark === m)); });
        score();
        return;
      }
      if (e.target.closest('.q-reset')) {
        delete quiz[c.num]; save('lnl:quiz', quiz);
        el.querySelectorAll('.q').forEach(function (q) {
          q.classList.remove('is-right', 'is-wrong', 'is-open');
          var b = q.querySelector('.q-reveal'); b.setAttribute('aria-expanded', 'false'); b.textContent = 'Show answer';
          q.querySelectorAll('[data-mark]').forEach(function (x) { x.setAttribute('aria-pressed', 'false'); });
        });
        score();
      }
    });
  }

  /* ---------- reader ---------- */
  var cleanup = null;
  function studyBlock(label, title, html, id) {
    if (!html) return '';
    return '<section class="study"' + (id ? ' id="' + id + '"' : '') + '><p class="study-label">' + label + '</p><h2>' + title + '</h2><div class="prose">' + html + '</div></section>';
  }
  function renderReader(num, jump) {
    var c = chapterByNum(num);
    if (!c) { location.hash = '#/'; return; }
    currentChapter = c.num;
    var idx = chapters.indexOf(c), prev = chapters[idx - 1], next = chapters[idx + 1];
    document.title = 'Ch. ' + c.num + ': ' + c.title + ' · ' + book.title;
    var a = arcSplit(c.arc);
    app.innerHTML =
      '<header class="bar" id="bar">' +
        '<a class="icon-btn" href="#/" aria-label="Home">' + icon('home') + '</a>' +
        '<button class="icon-btn" data-open="toc" aria-label="Chapters" aria-controls="toc" aria-expanded="false">' + icon('list') + '</button>' +
        '<p class="where"><b>Ch. ' + c.num + '</b> · ' + esc(c.title) + '</p>' +
        '<button class="icon-btn" data-open="search" aria-label="Search" aria-controls="search" aria-expanded="false">' + icon('search') + '</button>' +
        '<button class="icon-btn" id="pin" aria-pressed="' + (settings.pin === 'on') + '" aria-label="Keep the top bar showing" title="Keep the top bar showing">' + icon('pin') + '</button>' +
        (TTS ? '<button class="icon-btn" id="listen" aria-label="Read aloud" aria-pressed="false">' + icon('listen') + '</button>' : '') +
        '<button class="icon-btn" data-open="settings" aria-label="Reading settings" aria-controls="settings" aria-expanded="false">' + icon('type') + '</button>' +
        '<div class="progress" aria-hidden="true"><i id="prog"></i></div>' +
      '</header>' +
      '<main id="main" class="reader">' +
        '<article class="chapter">' +
          '<header class="ch-head">' +
            '<div class="seal">' + c.num + '</div>' +
            '<p class="arc">' + esc(a.en) + '</p>' +
            '<h1>' + esc(c.title) + '</h1>' +
            (c.hanzi ? '<p class="hz">' + esc(c.hanzi) + '</p>' : '') +
            '<p class="info">' + esc(c.meta) + ' · ' + c.minutes + ' min read</p>' +
          '</header>' +
          '<div class="prose" id="story">' + c.html + '</div>' +
          studyBlock('玉简 · Revision sheet', 'Jade Slip Recap', c.recap, 'recap') +
          quizBlock(c) +
          studyBlock('Terms', 'Glossary', c.glossary) +
          studyBlock('Notes', 'Author’s Note', c.note) +
        '</article>' +
        '<nav class="ch-nav" aria-label="Chapter navigation">' +
          (prev ? '<a href="#/read/' + prev.num + '"><span class="dir">Previous</span><span class="nt">' + esc(prev.title) + '</span></a>' : '') +
          (next ? '<a class="next" href="#/read/' + next.num + '"><span class="dir">Next</span><span class="nt">' + esc(next.title) + '</span></a>'
                : '<p class="end">You’re caught up. New chapters appear here when they’re forged.</p>') +
        '</nav>' +
        '<div class="ch-share"><button class="btn btn-ghost btn-sm" data-share="ch">' + icon('share') + 'Share this chapter</button></div>' +
      '</main>';
    last = { ch: c.num, t: Date.now() }; save('lnl:last', last);
    wireQuiz(c, document.getElementById('quiz'));
    initParagraphs(c);
    document.getElementById('pin').onclick = function () {
      settings.pin = settings.pin === 'on' ? 'off' : 'on'; applySettings();
      this.setAttribute('aria-pressed', String(settings.pin === 'on'));
      this.setAttribute('aria-label', settings.pin === 'on' ? 'Let the top bar hide when scrolling' : 'Keep the top bar showing');
      document.getElementById('bar').classList.remove('is-hidden');
    };
    var lb = document.getElementById('listen'); if (lb) lb.onclick = function () { tts.on ? ttsStop() : ttsStart(null); };

    var bar = document.getElementById('bar'), prog = document.getElementById('prog');
    var lastY = 0, ticking = false, saveTimer = null, ready = false;
    function onScroll() {
      if (ticking) return; ticking = true;
      requestAnimationFrame(function () {
        ticking = false;
        var p = docPct(), y = scrollY;
        prog.style.transform = 'scaleX(' + p + ')';
        if (!openPanel && settings.pin !== 'on') {
          if (y > lastY + 6 && y > 120) bar.classList.add('is-hidden');
          else if (y < lastY - 6 || y < 120) bar.classList.remove('is-hidden');
        }
        lastY = y;
        if (!ready) return;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(function () {
          position[c.num] = p; save('lnl:position', position);
          if (p > (progress[c.num] || 0)) { progress[c.num] = p; save('lnl:progress', progress); }
        }, 250);
      });
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    function onKey(e) {
      if (openPanel || popFor || e.altKey || e.ctrlKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.key === 'ArrowLeft' && prev) location.hash = '#/read/' + prev.num;
      if (e.key === 'ArrowRight' && next) location.hash = '#/read/' + next.num;
    }
    document.addEventListener('keydown', onKey);

    var saved = position[c.num] || 0;
    window.scrollTo(0, 0);
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(function () {
      requestAnimationFrame(function () {
        if (jump) {
          var el = document.getElementById(jump);
          if (el) {
            window.scrollTo(0, el.getBoundingClientRect().top + scrollY - (jump === 'quiz' ? 72 : innerHeight / 3));
            if (jump !== 'quiz') { el.classList.add('flash'); setTimeout(function () { el.classList.remove('flash'); }, 2200); }
          }
        }
        else if (saved > 0.01 && saved < 0.98) toPct(saved);
        ready = true; onScroll();
      });
    });
    cleanup = function () {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('keydown', onKey);
      clearTimeout(saveTimer);
      if (ready) { position[c.num] = docPct(); save('lnl:position', position); }
    };
  }

  /* ---------- revision ---------- */
  function renderRevise() {
    document.title = 'Revision · ' + book.title;
    var right = 0, total = 0, done = 0;
    chapters.forEach(function (c) { var s = quizScore(c); if (s) { right += s.right; total += s.total; done += s.done; } });
    app.innerHTML = siteHeader('revise') +
      '<main id="main" class="page">' +
        '<header class="page-head"><p class="study-label">玉简 · Every recap in one place</p><h1>Revision</h1>' +
          '<p class="page-intro">The Jade Slip Recap from each chapter, with your quiz results. Use it the night before a test.</p>' +
          '<div class="rv-stats"><span><b>' + chapters.filter(isRead).length + '/' + chapters.length + '</b>chapters read</span><span><b>' + right + '/' + total + '</b>quiz answers right</span><span><b>' + (total - done) + '</b>questions not tried</span></div>' +
          '<nav class="chips" aria-label="Jump to chapter">' + chapters.map(function (c) { return '<button data-jump="rv-' + c.num + '">Ch. ' + c.num + '</button>'; }).join('') + '</nav>' +
        '</header>' +
        chapters.map(function (c) {
          var s = quizScore(c);
          return '<section class="rv" id="rv-' + c.num + '">' +
            '<header class="rv-head"><span class="seal">' + c.num + '</span><div><h2>' + esc(c.title) + (c.hanzi ? '<span class="cjk">' + esc(c.hanzi) + '</span>' : '') + '</h2><p>' + esc(c.topic) + '</p></div></header>' +
            '<div class="prose rv-body">' + (c.recap || '<p>No recap for this chapter.</p>') + '</div>' +
            '<footer class="rv-foot">' +
              (s ? '<span class="rv-score">' + (s.done ? 'Quiz: ' + s.right + ' of ' + s.total + ' right' : 'Quiz not tried yet') + '</span>' : '') +
              '<a href="#/read/' + c.num + '/quiz">' + (s && s.done ? 'Retake quiz' : 'Take the quiz') + '</a>' +
              '<a href="#/read/' + c.num + '">Read chapter</a>' +
            '</footer>' +
          '</section>';
        }).join('') +
      '</main>';
    app.querySelector('.chips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-jump]'); if (!b) return;
      var el = document.getElementById(b.dataset.jump);
      window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - 16, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    window.scrollTo(0, 0);
  }

  /* ---------- codex ---------- */
  function renderCodex(tab) {
    document.title = 'Codex · ' + book.title;
    var upto = furthest();
    var tabs = codex.groups.map(function (g) { return { id: g.id, name: g.name }; }).concat([{ id: 'terms', name: 'Glossary' }]);
    if (!tabs.some(function (t) { return t.id === tab; })) tab = tabs[0].id;
    function lockCard(ch) { return '<li class="cx is-locked"><p class="cx-name">Not yet revealed</p><p class="cx-text">Unlocks when you start Chapter ' + ch + '.</p></li>'; }
    var body;
    if (tab === 'terms') {
      var list = terms.slice().sort(function (a, b) { return a.ch - b.ch || (a.en || a.hz).localeCompare(b.en || b.hz); });
      body = list.map(function (t) {
        if (t.ch > upto) return lockCard(t.ch);
        return '<li class="cx">' +
          '<p class="cx-name">' + (t.hz ? '<span class="cjk">' + esc(t.hz) + '</span>' : '') + esc(t.en || t.py) + '</p>' +
          (t.py ? '<p class="cx-py">' + esc(t.py) + '</p>' : '') +
          (t.story ? '<p class="cx-text">' + t.story + '</p>' : '') +
          (t.real && !/^\(/.test(t.real.replace(/<[^>]+>/g, '')) ? '<p class="cx-real"><span>Real concept</span>' + t.real + '</p>' : '') +
          '<p class="cx-ch">Chapter ' + t.ch + '</p></li>';
      }).join('');
    } else {
      var g = codex.groups.filter(function (x) { return x.id === tab; })[0];
      body = g.entries.map(function (e) {
        if (e.ch > upto) return lockCard(e.ch);
        return '<li class="cx">' +
          '<p class="cx-name">' + (e.hz ? '<span class="cjk">' + esc(e.hz) + '</span>' : '') + esc(e.name) + '</p>' +
          (e.py ? '<p class="cx-py">' + esc(e.py) + '</p>' : '') +
          '<p class="cx-text">' + esc(e.text) + '</p>' +
          '<p class="cx-ch">First appears in Chapter ' + e.ch + '</p></li>';
      }).join('');
    }
    app.innerHTML = siteHeader('codex') +
      '<main id="main" class="page">' +
        '<header class="page-head"><p class="study-label">Spoiler-free</p><h1>Codex</h1>' +
          '<p class="page-intro">People, places and terms of the story. Entries unlock as you start new chapters.</p>' +
          '<nav class="tabs" aria-label="Codex sections">' + tabs.map(function (t) {
            return '<a href="#/codex/' + t.id + '"' + (t.id === tab ? ' aria-current="page"' : '') + '>' + esc(t.name) + '</a>';
          }).join('') + '</nav>' +
        '</header>' +
        '<ul class="cx-grid">' + body + '</ul>' +
      '</main>';
    var cur = app.querySelector('.tabs [aria-current]'), tb = app.querySelector('.tabs'); if (cur && tb.scrollWidth > tb.clientWidth) tb.scrollLeft = cur.offsetLeft - tb.clientWidth / 2 + cur.offsetWidth / 2;
  }

  /* ---------- paragraphs: highlights, notes, bookmarks ---------- */
  function storyParas(rootEl) {
    return Array.prototype.filter.call(rootEl.querySelectorAll(':scope > p, :scope > blockquote, :scope > ul > li, :scope > ol > li'),
      function (el) { return !el.classList.contains('pnote'); });
  }
  function snipOf(el) { return el.textContent.replace(/\s+/g, ' ').trim().slice(0, 80); }
  var HL = [['amber', 'Amber'], ['jade', 'Jade'], ['rose', 'Rose']];

  function initParagraphs(c) {
    var story = document.getElementById('story'); if (!story) return;
    var ps = storyParas(story);
    ps.forEach(function (el, i) { el.dataset.pi = i; el.id = 'p-' + i; });
    // re-attach saved marks; if a chapter was edited, find the paragraph again by its opening words
    var m = marks[c.num];
    if (m) {
      var fixed = {}, changed = false;
      Object.keys(m).forEach(function (k) {
        var e = m[k], idx = /^\d+$/.test(k) ? +k : -1;
        if (idx < 0 || !ps[idx] || snipOf(ps[idx]) !== e.snip) {
          changed = true; idx = -1;
          for (var j = 0; j < ps.length; j++) if (snipOf(ps[j]) === e.snip) { idx = j; break; }
        }
        fixed[idx >= 0 ? idx : 'x' + k] = e;
      });
      if (changed) { marks[c.num] = fixed; save('lnl:marks', marks); }
    }
    var sp = spans[c.num];
    if (sp) {
      var moved = false;
      sp.forEach(function (x) {
        var el = ps[x.pi], ok = el && snipOf(el) === x.snip;
        if (!ok) { el = null; for (var j = 0; j < ps.length; j++) if (snipOf(ps[j]) === x.snip) { el = ps[j]; break; } }
        if (!el) { if (x.pi !== -1) { x.pi = -1; moved = true; } return; }
        var txt = el.textContent, pi = +el.dataset.pi;
        if (txt.slice(x.s, x.e) !== x.text) {
          var at = txt.indexOf(x.text);
          if (at < 0) { x.pi = -1; moved = true; return; }
          x.s = at; x.e = at + x.text.length; moved = true;
        }
        if (x.pi !== pi) { x.pi = pi; moved = true; }
      });
      if (moved) save('lnl:spans', spans);
    }
    ps.forEach(function (el) { paintPara(c.num, el); });
  }
  function markOf(ch, pi) { return (marks[ch] || {})[pi]; }
  function paintPara(ch, el) {
    var pi = el.dataset.pi, e = markOf(ch, pi);
    HL.forEach(function (h) { el.classList.remove('hl-' + h[0]); });
    if (e && e.hl) el.classList.add('hl-' + e.hl);
    el.classList.toggle('is-bm', !!(e && e.bm));
    el.parentNode.querySelectorAll('.pnote[data-for="' + pi + '"]').forEach(function (x) { x.remove(); });
    var after = el;
    function addNote(html, cls, sid) {
      var n = document.createElement(el.tagName === 'LI' ? 'li' : 'aside');
      n.className = 'pnote ' + cls; n.dataset.for = pi; if (sid) n.dataset.sid = sid;
      n.innerHTML = html; after.after(n); after = n;
    }
    if (e && e.note) addNote('<button class="pnote-text" aria-label="Edit note"><span class="pnote-label">' + icon('note') + 'Your note</span>' + esc(e.note).replace(/\n/g, '<br>') + '</button>', 'pnote-para');
    // word / phrase highlights
    el.querySelectorAll('mark.hs').forEach(function (m) { while (m.firstChild) m.parentNode.insertBefore(m.firstChild, m); m.remove(); });
    el.normalize();
    spansIn(ch, +pi).forEach(function (x) {
      wrapRange(el, x.s, x.e, 'hs hs-' + x.c + (x.note ? ' has-note' : ''), x.id);
      if (x.note) addNote('<button class="pnote-text" aria-label="Edit note"><span class="pnote-label">' + icon('note') + 'Note on \u201c' + esc(clip(x.text, 48)) + '\u201d</span>' + esc(x.note).replace(/\n/g, '<br>') + '</button>', 'pnote-span', x.id);
    });
  }
  function clip(t, n) { t = t.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '\u2026' : t; }
  function spansIn(ch, pi) { return (spans[ch] || []).filter(function (x) { return x.pi === pi; }).sort(function (a, b) { return a.s - b.s; }); }
  function spanById(ch, id) { return (spans[ch] || []).filter(function (x) { return x.id === id; })[0]; }
  function wrapRange(el, s, e, cls, sid) {
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), pos = 0, n, todo = [];
    while ((n = w.nextNode())) {
      var len = n.data.length, a = Math.max(s, pos), b = Math.min(e, pos + len);
      if (a < b) todo.push([n, a - pos, b - pos]);
      pos += len;
    }
    todo.forEach(function (t) {
      var node = t[0];
      if (t[2] < node.data.length) node.splitText(t[2]);
      if (t[1] > 0) node = node.splitText(t[1]);
      var m = document.createElement('mark'); m.className = cls; m.dataset.sid = sid;
      node.parentNode.insertBefore(m, node); m.appendChild(node);
    });
  }
  function saveSpans(ch) {
    if (spans[ch] && !spans[ch].length) delete spans[ch];
    save('lnl:spans', spans);
  }
  function paintPi(ch, pi) { var el = document.getElementById('p-' + pi); if (el) paintPara(ch, el); }
  // add a highlight; anything it overlaps in the same paragraph merges into it
  function addSpan(ch, part, colour) {
    var list = spans[ch] = spans[ch] || [], el = document.getElementById('p-' + part.pi), txt = el.textContent;
    var s = part.s, e = part.e, note = '';
    for (var i = list.length - 1; i >= 0; i--) {
      var x = list[i];
      if (x.pi === part.pi && x.s < e && x.e > s) {
        s = Math.min(s, x.s); e = Math.max(e, x.e);
        if (x.note) note = note ? note + '\n' + x.note : x.note;
        list.splice(i, 1);
      }
    }
    var sp = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), pi: part.pi, snip: snipOf(el), s: s, e: e, text: txt.slice(s, e), c: colour, note: note, t: Date.now() };
    list.push(sp); saveSpans(ch); paintPara(ch, el);
    return sp;
  }
  function mutate(ch, el, fn) {
    var pi = el.dataset.pi;
    marks[ch] = marks[ch] || {};
    var e = marks[ch][pi] || { snip: snipOf(el) };
    fn(e); e.t = Date.now();
    if (!e.hl && !e.note && !e.bm) delete marks[ch][pi]; else marks[ch][pi] = e;
    if (!Object.keys(marks[ch]).length) delete marks[ch];
    save('lnl:marks', marks);
    paintPara(ch, el);
  }

  // the floating toolbar serves three things: a whole paragraph ('para'), a fresh text selection ('sel'), or a saved word highlight ('span')
  var toolsFor = null, toolsMode = '', pending = null, toolsSpan = null, lastPointer = 'mouse', dismissClick = false, pressingTools = false;
  function closeTools() {
    if (!toolsMode) return;
    if (toolsFor) toolsFor.classList.remove('is-active');
    document.querySelectorAll('mark.hs.is-active').forEach(function (m) { m.classList.remove('is-active'); });
    ptools.classList.remove('is-open'); ptools.setAttribute('aria-hidden', 'true');
    toolsFor = null; toolsMode = ''; pending = null; toolsSpan = null;
  }
  function dots(active, canClear) {
    return '<div class="pt-colors" role="group" aria-label="Highlight">' + HL.map(function (h) {
      return '<button class="pt-dot hl-swatch-' + h[0] + '" data-hl="' + h[0] + '" aria-pressed="' + (active === h[0]) + '" aria-label="' + h[1] + ' highlight"></button>';
    }).join('') + (canClear ? '<button class="pt-clear" data-hl="" aria-label="Remove highlight">' + icon('close') + '</button>' : '') + '</div>';
  }
  function showTools(html, rect, below) {
    ptools.innerHTML = html;
    ptools.setAttribute('aria-hidden', 'false');
    ptools.classList.add('is-measuring');
    var w = ptools.offsetWidth, h = ptools.offsetHeight;
    ptools.classList.remove('is-measuring');
    // on touch screens the phone's own Copy menu sits above a selection and its drag handles hang below it
    var gap = below ? 30 : 10;
    var above = !below && rect.top > h + 76;
    if (below && rect.bottom + gap + h > innerHeight - 8 && rect.top > h + 90) above = true;
    ptools.style.top = (above ? rect.top + scrollY - h - 10 : rect.bottom + scrollY + gap) + 'px';
    ptools.style.left = Math.max(10, Math.min(innerWidth - w - 10, rect.left + rect.width / 2 - w / 2)) + 'px';
    ptools.dataset.side = above ? 'above' : 'below';
    requestAnimationFrame(function () { ptools.classList.add('is-open'); });
  }
  function openTools(el) {
    if (toolsMode === 'para' && toolsFor === el) return closeTools();
    closeTools(); closePop();
    var e = markOf(currentChapter, el.dataset.pi) || {};
    toolsFor = el; toolsMode = 'para'; el.classList.add('is-active');
    showTools(dots(e.hl, !!e.hl) +
      '<button data-act="note">' + icon('note') + (e.note ? 'Edit note' : 'Note') + '</button>' +
      '<button data-act="bm" aria-pressed="' + !!e.bm + '">' + icon('bookmark') + (e.bm ? 'Saved' : 'Bookmark') + '</button>' +
      (TTS ? '<button data-act="listen">' + icon('listen') + 'Listen</button>' : '') +
      '<button data-act="share">' + icon('share') + 'Share</button>', el.getBoundingClientRect(), false);
  }

  // ---- text selection -> word / phrase highlight ----
  function offsetIn(el, node, off) { var x = document.createRange(); x.selectNodeContents(el); x.setEnd(node, off); return x.toString().length; }
  function selectionParts() {
    var sel = window.getSelection && getSelection(), story = document.getElementById('story');
    if (!sel || sel.isCollapsed || !sel.rangeCount || !story) return null;
    var r = sel.getRangeAt(0);
    if (!story.contains(r.commonAncestorContainer)) return null;
    var parts = [];
    storyParas(story).forEach(function (el) {
      if (!r.intersectsNode(el)) return;
      var txt = el.textContent;
      var s = el.contains(r.startContainer) ? offsetIn(el, r.startContainer, r.startOffset) : 0;
      var e = el.contains(r.endContainer) ? offsetIn(el, r.endContainer, r.endOffset) : txt.length;
      while (s < e && /\s/.test(txt[s])) s++;
      while (e > s && /\s/.test(txt[e - 1])) e--;
      // snap to whole words, the way reading apps do
      var W = /[\p{L}\p{N}\p{M}'\u2019-]/u;
      if (e > s) {
        while (s > 0 && W.test(txt[s - 1]) && W.test(txt[s])) s--;
        while (e < txt.length && W.test(txt[e]) && W.test(txt[e - 1])) e++;
      }
      if (e > s) parts.push({ pi: +el.dataset.pi, s: s, e: e, text: txt.slice(s, e) });
    });
    return parts.length ? { parts: parts, rect: r.getBoundingClientRect() } : null;
  }
  function openSelTools() {
    var got = selectionParts();
    if (!got) { if (toolsMode === 'sel') closeTools(); return; }
    closeTools(); closePop();
    pending = got.parts; toolsMode = 'sel';
    showTools(dots('', false) +
      '<button data-act="snote">' + icon('note') + 'Note</button>' +
      '<button data-act="copy">' + icon('copy') + 'Copy</button>' +
      '<button data-act="sshare">' + icon('share') + 'Share</button>', got.rect, lastPointer !== 'mouse');
  }
  function openSpanTools(sid) {
    var ch = currentChapter, x = spanById(ch, sid); if (!x) return;
    if (toolsMode === 'span' && toolsSpan === sid) return closeTools();
    closeTools(); closePop();
    var ms = document.querySelectorAll('mark.hs[data-sid="' + sid + '"]'); if (!ms.length) return;
    ms.forEach(function (m) { m.classList.add('is-active'); });
    var a = ms[0].getBoundingClientRect(), z = ms[ms.length - 1].getBoundingClientRect();
    var left = Math.min(a.left, z.left);
    var rect = { top: Math.min(a.top, z.top), bottom: Math.max(a.bottom, z.bottom), left: left, width: Math.max(a.right, z.right) - left };
    toolsMode = 'span'; toolsSpan = sid;
    showTools(dots(x.c, false) +
      '<button data-act="snote">' + icon('note') + (x.note ? 'Edit note' : 'Note') + '</button>' +
      '<button data-act="copy">' + icon('copy') + 'Copy</button>' +
      '<button data-act="sshare">' + icon('share') + 'Share</button>' +
      '<button data-act="sdel">' + icon('trash') + 'Remove</button>', rect, false);
  }
  function quoteShare(text, ch, pi) {
    var c = chapterByNum(ch);
    share('“' + clip(text, 280) + '”\n— ' + book.title + ', Chapter ' + c.num, SITE + '#/read/' + c.num + '/p-' + pi, c.title);
  }
  function clearSelection() { var sel = window.getSelection && getSelection(); if (sel) sel.removeAllRanges(); }

  ptools.addEventListener('pointerdown', function () { pressingTools = true; });
  ptools.addEventListener('mousedown', function (e) { e.preventDefault(); });   // keep the text selected while a button is pressed
  ptools.addEventListener('click', function (e) {
    pressingTools = false;
    var b = e.target.closest('button'); if (!b || !toolsMode) return;
    var ch = currentChapter, mode = toolsMode, act = b.dataset.act, hl = b.dataset.hl;

    if (mode === 'para') {
      var el = toolsFor;
      if (hl !== undefined) { mutate(ch, el, function (m) { m.hl = m.hl === hl ? '' : hl; }); closeTools(); return; }
      closeTools();
      if (act === 'bm') mutate(ch, el, function (m) { m.bm = !m.bm; });
      else if (act === 'note') editNote(el);
      else if (act === 'listen') ttsStart(el);
      else if (act === 'share') quoteShare(el.textContent, ch, el.dataset.pi);
      return;
    }

    if (mode === 'sel') {
      var parts = pending, text = parts.map(function (p) { return p.text; }).join('\n');
      closeTools();
      if (hl) { parts.forEach(function (p) { addSpan(ch, p, hl); }); clearSelection(); }
      else if (act === 'snote') {
        var first = null;
        parts.forEach(function (p) { var sp = addSpan(ch, p, 'amber'); if (!first) first = sp; });
        clearSelection(); editSpanNote(first.id);
      }
      else if (act === 'copy') { copyText(text).then(function () { toast('Copied'); }, function () {}); clearSelection(); }
      else if (act === 'sshare') { quoteShare(text, ch, parts[0].pi); clearSelection(); }
      return;
    }

    if (mode === 'span') {
      var x = spanById(ch, toolsSpan);
      closeTools(); if (!x) return;
      if (hl) { x.c = hl; x.t = Date.now(); saveSpans(ch); paintPi(ch, x.pi); }
      else if (act === 'snote') editSpanNote(x.id);
      else if (act === 'copy') copyText(x.text).then(function () { toast('Copied'); }, function () {});
      else if (act === 'sshare') quoteShare(x.text, ch, x.pi);
      else if (act === 'sdel') { spans[ch].splice(spans[ch].indexOf(x), 1); saveSpans(ch); paintPi(ch, x.pi); toast('Highlight removed'); }
    }
  });
  function editNote(el) {
    var ch = currentChapter, pi = el.dataset.pi, e = markOf(ch, pi) || {};
    var old = el.parentNode.querySelector('.pnote-para[data-for="' + pi + '"]'); if (old) old.remove();
    var n = document.createElement(el.tagName === 'LI' ? 'li' : 'aside');
    n.className = 'pnote pnote-para is-editing'; n.dataset.for = pi;
    n.innerHTML = '<label class="pnote-label" for="pn-' + pi + '">' + icon('note') + 'Your note</label>' +
      '<textarea id="pn-' + pi + '" rows="3" placeholder="What does this paragraph teach? What do you want to remember?"></textarea>' +
      '<div class="pnote-actions"><button class="pn-save">Save</button><button class="pn-cancel">Cancel</button>' +
      (e.note ? '<button class="pn-del">' + icon('trash') + 'Delete</button>' : '') + '</div>';
    el.after(n);
    var ta = n.querySelector('textarea'); ta.value = e.note || ''; ta.focus();
    function done(val) { if (val !== undefined) mutate(ch, el, function (m) { m.note = val.trim(); }); else paintPara(ch, el); }
    n.querySelector('.pn-save').onclick = function () { done(ta.value); };
    n.querySelector('.pn-cancel').onclick = function () { done(); };
    var del = n.querySelector('.pn-del'); if (del) del.onclick = function () { done(''); };
    ta.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.stopPropagation(); done(); }
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) done(ta.value);
    });
  }
  function editSpanNote(sid) {
    var ch = currentChapter, x = spanById(ch, sid); if (!x) return;
    var el = document.getElementById('p-' + x.pi); if (!el) return;
    var old = el.parentNode.querySelector('.pnote-span[data-sid="' + sid + '"]');
    var n = document.createElement(el.tagName === 'LI' ? 'li' : 'aside');
    n.className = 'pnote pnote-span is-editing'; n.dataset.for = x.pi; n.dataset.sid = sid;
    n.innerHTML = '<label class="pnote-label" for="sn-' + sid + '">' + icon('note') + 'Note on “' + esc(clip(x.text, 48)) + '”</label>' +
      '<textarea id="sn-' + sid + '" rows="3" placeholder="Why does this line matter?"></textarea>' +
      '<div class="pnote-actions"><button class="pn-save">Save</button><button class="pn-cancel">Cancel</button>' +
      (x.note ? '<button class="pn-del">' + icon('trash') + 'Delete</button>' : '') + '</div>';
    if (old) old.replaceWith(n);
    else {
      var last = el, sib = el.nextElementSibling;
      while (sib && sib.classList.contains('pnote') && sib.dataset.for === String(x.pi)) { last = sib; sib = sib.nextElementSibling; }
      last.after(n);
    }
    var ta = n.querySelector('textarea'); ta.value = x.note || ''; ta.focus();
    function done(val) { if (val !== undefined) { x.note = val.trim(); x.t = Date.now(); saveSpans(ch); } paintPara(ch, el); }
    n.querySelector('.pn-save').onclick = function () { done(ta.value); };
    n.querySelector('.pn-cancel').onclick = function () { done(); };
    var del = n.querySelector('.pn-del'); if (del) del.onclick = function () { done(''); };
    ta.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.stopPropagation(); done(); }
      if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) done(ta.value);
    });
  }

  document.addEventListener('pointerdown', function (e) {
    lastPointer = e.pointerType || 'mouse';
    // a tap outside an open toolbar only closes it
    dismissClick = !!toolsMode && !e.target.closest('#ptools');
  }, true);
  document.addEventListener('mouseup', function (e) {
    if (e.target.closest('#ptools, .pnote') || lastPointer !== 'mouse') return;
    setTimeout(function () { if (selectionParts()) openSelTools(); }, 10);
  });
  // phones: the selection is made with long-press and drag handles, so watch the selection itself
  var selTimer = null;
  document.addEventListener('selectionchange', function () {
    clearTimeout(selTimer);
    selTimer = setTimeout(function () {
      if (pressingTools) return;
      var got = selectionParts();
      if (got && lastPointer !== 'mouse') openSelTools();
      else if (!got && toolsMode === 'sel') closeTools();
    }, lastPointer === 'mouse' ? 150 : 450);
  });
  document.addEventListener('click', function (e) {
    if (e.target.closest('#ptools')) return;
    var noteBtn = e.target.closest('.pnote-text');
    if (noteBtn) {
      var box = noteBtn.parentNode;
      if (box.dataset.sid) editSpanNote(box.dataset.sid);
      else { var host = document.getElementById('p-' + box.dataset.for); if (host) editNote(host); }
      return;
    }
    if (selectionParts()) return;                       // a selection is open; its toolbar handles it
    if (dismissClick) { dismissClick = false; closeTools(); return; }
    var hs = e.target.closest('#story mark.hs');
    if (hs && !e.target.closest('button.term')) { openSpanTools(hs.dataset.sid); return; }
    var para = e.target.closest('#story [data-pi]');
    if (para && !e.target.closest('button, a, textarea')) { openTools(para); return; }
    if (toolsMode) closeTools();
  });
  window.addEventListener('resize', function () { if (toolsMode !== 'sel') closeTools(); });


  /* ---------- search ---------- */
  var index = null, searchTimer = null;
  function buildIndex() {
    index = [];
    var tpl = document.createElement('div');
    chapters.forEach(function (c) {
      tpl.innerHTML = c.html;
      storyParas(tpl).forEach(function (el, i) { index.push({ ch: c.num, i: i, text: el.textContent.replace(/【[^】]*Dao Insight】\s*/, 'Dao Insight: ').replace(/\s+/g, ' ').trim() }); });
    });
  }
  function snippet(text, pos, len) {
    var a = Math.max(0, pos - 70), b = Math.min(text.length, pos + len + 90);
    if (a > 0) { var sp = text.indexOf(' ', a); if (sp > 0 && sp < pos) a = sp + 1; }
    return (a > 0 ? '…' : '') + esc(text.slice(a, pos)) + '<mark>' + esc(text.slice(pos, pos + len)) + '</mark>' + esc(text.slice(pos + len, b)) + (b < text.length ? '…' : '');
  }
  function runSearch() {
    var q = document.getElementById('search-in').value.trim(), res = document.getElementById('search-res');
    if (q.length < 2) { res.innerHTML = '<p class="search-hint">Type at least two letters. Searches every paragraph of the story' + (index ? '' : '') + '. Press <kbd>/</kbd> to open search from anywhere.</p>'; return; }
    if (!index) buildIndex();
    var all = document.getElementById('search-all').checked, upto = Math.max(furthest(), 1), lq = q.toLowerCase();
    var hits = index.filter(function (p) { return (all || p.ch <= upto) && p.text.toLowerCase().indexOf(lq) >= 0; });
    var tHits = terms.filter(function (t) { return t.ch <= upto && [t.hz, t.py, t.en].join(' ').toLowerCase().indexOf(lq) >= 0; });
    if (!hits.length && !tHits.length) { res.innerHTML = '<p class="search-hint">No matches for “' + esc(q) + '”' + (all ? '' : ' in the chapters you’ve started') + '.</p>'; return; }
    var html = '<p class="search-count">' + hits.length + ' match' + (hits.length === 1 ? '' : 'es') + '</p>', lastCh = null;
    if (tHits.length) html += '<p class="sr-ch">Glossary</p>' + tHits.slice(0, 6).map(function (t) {
      return '<a class="sr" href="#/codex/terms"><span class="sr-term">' + (t.hz ? '<span class="cjk">' + esc(t.hz) + '</span> ' : '') + esc(t.en || t.py) + '</span></a>';
    }).join('');
    hits.slice(0, 80).forEach(function (h) {
      if (h.ch !== lastCh) { lastCh = h.ch; var c = chapterByNum(h.ch); html += '<p class="sr-ch">Chapter ' + c.num + ' · ' + esc(c.title) + (h.ch > upto ? ' <span class="sr-ahead">not started</span>' : '') + '</p>'; }
      html += '<a class="sr" href="#/read/' + h.ch + '/p-' + h.i + '">' + snippet(h.text, h.text.toLowerCase().indexOf(lq), q.length) + '</a>';
    });
    if (hits.length > 80) html += '<p class="search-hint">Showing the first 80. Add another word to narrow it down.</p>';
    res.innerHTML = html;
  }
  document.getElementById('search-in').addEventListener('input', function () { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 120); });
  document.getElementById('search-all').addEventListener('change', runSearch);
  searchEl.addEventListener('click', function (e) { if (e.target.closest('a.sr')) closeP(); });

  /* ---------- read aloud ---------- */
  var tts = { on: false, playing: false, list: [], i: 0, utt: null, rate: load('lnl:rate', 1), voice: load('lnl:voice', '') };
  var RATES = [0.8, 1, 1.2, 1.4, 1.7];
  function ttsText(el) {
    return el.textContent
      .replace(/【[^】]*Dao Insight】/g, ' Dao Insight. ')
      .replace(/[　-〿【】一-鿿＀-￯]+/g, ' ')
      .replace(/\(\s*\)/g, '').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
      .replace(/\s+/g, ' ').trim();
  }
  function voices() {
    return speechSynthesis.getVoices().filter(function (v) { return /^en/i.test(v.lang); });
  }
  function fillVoices() {
    var sel = document.getElementById('pl-voice'), vs = voices();
    sel.innerHTML = '<option value="">Voice</option>' + vs.map(function (v) {
      return '<option value="' + esc(v.name) + '"' + (v.name === tts.voice ? ' selected' : '') + '>' + esc(v.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+-\s+English.*$/, '')) + '</option>';
    }).join('');
  }
  function paintPlayer() {
    var b = document.getElementById('pl-play');
    b.innerHTML = icon(tts.playing ? 'pause' : 'play'); b.setAttribute('aria-label', tts.playing ? 'Pause' : 'Play');
    document.getElementById('pl-speed').textContent = tts.rate + '×';
    var lb = document.getElementById('listen'); if (lb) lb.setAttribute('aria-pressed', String(tts.on));
  }
  function ttsStart(fromEl) {
    if (!TTS) return;
    var story = document.getElementById('story'); if (!story) return;
    tts.list = storyParas(story).filter(function (el) { return el.offsetParent !== null; });
    if (fromEl) tts.i = Math.max(0, tts.list.indexOf(fromEl));
    else { tts.i = 0; for (var k = 0; k < tts.list.length; k++) if (tts.list[k].getBoundingClientRect().bottom > 90) { tts.i = k; break; } }
    tts.on = true;
    player.classList.add('is-open'); player.setAttribute('aria-hidden', 'false');
    fillVoices();
    speakCurrent();
  }
  function speakCurrent() {
    speechSynthesis.cancel();
    document.querySelectorAll('.is-speaking').forEach(function (x) { x.classList.remove('is-speaking'); });
    var el = tts.list[tts.i];
    if (!el) { ttsStop(); return; }
    var text = ttsText(el);
    if (!text) { tts.i++; return speakCurrent(); }
    el.classList.add('is-speaking');
    var r = el.getBoundingClientRect();
    if (r.top < 70 || r.bottom > innerHeight - 100) window.scrollTo({ top: r.top + scrollY - innerHeight / 3, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    var u = new SpeechSynthesisUtterance(text);
    u.rate = tts.rate;
    var v = voices().filter(function (x) { return x.name === tts.voice; })[0]; if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-GB';
    u.onend = function () { if (tts.utt !== u || !tts.playing) return; tts.i++; speakCurrent(); };
    tts.utt = u; tts.playing = true;
    speechSynthesis.speak(u);
    paintPlayer();
  }
  function ttsPause() { tts.playing = false; tts.utt = null; speechSynthesis.cancel(); paintPlayer(); }
  function ttsStop() {
    if (!tts.on) return;
    tts.on = false; tts.playing = false; tts.utt = null;
    if (TTS) speechSynthesis.cancel();
    document.querySelectorAll('.is-speaking').forEach(function (x) { x.classList.remove('is-speaking'); });
    player.classList.remove('is-open'); player.setAttribute('aria-hidden', 'true');
    paintPlayer();
  }
  function step(d) {
    tts.i = Math.max(0, Math.min(tts.list.length - 1, tts.i + d));
    if (tts.playing) speakCurrent();
    else { document.querySelectorAll('.is-speaking').forEach(function (x) { x.classList.remove('is-speaking'); }); tts.list[tts.i].classList.add('is-speaking'); }
  }
  if (TTS) {
    document.getElementById('pl-play').onclick = function () { tts.playing ? ttsPause() : speakCurrent(); };
    document.getElementById('pl-back').onclick = function () { step(-1); };
    document.getElementById('pl-fwd').onclick = function () { step(1); };
    document.getElementById('pl-x').onclick = ttsStop;
    document.getElementById('pl-speed').onclick = function () {
      tts.rate = RATES[(RATES.indexOf(tts.rate) + 1) % RATES.length]; save('lnl:rate', tts.rate);
      if (tts.playing) speakCurrent(); else paintPlayer();
    };
    document.getElementById('pl-voice').onchange = function () { tts.voice = this.value; save('lnl:voice', tts.voice); if (tts.playing) speakCurrent(); };
    speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', function () { if (tts.on) fillVoices(); });
  }

  /* ---------- notes page ---------- */
  function renderNotes() {
    document.title = 'Notes · ' + book.title;
    var bms = [], items = [];
    chapters.forEach(function (c) {
      var m = marks[c.num] || {}, mine = [];
      Object.keys(m).forEach(function (k) {
        var e = m[k], it = { c: c, k: k, e: e, linked: /^\d+$/.test(k), at: [parseInt(k.replace('x', ''), 10) || 0, -1] };
        if (e.bm) bms.push(it);
        if (e.hl || e.note) mine.push(it);
      });
      (spans[c.num] || []).forEach(function (x) {
        mine.push({ c: c, k: x.pi, sp: x, e: { note: x.note }, linked: x.pi >= 0, at: [x.pi < 0 ? 1e6 : x.pi, x.s] });
      });
      mine.sort(function (a, b) { return a.at[0] - b.at[0] || a.at[1] - b.at[1]; });
      bms.sort(function (a, b) { return a.c.num - b.c.num || a.at[0] - b.at[0]; });
      items = items.concat(mine);
    });
    function quote(it) {
      if (it.sp) return '<blockquote class="nt-quote nt-words nt-' + it.sp.c + '"><span class="nt-kind">Words</span>' + esc(clip(it.sp.text, 320)) + '</blockquote>';
      return '<blockquote class="nt-quote' + (it.e.hl ? ' nt-' + it.e.hl : '') + '">' + esc(it.e.snip) + (it.e.snip.length >= 80 ? '…' : '') + '</blockquote>';
    }
    function actions(it, kind) {
      return '<div class="nt-actions">' + (it.linked ? '<a href="#/read/' + it.c.num + '/p-' + it.k + '">Open in chapter</a>' : '<span class="nt-lost">This paragraph changed, so it can’t be linked</span>') +
        '<button data-del="' + (it.sp ? 'span|' + it.c.num + '|' + it.sp.id : it.c.num + '|' + it.k + '|' + kind) + '">' + icon('trash') + 'Remove</button></div>';
    }
    var lastCh = null;
    app.innerHTML = siteHeader('notes') +
      '<main id="main" class="page">' +
        '<header class="page-head"><p class="study-label">Saved on this device</p><h1>Notes</h1>' +
          '<p class="page-intro">Tap any paragraph while reading to highlight it, write a note on it, or bookmark it. Select a few words to highlight just those. Everything you save collects here.</p></header>' +
        '<section class="nt-sec"><h2>Bookmarks</h2>' + (bms.length ? '<ul class="nt-list">' + bms.map(function (it) {
          return '<li class="nt-item"><p class="nt-ch">Chapter ' + it.c.num + ' · ' + esc(it.c.title) + '</p>' + quote(it) + actions(it, 'bm') + '</li>';
        }).join('') + '</ul>' : '<p class="nt-empty">No bookmarks yet.</p>') + '</section>' +
        '<section class="nt-sec"><h2>Highlights and notes</h2>' + (items.length ? items.map(function (it) {
          var head = it.c.num !== lastCh ? '<p class="nt-group">Chapter ' + it.c.num + ' · ' + esc(it.c.title) + '</p>' : '';
          lastCh = it.c.num;
          return head + '<div class="nt-item">' + quote(it) + (it.e.note ? '<p class="nt-note">' + esc(it.e.note).replace(/\n/g, '<br>') + '</p>' : '') + actions(it, 'hl') + '</div>';
        }).join('') : '<p class="nt-empty">No highlights or notes yet.</p>') + '</section>' +
        '<section class="nt-sec nt-backup"><h2>Backup</h2>' +
          '<p>Your progress, quiz scores, notes and settings live in this browser only. Export a backup to keep them safe or to move them to another device, then import it there.</p>' +
          '<div class="nt-btns"><button class="btn btn-ghost" id="exp">' + icon('download') + 'Export backup</button>' +
          '<label class="btn btn-ghost" for="imp">' + icon('upload') + 'Import backup</label><input type="file" id="imp" accept="application/json,.json" hidden></div>' +
          '<p class="nt-msg" id="nt-msg" aria-live="polite"></p>' +
        '</section>' +
      '</main>';
    window.scrollTo(0, 0);
    app.querySelector('.page').addEventListener('click', function (e) {
      var b = e.target.closest('[data-del]'); if (!b) return;
      var parts = b.dataset.del.split('|');
      if (parts[0] === 'span') {
        var list = spans[parts[1]] || [], x = list.filter(function (y) { return y.id === parts[2]; })[0];
        if (x) { list.splice(list.indexOf(x), 1); saveSpans(parts[1]); }
        var yy = scrollY; renderNotes(); window.scrollTo(0, yy); return;
      }
      var m = marks[parts[0]] && marks[parts[0]][parts[1]];
      if (!m) return;
      if (parts[2] === 'bm') m.bm = false; else { m.hl = ''; m.note = ''; }
      if (!m.bm && !m.hl && !m.note) delete marks[parts[0]][parts[1]];
      save('lnl:marks', marks);
      var y = scrollY; renderNotes(); window.scrollTo(0, y);
    });
    document.getElementById('exp').onclick = function () {
      var data = {};
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf('lnl:') === 0) data[k] = localStorage.getItem(k); }
      var blob = new Blob([JSON.stringify({ app: 'long-night-ledger', v: 1, saved: new Date().toISOString(), data: data }, null, 2)], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = 'long-night-ledger-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
      document.getElementById('nt-msg').textContent = 'Backup downloaded.';
    };
    document.getElementById('imp').onchange = function () {
      var f = this.files[0], msg = document.getElementById('nt-msg'); if (!f) return;
      f.text().then(function (txt) {
        var j = JSON.parse(txt);
        if (!j || j.app !== 'long-night-ledger' || !j.data) throw new Error('bad');
        Object.keys(j.data).forEach(function (k) { if (k.indexOf('lnl:') === 0) localStorage.setItem(k, j.data[k]); });
        msg.textContent = 'Backup imported. Reloading…';
        setTimeout(function () { location.reload(); }, 700);
      }).catch(function () { msg.textContent = 'That file isn’t a Long Night Ledger backup.'; });
    };
  }

  /* ---------- share, add to home screen, toast ---------- */
  var SITE = location.protocol.indexOf('http') === 0 ? location.origin + location.pathname : 'https://long-night-ledger.pages.dev/';
  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg; toastEl.classList.add('is-open');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toastEl.classList.remove('is-open'); }, 2400);
  }
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
    return new Promise(function (ok, no) {
      var ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { if (document.execCommand('copy')) ok(); else no(); } catch (e) { no(e); }
      ta.remove();
    });
  }
  function share(text, url, title) {
    if (navigator.share) {
      navigator.share({ title: title || book.title, text: text, url: url }).catch(function () {});
    } else {
      copyText(url).then(function () { toast('Link copied'); }, function () { toast(url); });
    }
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-share]'); if (!b) return;
    if (b.dataset.share === 'ch' && currentChapter) {
      var c = chapterByNum(currentChapter);
      share('Chapter ' + c.num + ': ' + c.title + ' — ' + book.title, SITE + '#/read/' + c.num, c.title);
    } else {
      share(book.title + ': ' + book.synopsis[book.synopsis.length - 1], SITE, book.title);
    }
  });

  var installPrompt = null;
  function isStandalone() { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  function isIOS() { return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installPrompt = e; });
  window.addEventListener('appinstalled', function () {
    installPrompt = null; closeP(); toast('Added. Open it from your home screen.');
    document.querySelectorAll('[data-install]').forEach(function (x) { x.hidden = true; });
  });
  function installSteps() {
    var shareGlyph = '<span class="glyph">' + icon('share') + '</span>', addGlyph = '<span class="glyph">' + icon('addhome') + '</span>';
    if (isIOS()) {
      var notSafari = /CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
      return '<ol class="steps">' +
        '<li>Tap the <b>Share</b> button ' + shareGlyph + (notSafari ? ' in the address bar.' : ' in Safari’s toolbar (bottom of the screen on iPhone, top on iPad).') + '</li>' +
        '<li>Scroll down and tap <b>Add to Home Screen</b> ' + addGlyph + '.</li>' +
        '<li>Tap <b>Add</b>. The red <span class="cjk">长</span> icon appears on your home screen.</li></ol>' +
        '<p class="steps-note">Opened from the home screen, it runs full screen like an app, remembers your place, and works without internet for chapters you’ve opened.</p>';
    }
    return '<ol class="steps">' +
      '<li>Open your browser’s menu <span class="glyph">' + icon('dots') + '</span> (top right in Chrome).</li>' +
      '<li>Tap <b>Add to Home screen</b> or <b>Install app</b>.</li>' +
      '<li>Confirm. The red <span class="cjk">长</span> icon appears with your apps.</li></ol>' +
      '<p class="steps-note">Opened from the home screen, it runs full screen like an app and works without internet for chapters you’ve opened.</p>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-install]'); if (!b) return;
    if (isStandalone()) { toast('Already on your home screen'); return; }
    if (installPrompt) {
      var pr = installPrompt; installPrompt = null; closeP();
      pr.prompt();
      return;
    }
    document.getElementById('install-body').innerHTML = installSteps();
    openP(installEl, b);
  });
  if (isStandalone()) root.classList.add('is-app');
  // fetch every font style once while online, so the offline copy has italics and bold too
  if (navigator.onLine && document.fonts && document.fonts.load) {
    setTimeout(function () {
      ['400 1em Literata', 'italic 400 1em Literata', '600 1em Literata', 'italic 600 1em Literata', '400 1em "Noto Serif SC"', '600 1em "Noto Serif SC"']
        .forEach(function (f) { document.fonts.load(f, 'Aa\u01ce\u0101\u00e0\u0113\u957f').catch(function () {}); });
    }, 1500);
  }

  // bottom sheets on phones: drag the top edge down to close
  [sheet, installEl].forEach(function (panel) {
    var startY = 0, dy = 0, dragging = false;
    panel.addEventListener('touchstart', function (e) {
      if (innerWidth > 720 || !e.target.closest('.grab, header')) return;
      dragging = true; startY = e.touches[0].clientY; dy = 0; panel.style.transition = 'none';
    }, { passive: true });
    panel.addEventListener('touchmove', function (e) {
      if (!dragging) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      panel.style.transform = 'translateY(' + dy + 'px)';
    }, { passive: true });
    panel.addEventListener('touchend', function () {
      if (!dragging) return;
      dragging = false; panel.style.transition = ''; panel.style.transform = '';
      if (dy > 80) closeP();
    });
  });

  /* ---------- opening scene: a river of time across the night sky, a drop of red ink, an arrival ----------
     A small 3D scene. The two paintings (intro/sky, intro/field) are drawn by WebGL as surfaces shaped by their
     depth maps, so a moving camera sees real parallax. The figure, particles and effects live in the same 3D
     space and are drawn on a second canvas through the same camera. */
  var introOn = false;
  var glOK = null;
  function hasGL() {
    if (glOK === null) {
      try { var c = document.createElement('canvas'), g = c.getContext('webgl') || c.getContext('experimental-webgl'); glOK = !!g; var x = g && g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } catch (e) { glOK = false; }
    }
    return glOK;
  }
  function introWanted() {
    var h = location.hash.replace(/^#\/?/, '');
    var seen = false; try { seen = sessionStorage.getItem('lnl:intro') === '1'; } catch (e) {}
    return !h && !seen && settings.intro !== 'off' && !matchMedia('(prefers-reduced-motion: reduce)').matches && hasGL();
  }
  function playIntro() {
    if (introOn || !hasGL()) return;
    introOn = true;
    try { sessionStorage.setItem('lnl:intro', '1'); } catch (e) {}
    var ov = document.createElement('div');
    ov.className = 'intro';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-label', 'Opening scene');
    ov.innerHTML = '<canvas aria-hidden="true"></canvas><canvas aria-hidden="true"></canvas>' +
      '<div class="intro-bar is-top" aria-hidden="true"></div><div class="intro-bar is-bottom" aria-hidden="true"></div>' +
      '<div class="intro-title"><p class="intro-hz">' + esc(book.hanzi) + '</p><h1>' + esc(book.title) + '</h1>' +
      '<p class="intro-line">The river of time does not flow backward. He did.</p></div>' +
      '<button class="intro-skip" type="button">Skip</button>';
    document.body.appendChild(ov);
    root.classList.add('intro-on');
    root.classList.remove('intro-pending');
    requestAnimationFrame(function () { ov.classList.add('bars'); });

    var cvs = ov.querySelectorAll('canvas'), glc = cvs[0], cv = cvs[1], cx = cv.getContext('2d');
    var gl = glc.getContext('webgl', { alpha: false, antialias: true, premultipliedAlpha: false }) || glc.getContext('experimental-webgl');

    // the paintings and their depth maps
    var IMG = {}, waiting = 5;
    ['sky', 'field', 'figure', 'sky-depth', 'field-depth'].forEach(function (n) {
      var im = new Image();
      im.decoding = 'async';
      im.onload = im.onerror = function () { im.ok = im.naturalWidth > 0; waiting--; };
      im.src = 'intro/' + n + (/depth/.test(n) ? '.png' : '.webp');
      IMG[n] = im;
    });

    var W = 0, H = 0, HY = 0, DPR = 1, phone = false, F = 1, BT = 0.6;
    var SX = 0, SY = 0, SW = 0, SH = 0, FX = 0, FY = 0, FW = 0, FH = 0, fh = 0;
    var Bs = [0, 0], Bw = [0, 0, 0], Lw = [0, 0, 0], dB = 1, dL = 1, fhW = 1;
    var PX = [], PY = [], PD = [], CUM = [], LEN = 1;
    var parts = [], glyphs = [], stars = [], tendrils = [], petals = [], motes = [], mists = [], sparks = [], ghosts = [];
    var GL = (book.hanzi + terms.map(function (t) { return t.hz || ''; }).join('')).replace(/[^一-鿿]/g, '');
    GL = GL.split('').filter(function (c, i, a) { return a.indexOf(c) === i; });
    var RIVER = [[-0.06, 0.24], [0, 0.245], [0.197, 0.30], [0.233, 0.40], [0.176, 0.52], [0.259, 0.63], [0.466, 0.65], [0.673, 0.60], [0.854, 0.48], [0.942, 0.30], [0.983, 0.06], [1.0, -0.06]];

    // timeline (ms), counted from when the paintings are ready
    var POUR = 2100, DROP0 = 2000, BLOOM0 = 2450, APPEAR0 = 3250, APPEAR1 = 3700, LAND = 4950, EXIT = 7950;

    function rnd(a, b) { return a + Math.random() * (b - a); }
    function gauss() { return (Math.random() + Math.random() + Math.random() - 1.5) / 1.5; }
    function clamp(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
    function span(t, a, b) { return clamp((t - a) / (b - a)); }
    function eOut(x) { x = clamp(x); return 1 - Math.pow(1 - x, 3); }
    function eIn(x) { x = clamp(x); return x * x * x; }
    function eInOut(x) { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }
    function lerp(a, b, k) { return a + (b - a) * k; }
    function vmix(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }

    // depth maps -> arrays of 0 (far) .. 1 (near)
    function depthOf(im) {
      if (!im.ok) return null;
      var c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      var x = c.getContext('2d'); x.drawImage(im, 0, 0);
      var d; try { d = x.getImageData(0, 0, c.width, c.height).data; } catch (e) { return null; }
      var a = new Float32Array(c.width * c.height);
      for (var i = 0; i < a.length; i++) a[i] = d[i * 4] / 255;
      return { w: c.width, h: c.height, a: a };
    }
    function sample(m, u, v) {
      if (!m) return 0;
      var x = clamp(u) * (m.w - 1), y = clamp(v) * (m.h - 1), x0 = x | 0, y0 = y | 0, x1 = Math.min(m.w - 1, x0 + 1), y1 = Math.min(m.h - 1, y0 + 1), fx = x - x0, fy = y - y0;
      var a = m.a;
      return (a[y0 * m.w + x0] * (1 - fx) + a[y0 * m.w + x1] * fx) * (1 - fy) + (a[y1 * m.w + x0] * (1 - fx) + a[y1 * m.w + x1] * fx) * fy;
    }
    var DS = null, DF = null;
    // how far away each painting sits, in units of the focal length
    function skyDepth(u, v) { return F * (4.0 - 0.75 * sample(DS, u, v)); }
    function fieldDepth(u, v) { var d = sample(DF, u, v); return F * (3.3 - 2.1 * d); }
    // a point of the reference picture, pushed out to depth d along its line of sight
    function lift(sx, sy, d) { return [(sx - W / 2) * d / F, (sy - H / 2) * d / F, d]; }

    // the camera
    var C = [0, 0, 0], R = [1, 0, 0], D = [0, 1, 0], Fw = [0, 0, 1];
    function look(pos, tgt) {
      C = pos;
      var f = [tgt[0] - pos[0], tgt[1] - pos[1], tgt[2] - pos[2]], l = Math.hypot(f[0], f[1], f[2]) || 1;
      f = [f[0] / l, f[1] / l, f[2] / l];
      var r = [f[2], 0, -f[0]]; l = Math.hypot(r[0], r[2]) || 1; r = [r[0] / l, 0, r[2] / l];
      D = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
      R = r; Fw = f;
    }
    var PR = [0, 0, 0];
    function proj(p) {
      var x = p[0] - C[0], y = p[1] - C[1], z = p[2] - C[2];
      var zc = x * Fw[0] + y * Fw[1] + z * Fw[2];
      if (zc < F * 0.05) { PR[2] = 0; return PR; }
      PR[0] = W / 2 + F * (x * R[0] + y * R[1] + z * R[2]) / zc;
      PR[1] = H / 2 + F * (x * D[0] + y * D[1] + z * D[2]) / zc;
      PR[2] = F / zc;
      return PR;
    }

    // WebGL: two depth-shaped surfaces
    var prog = null, meshes = {};
    function shader(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
    function setupGL() {
      prog = gl.createProgram();
      gl.attachShader(prog, shader(gl.VERTEX_SHADER,
        'attribute vec3 p;attribute vec2 u;uniform vec3 C,R,D,F;uniform vec2 S;varying vec2 v;' +
        'void main(){vec3 r=p-C;float z=dot(r,F);gl_Position=vec4(dot(r,R)*S.x,-dot(r,D)*S.y,0.0,z);v=u;}'));
      gl.attachShader(prog, shader(gl.FRAGMENT_SHADER,
        'precision mediump float;uniform sampler2D T;uniform float A;uniform vec3 K;varying vec2 v;' +
        'void main(){vec4 c=texture2D(T,clamp(v,0.0,1.0));vec2 e=clamp((v+0.06)/0.06,0.0,1.0)*clamp((1.06-v)/0.06,0.0,1.0);gl_FragColor=vec4(c.rgb*K,c.a*A*e.x*e.y);}'));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('intro shader');
      gl.useProgram(prog);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.DEPTH_TEST);
      ['sky', 'field'].forEach(function (n) {
        var t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, IMG[n]);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        meshes[n] = { tex: t, pos: gl.createBuffer(), uv: gl.createBuffer(), idx: gl.createBuffer(), n: 0 };
      });
    }
    function buildMesh(m, x0, y0, w, h, depthFn, nx, ny, pad) {
      pad = pad || 0;
      var pos = new Float32Array((nx + 1) * (ny + 1) * 3), uv = new Float32Array((nx + 1) * (ny + 1) * 2), idx = new Uint16Array(nx * ny * 6), i, j, k = 0;
      for (j = 0; j <= ny; j++) for (i = 0; i <= nx; i++) {
        var u = i / nx * (1 + 2 * pad) - pad, v = j / ny * (1 + 2 * pad) - pad, p = lift(x0 + u * w, y0 + v * h, depthFn(u, v));
        pos[k * 3] = p[0]; pos[k * 3 + 1] = p[1]; pos[k * 3 + 2] = p[2]; uv[k * 2] = u; uv[k * 2 + 1] = v; k++;
      }
      k = 0;
      for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
        var a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
        idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, m.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.uv); gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      m.n = idx.length;
    }
    function drawMesh(m, alpha, k) {
      if (!m || !m.n || alpha <= 0) return;
      var L = function (n) { return gl.getUniformLocation(prog, n); };
      gl.uniform3fv(L('C'), C); gl.uniform3fv(L('R'), R); gl.uniform3fv(L('D'), D); gl.uniform3fv(L('F'), Fw);
      gl.uniform2f(L('S'), F / (W / 2), F / (H / 2));
      gl.uniform1f(L('A'), alpha); gl.uniform3fv(L('K'), k);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.tex); gl.uniform1i(L('T'), 0);
      var ap = gl.getAttribLocation(prog, 'p'), au = gl.getAttribLocation(prog, 'u');
      gl.bindBuffer(gl.ARRAY_BUFFER, m.pos); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.uv); gl.enableVertexAttribArray(au); gl.vertexAttribPointer(au, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.idx);
      gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0);
    }

    function sprite(r, g, b, core, m) {
      var c = document.createElement('canvas'); c.width = c.height = 64;
      var x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32), rgb = r + ',' + g + ',' + b;
      gr.addColorStop(0, 'rgba(' + core + ',' + m + ')');
      gr.addColorStop(0.16, 'rgba(' + rgb + ',' + (0.85 * m) + ')');
      gr.addColorStop(0.42, 'rgba(' + rgb + ',' + (0.22 * m) + ')');
      gr.addColorStop(1, 'rgba(' + rgb + ',0)');
      x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return c;
    }
    var SPR = {
      warm: sprite(244, 212, 156, '255,250,236', 1),
      cool: sprite(158, 188, 255, '240,246,255', 1),
      red: sprite(230, 86, 58, '255,222,204', 1),
      ember: sprite(255, 146, 84, '255,238,214', 1),
      dust: sprite(112, 80, 62, '140,104,84', 0.45),
      mist: sprite(150, 98, 78, '160,110,90', 0.28)
    };

    // a point on the river (screen of the reference shot, plus its depth), by distance along it
    function at(t) {
      var d = clamp(t) * LEN, lo = 0, hi = CUM.length - 1;
      while (hi - lo > 1) { var m = (lo + hi) >> 1; if (CUM[m] < d) lo = m; else hi = m; }
      var seg = CUM[hi] - CUM[lo] || 1, k = (d - CUM[lo]) / seg;
      var dx = PX[hi] - PX[lo], dy = PY[hi] - PY[lo], l = Math.sqrt(dx * dx + dy * dy) || 1;
      return [PX[lo] + dx * k, PY[lo] + dy * k, dx / l, dy / l, PD[lo] + (PD[hi] - PD[lo]) * k];
    }

    function fit() {
      DPR = Math.min(2, window.devicePixelRatio || 1);
      W = innerWidth; H = innerHeight; phone = W < 720;
      cv.width = glc.width = Math.round(W * DPR); cv.height = glc.height = Math.round(H * DPR);
      F = Math.max(W, H) * 0.95;
      SW = Math.max(W * 1.15, H * 1.15); SH = SW * 830 / 1600; SX = W / 2 - SW / 2; SY = H * 0.32 - SH * 0.45;
      FW = Math.max(W * 1.04, H * 0.66 * 16 / 9); FH = FW * 9 / 16; FX = W / 2 - FW / 2; FY = H - FH * 0.97;
      HY = FY + FH * 0.72;
      fh = FH * 0.22;
      // the sky surface reaches well past the frame so a moving camera never finds its edge
      var pad = 0.35;
      buildMesh(meshes.sky, SX, SY, SW, SH, skyDepth, 120, 64, pad);
      buildMesh(meshes.field, FX, FY, FW, FH, fieldDepth, phone ? 140 : 180, phone ? 80 : 100);
      // the river, sampled as a smooth curve, with the depth of the sky under it
      PX = []; PY = []; PD = []; CUM = [];
      var P = RIVER.map(function (p) { return [SX + p[0] * SW, SY + p[1] * SH]; }), i, j;
      for (i = 0; i < P.length - 1; i++) {
        var p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
        for (j = 0; j < 24; j++) {
          var t = j / 24, t2 = t * t, t3 = t2 * t;
          PX.push(0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3));
          PY.push(0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3));
        }
      }
      PX.push(P[P.length - 1][0]); PY.push(P[P.length - 1][1]);
      for (i = 0; i < PX.length; i++) PD.push(skyDepth((PX[i] - SX) / SW, (PY[i] - SY) / SH) - F * 0.05);
      CUM.push(0);
      for (i = 1; i < PX.length; i++) CUM.push(CUM[i - 1] + Math.hypot(PX[i] - PX[i - 1], PY[i] - PY[i - 1]));
      LEN = CUM[CUM.length - 1];
      var bx = SX + 0.466 * SW, by = SY + 0.65 * SH, best = 1e9;
      for (i = 0; i < PX.length; i++) { var dd = Math.hypot(PX[i] - bx, PY[i] - by); if (dd < best) { best = dd; BT = CUM[i] / LEN; } }
      var bp = at(BT); Bs = [bp[0], bp[1]]; dB = bp[4]; Bw = lift(bp[0], bp[1], dB);
      dL = fieldDepth(0.5, (HY - FY) / FH); Lw = lift(W / 2, HY, dL); fhW = fh * dL / F;
      var n;
      parts = []; n = phone ? 650 : 1200;
      for (i = 0; i < n; i++) {
        var z = Math.random();
        parts.push({ t: Math.random(), o: gauss(), z: z, dz: gauss() * F * 0.22, v: rnd(0.035, 0.065) * (0.6 + 0.7 * z), warm: Math.random() < 0.6, ph: rnd(0, 6.28) });
      }
      glyphs = []; n = phone ? 12 : 20;
      for (i = 0; i < n && GL.length; i++) glyphs.push({ t: Math.random(), o: rnd(-0.6, 0.6), dz: rnd(-0.25, 0.15) * F, v: rnd(0.012, 0.024), ch: GL[i % GL.length], s: rnd(12, 22) * (phone ? 0.85 : 1), a: rnd(0.18, 0.38), r: rnd(-0.35, 0.35) });
      stars = []; n = phone ? 90 : 150;
      for (i = 0; i < n; i++) { var sd = rnd(4.6, 7) * F; stars.push({ p: lift(rnd(-0.6, 1.6) * W, rnd(-0.5, 0.75) * H, sd), r: rnd(0.6, 1.6), ph: rnd(0, 6.28) }); }
      motes = []; n = phone ? 8 : 12;
      for (i = 0; i < n; i++) motes.push({ x: rnd(0, W), y: rnd(0, H), r: rnd(22, 70), v: rnd(5, 14), a: rnd(0.04, 0.1), warm: Math.random() < 0.6, k: rnd(0.4, 0.9) });
      mists = [];
      for (i = 0; i < 9; i++) mists.push({ x0: rnd(-1, 1), z: dL + rnd(-0.7, 0.5) * F, dy: rnd(-0.02, 0.03) * F, rx: rnd(0.25, 0.5) * F, ry: rnd(0.02, 0.05) * F, v: rnd(0.01, 0.03) * (i % 2 ? -1 : 1), a: rnd(0.5, 1) });
      petals = [];
      for (i = 0; i < 9; i++) petals.push({ ang: i / 9 * Math.PI * 2 + rnd(-0.15, 0.15), len: rnd(0.8, 1.2) });
      tendrils = [];
      for (i = 0; i < 7; i++) tendrils.push({ ang: rnd(0, Math.PI * 2), curl: rnd(-2.6, 2.6), len: rnd(1.5, 2.6), w: rnd(0.8, 1.6) });
    }

    // sparks, dust and embers live in world space; sizes are given in world units
    function emit(kind, p, n, k) {
      for (var i = 0; i < n && sparks.length < 1400; i++) {
        var a = rnd(0, Math.PI * 2), b = rnd(-1, 1), sp;
        if (kind === 'burst') { sp = rnd(30, 150) * k; sparks.push({ t: 0, p: [p[0], p[1], p[2]], v: [Math.cos(a) * sp, Math.sin(a) * sp * 0.6 - 12 * k, b * sp * 0.8], g: 22 * k, drag: 0.93, life: 0, max: rnd(0.9, 1.9), s: rnd(1.1, 2.6) * k }); }
        else if (kind === 'trail') { sparks.push({ t: 1, p: [p[0] + rnd(-7, 7) * k, p[1] + rnd(-14, 14) * k, p[2] + rnd(-10, 10) * k], v: [rnd(-16, 16) * k, rnd(-40, -10) * k, rnd(-10, 10) * k], g: 0, drag: 0.95, life: 0, max: rnd(0.4, 0.9), s: rnd(0.9, 2) * k }); }
        else if (kind === 'dust') { sp = rnd(60, 280) * k; sparks.push({ t: 2, p: [p[0] + rnd(-12, 12) * k, p[1] - rnd(0, 6) * k, p[2]], v: [Math.cos(a) * sp, rnd(-30, -4) * k, Math.sin(a) * sp * 1.4], g: 8 * k, drag: 0.955, life: 0, max: rnd(1.4, 2.8), s: rnd(10, 26) * k }); }
        else if (kind === 'ember') { sparks.push({ t: 3, p: [p[0], p[1], p[2]], v: [rnd(-8, 8) * k, rnd(-50, -14) * k, rnd(-6, 6) * k], g: -2 * k, drag: 0.99, life: 0, max: rnd(1.6, 3.4), s: rnd(0.9, 2.2) * k, ph: rnd(0, 6.28) }); }
      }
    }

    function drawFig(p, hW, alpha, ghost, T) {
      var im = IMG.figure; if (!im.ok) return;
      var q = proj(p); if (!q[2]) return;
      var h = hW * q[2], dh = h / 0.93, dw = dh * im.naturalWidth / im.naturalHeight;
      cx.save();
      cx.translate(q[0], q[1]);
      cx.rotate(Math.sin(T / 900) * 0.012 + R[1] * 0);
      cx.globalAlpha = alpha;
      if (ghost) cx.globalCompositeOperation = 'lighter';
      cx.drawImage(im, -0.33 * dw, -0.93 * dh, dw, dh);
      cx.restore();
    }

    var t0 = performance.now(), start = 0, last = t0, raf = 0, ended = false, gone = false, burst = false, landed = false, ready = false;
    var tails = [[[], [], []], [[], [], []]];

    function frame(now) {
      if (gone) return;
      if (!start) {
        if (waiting > 0 && now - t0 < 4000) { raf = requestAnimationFrame(frame); return; }
        if (!IMG.sky.ok || !IMG.field.ok) { finish(true); return; }
        try {
          DS = depthOf(IMG['sky-depth']); DF = depthOf(IMG['field-depth']);
          setupGL(); fit(); addEventListener('resize', fit);
        } catch (e) { finish(true); return; }
        ready = true; start = now; last = now;
      }
      var T = now - start, dt = Math.min(50, now - last) / 1000; last = now;
      var i, flow = 1 - 0.88 * eOut(span(T, BLOOM0 - 150, BLOOM0 + 650)) + 0.8 * eOut(span(T, LAND, LAND + 900));
      var reveal = eOut(span(T, 200, POUR)) * 1.05;

      // the traveller: out of the bloom, down and forward onto the field
      var appear = eOut(span(T, APPEAR0, APPEAR1)), desc = eInOut(span(T, APPEAR1, LAND));
      var start3 = [Bw[0], Bw[1] + fhW * 0.5 * dB / dL, Bw[2]];
      var Pf = vmix(start3, Lw, desc);
      Pf[1] -= Math.sin(Math.PI * desc) * fhW * 0.4;
      var hNow = fhW * lerp(dB / dL, 1, desc) * (0.85 + 0.15 * appear);
      var chest = [Pf[0], Pf[1] - hNow * 0.55, Pf[2]];

      // the camera: track along the river, push in on the bloom, crane down with him, pull back and drift
      var tr = at(0.3 + (BT - 0.3) * eInOut(span(T, 0, 2300)));
      var trW = lift(tr[0], tr[1], tr[4]), d1 = tr[4] / 1.7;
      var pos = [trW[0] - d1 * 0.22, trW[1] + d1 * 0.05, trW[2] - d1], tgt = [trW[0] + d1 * 0.1, trW[1], trW[2]];
      var d2 = dB / 2.1, k2 = eInOut(span(T, 1700, 3200));
      pos = vmix(pos, [Bw[0] - d2 * 0.18, Bw[1] - d2 * 0.04, Bw[2] - d2], k2); tgt = vmix(tgt, Bw, k2);
      var d3 = chest[2] / 1.35, k3 = eInOut(span(T, APPEAR1 - 150, LAND));
      pos = vmix(pos, [chest[0] + d3 * 0.12, chest[1] - d3 * 0.12, chest[2] - d3], k3); tgt = vmix(tgt, chest, k3);
      var k4 = eOut(span(T, LAND + 50, LAND + 1900)), drift = eInOut(span(T, LAND, EXIT + 800));
      var wide = [F * (0.05 - 0.1 * drift), -F * 0.02, F * 0.1 * drift], wideT = lift(W / 2 + W * 0.02 * (1 - drift), H / 2, 2.2 * F);
      pos = vmix(pos, wide, k4); tgt = vmix(tgt, wideT, k4);
      look(pos, tgt);

      // the paintings
      var sa = eOut(span(T, 0, 1200)), dim = 1 - 0.6 * eInOut(span(T, LAND + 300, LAND + 1500));
      var fieldA = eOut(span(T, 400, 1800));
      var glow = eOut(span(T, LAND, LAND + 250)) * (1 - 0.45 * span(T, LAND + 250, EXIT));
      gl.viewport(0, 0, glc.width, glc.height);
      gl.clearColor(0.016, 0.02, 0.04, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      drawMesh(meshes.sky, sa, [dim, dim, dim]);
      drawMesh(meshes.field, fieldA, [1 + 0.55 * glow, 1 + 0.18 * glow, 1 + 0.08 * glow]);

      cx.setTransform(DPR, 0, 0, DPR, 0, 0);
      cx.clearRect(0, 0, W, H);
      cx.globalCompositeOperation = 'lighter';

      // stars far behind the sky's glow
      for (i = 0; i < stars.length; i++) {
        var st = stars[i], sq = proj(st.p); if (!sq[2]) continue;
        if (sq[0] < -5 || sq[0] > W + 5 || sq[1] < -5 || sq[1] > H + 5) continue;
        cx.globalAlpha = sa * dim * (0.25 + 0.35 * Math.sin(st.ph + T / 650));
        cx.drawImage(SPR.cool, sq[0] - st.r * 2.5, sq[1] - st.r * 2.5, st.r * 5, st.r * 5);
      }

      // the current: glowing points riding the painted river, spread through its depth
      var hwBase = SH * 0.06;
      for (var w0 = 0; w0 < 2; w0++) for (var z0 = 0; z0 < 3; z0++) tails[w0][z0].length = 0;
      var slowNear = eOut(span(T, BLOOM0 - 200, BLOOM0 + 500)) * (1 - span(T, LAND, LAND + 900));
      for (i = 0; i < parts.length; i++) {
        var q = parts[i];
        var near = Math.max(0, 1 - Math.abs(q.t - BT) * 8) * slowNear;
        q.t += q.v * dt * flow * (1 - 0.6 * near);
        if (q.t > 1) q.t -= 1;
        if (q.t > reveal) continue;
        var c = at(q.t), taper = Math.sin(Math.PI * clamp(q.t * 1.08 - 0.04));
        var hw = hwBase * (0.4 + 0.6 * taper);
        var turb = Math.sin(q.t * 40 + T / 520 + q.ph) * 0.12 + Math.sin(q.t * 15 - T / 900 + q.ph * 2) * 0.06;
        var off = (q.o + turb) * hw, dep = c[4] + q.dz * taper;
        var len = (5 + 22 * q.z) * flow + 1;
        var a1 = proj(lift(c[0] - c[3] * off, c[1] + c[2] * off, dep)); if (!a1[2]) continue;
        var x1 = a1[0], y1 = a1[1], sc = a1[2] * dep / F;
        if (x1 < -40 || x1 > W + 40 || y1 < -40 || y1 > H + 40) continue;
        var a0 = proj(lift(c[0] - c[3] * off - c[2] * len, c[1] + c[2] * off - c[3] * len, dep));
        var zb = q.z < 0.4 ? 0 : q.z < 0.78 ? 1 : 2;
        if (a0[2]) tails[q.warm ? 0 : 1][zb].push(a0[0], a0[1], x1, y1);
        var fl = 0.65 + 0.35 * Math.sin(T / 170 + q.ph * 7);
        var sz = (1.2 + 3.2 * q.z) * (0.85 + 0.15 * fl) * Math.min(3, sc);
        cx.globalAlpha = (0.18 + 0.6 * q.z) * fl * taper * (0.4 + 0.6 * dim);
        cx.drawImage(q.warm ? SPR.warm : SPR.cool, x1 - sz, y1 - sz, sz * 2, sz * 2);
      }
      cx.globalAlpha = 1;
      var tcol = ['rgba(244,214,160,', 'rgba(168,194,255,'], talpha = [0.08, 0.16, 0.28];
      for (var w1 = 0; w1 < 2; w1++) for (var z1 = 0; z1 < 3; z1++) {
        var arr = tails[w1][z1]; if (!arr.length) continue;
        cx.strokeStyle = tcol[w1] + (talpha[z1] * dim) + ')'; cx.lineWidth = 0.5 + 0.45 * z1;
        cx.beginPath();
        for (var j = 0; j < arr.length; j += 4) { cx.moveTo(arr[j], arr[j + 1]); cx.lineTo(arr[j + 2], arr[j + 3]); }
        cx.stroke();
      }

      // characters carried by the river
      cx.textAlign = 'left'; cx.textBaseline = 'alphabetic';
      for (i = 0; i < glyphs.length; i++) {
        var gq = glyphs[i];
        gq.t += gq.v * dt * flow; if (gq.t > 1) gq.t -= 1;
        if (gq.t > reveal) continue;
        var gc = at(gq.t), ghw = hwBase * Math.sin(Math.PI * gq.t), gd = gc[4] + gq.dz;
        var g1 = proj(lift(gc[0] - gc[3] * gq.o * ghw, gc[1] + gc[2] * gq.o * ghw, gd)); if (!g1[2]) continue;
        var gs = gq.s * Math.min(3, g1[2] * gd / F);
        cx.save();
        cx.translate(g1[0], g1[1]);
        cx.rotate(gq.r + Math.sin(T / 1300 + i) * 0.12);
        cx.font = gs.toFixed(1) + 'px "Noto Serif SC", "Songti SC", serif';
        var ga = gq.a * Math.sin(Math.PI * gq.t) * dim * dim;
        cx.globalAlpha = ga * 0.5;
        cx.drawImage(SPR.warm, -gs * 0.4, -gs * 1.1, gs * 1.6, gs * 1.6);
        cx.globalAlpha = ga;
        cx.fillStyle = '#f6ead0';
        cx.fillText(gq.ch, 0, 0);
        cx.restore();
      }

      // red light pooling where he lands, mist lying across the field
      var Lq = proj(Lw), Ls = [Lq[0], Lq[1], Lq[2]];
      if (glow > 0 && Ls[2]) {
        var lr = Math.max(W, H) * 0.5 * Ls[2] * dL / F;
        var lg = cx.createRadialGradient(Ls[0], Ls[1], 0, Ls[0], Ls[1], lr);
        lg.addColorStop(0, 'rgba(214,84,52,' + (0.3 * glow) + ')'); lg.addColorStop(1, 'rgba(214,84,52,0)');
        cx.globalAlpha = 1; cx.fillStyle = lg; cx.fillRect(0, 0, W, H);
      }
      for (i = 0; i < mists.length; i++) {
        var m = mists[i], mxw = ((m.x0 + T / 1000 * m.v + 1.5) % 3) - 1.5;
        var mq = proj([Lw[0] + mxw * F * 1.2, Lw[1] + m.dy, m.z]); if (!mq[2]) continue;
        cx.globalAlpha = fieldA * m.a * (0.6 + 0.6 * glow);
        var mrx = m.rx * mq[2], mry = m.ry * mq[2];
        cx.drawImage(SPR.mist, mq[0] - mrx, mq[1] - mry, mrx * 2, mry * 2);
      }
      // two shockwave rings rolling out across the ground, in true perspective
      for (var k5 = 0; k5 < 2; k5++) {
        var swk = span(T, LAND + k5 * 260, LAND + 1300 + k5 * 260);
        if (swk <= 0 || swk >= 1) continue;
        var rw = eOut(swk) * W * (0.85 - k5 * 0.2) * dL / F;
        cx.globalAlpha = 0.75 * (1 - swk);
        cx.strokeStyle = k5 ? 'rgba(255,214,170,0.7)' : 'rgba(244,150,104,0.9)'; cx.lineWidth = k5 ? 1 : 2;
        cx.beginPath();
        var started = false;
        for (var s3 = 0; s3 <= 64; s3++) {
          var an = s3 / 64 * Math.PI * 2, rq = proj([Lw[0] + Math.cos(an) * rw, Lw[1], Lw[2] + Math.sin(an) * rw * 0.9]);
          if (!rq[2]) { started = false; continue; }
          if (started) cx.lineTo(rq[0], rq[1]); else { cx.moveTo(rq[0], rq[1]); started = true; }
        }
        cx.stroke();
      }
      cx.globalAlpha = 1;

      // a drop of red ink falls into the river...
      var Bq = proj(Bw), Bp = [Bq[0], Bq[1], Bq[2]], bs = Bp[2] * dB / F;
      var dp = span(T, DROP0, BLOOM0);
      if (dp > 0 && dp < 1 && Bp[2]) {
        var dq = proj([Bw[0], Bw[1] - (1 - eIn(dp)) * H * 0.35 * dB / F, Bw[2]]);
        cx.globalAlpha = 0.5;
        cx.strokeStyle = 'rgba(214,80,58,0.5)'; cx.lineWidth = 1.2;
        cx.beginPath(); cx.moveTo(dq[0], dq[1] - 46 * bs); cx.lineTo(dq[0], dq[1] - 4 * bs); cx.stroke();
        cx.globalAlpha = 1;
        cx.drawImage(SPR.red, dq[0] - 9 * bs, dq[1] - 9 * bs, 18 * bs, 18 * bs);
      }
      // ...and opens: rings lying in the river, petals, curling tendrils, a spray of sparks
      if (T >= BLOOM0 && !burst) { burst = true; emit('burst', Bw, phone ? 70 : 120, dB / F); }
      var bl = span(T, BLOOM0, BLOOM0 + 1250);
      if (bl > 0 && Bp[2]) {
        var fade = 1 - 0.65 * span(T, APPEAR1 + 100, LAND + 400), R0 = (phone ? 46 : 66) * eOut(bl), Rw0 = R0 * dB / F;
        var tB = at(BT), tx3 = tB[2], ty3 = tB[3];
        for (var k2b = 0; k2b < 3; k2b++) {
          var rp = span(T, BLOOM0 + k2b * 220, BLOOM0 + 1700 + k2b * 220);
          if (rp <= 0 || rp >= 1) continue;
          var rr = Rw0 * (1.3 + k2b * 0.8) * eOut(rp) / (eOut(bl) || 1) * eOut(bl);
          cx.strokeStyle = 'rgba(232,120,92,' + (0.45 * (1 - rp)) + ')'; cx.lineWidth = 1.2;
          cx.beginPath();
          for (var s4 = 0; s4 <= 48; s4++) {
            var an2 = s4 / 48 * Math.PI * 2, ca = Math.cos(an2) * rr, sa2 = Math.sin(an2) * rr;
            var q4 = proj([Bw[0] + tx3 * ca, Bw[1] + ty3 * ca, Bw[2] + sa2]);
            if (s4) cx.lineTo(q4[0], q4[1]); else cx.moveTo(q4[0], q4[1]);
          }
          cx.stroke();
        }
        cx.save();
        cx.translate(Bp[0], Bp[1]); cx.scale(bs, bs);
        for (i = 0; i < tendrils.length; i++) {
          var td = tendrils[i], tp = eOut(span(T, BLOOM0 + i * 60, BLOOM0 + 1600 + i * 60));
          if (tp <= 0) continue;
          cx.strokeStyle = 'rgba(206,70,50,' + (0.5 * fade * (1 - 0.4 * tp)) + ')'; cx.lineWidth = td.w;
          cx.beginPath();
          for (var s2 = 0; s2 <= 24; s2++) {
            var u2 = s2 / 24 * tp, ang2 = td.ang + td.curl * u2 + Math.sin(T / 700 + i) * 0.1, rad = R0 * td.len * u2;
            var tx = Math.cos(ang2) * rad, ty = Math.sin(ang2) * rad * 0.42;
            if (s2) cx.lineTo(tx, ty); else cx.moveTo(tx, ty);
          }
          cx.stroke();
        }
        for (i = 0; i < petals.length; i++) {
          var pt = petals[i], L2 = R0 * pt.len * eOut(span(T, BLOOM0 + i * 40, BLOOM0 + 1100 + i * 40));
          if (L2 < 1) continue;
          cx.save(); cx.rotate(pt.ang + 0.6 * (1 - eOut(bl)) + 0.12 * Math.sin(T / 900 + i));
          var pg = cx.createRadialGradient(L2 * 0.5, 0, 0, L2 * 0.5, 0, L2 * 0.62);
          pg.addColorStop(0, 'rgba(214,70,50,' + (0.55 * fade) + ')'); pg.addColorStop(1, 'rgba(120,20,16,0)');
          cx.fillStyle = pg; cx.beginPath(); cx.ellipse(L2 * 0.5, 0, L2 * 0.62, L2 * 0.22, 0, 0, Math.PI * 2); cx.fill();
          cx.restore();
        }
        var cg = cx.createRadialGradient(0, 0, 0, 0, 0, R0 * 0.6);
        cg.addColorStop(0, 'rgba(255,184,136,' + (0.7 * fade) + ')'); cg.addColorStop(1, 'rgba(255,184,136,0)');
        cx.fillStyle = cg; cx.beginPath(); cx.arc(0, 0, R0 * 0.6, 0, Math.PI * 2); cx.fill();
        cx.restore();
        if (T < LAND && Math.random() < 0.6) emit('trail', [Bw[0] + rnd(-Rw0, Rw0) * 0.5, Bw[1], Bw[2]], 1, dB / F);
      }

      // the landing
      if (T >= LAND && !landed) {
        landed = true;
        emit('dust', Lw, phone ? 70 : 120, dL / F);
        emit('burst', [Lw[0], Lw[1] - fhW * 0.2, Lw[2]], phone ? 40 : 70, dL / F);
      }
      if (landed && Math.random() < (phone ? 0.6 : 0.9)) emit('ember', [Lw[0] + rnd(-1, 1) * F * 0.9, Lw[1] + rnd(-0.02, 0.05) * F, dL + rnd(-0.8, 0.5) * F], 1, dL / F);
      if (desc > 0 && desc < 1) emit('trail', chest, phone ? 2 : 3, chest[2] / F);

      // sparks, dust and embers
      for (i = sparks.length - 1; i >= 0; i--) {
        var p2 = sparks[i]; p2.life += dt;
        if (p2.life > p2.max) { sparks.splice(i, 1); continue; }
        var dr = Math.pow(p2.drag, dt * 60);
        p2.v[0] *= dr; p2.v[2] *= dr; p2.v[1] = p2.v[1] * dr + p2.g * dt;
        p2.p[0] += p2.v[0] * dt + (p2.t === 3 ? Math.sin(T / 400 + p2.ph) * 0.3 * p2.s : 0); p2.p[1] += p2.v[1] * dt; p2.p[2] += p2.v[2] * dt;
      }
      cx.globalCompositeOperation = 'source-over';
      for (i = 0; i < sparks.length; i++) {
        var p4 = sparks[i]; if (p4.t !== 2) continue;
        var q5 = proj(p4.p); if (!q5[2]) continue;
        var lf2 = 1 - p4.life / p4.max, ds = p4.s * (1 + p4.life * 1.6) * q5[2];
        cx.globalAlpha = 0.55 * lf2 * Math.min(1, p4.life * 4);
        cx.drawImage(SPR.dust, q5[0] - ds, q5[1] - ds * 0.6, ds * 2, ds * 1.2);
      }
      cx.globalCompositeOperation = 'lighter';
      for (i = 0; i < sparks.length; i++) {
        var p3 = sparks[i]; if (p3.t === 2) continue;
        var q6 = proj(p3.p); if (!q6[2]) continue;
        var lf3 = 1 - p3.life / p3.max, ss = p3.s * (p3.t === 1 ? 2.2 : 2.6) * q6[2];
        cx.globalAlpha = p3.t === 3 ? lf3 * Math.min(1, p3.life * 2) * 0.9 : lf3;
        cx.drawImage(p3.t === 0 ? SPR.red : SPR.ember, q6[0] - ss, q6[1] - ss, ss * 2, ss * 2);
      }
      cx.globalAlpha = 1;

      // rays of light behind him
      var rayA = eOut(span(T, LAND, LAND + 700)) * (1 - 0.55 * span(T, LAND + 700, EXIT));
      var Cq = proj(chest), Cs = [Cq[0], Cq[1], Cq[2]];
      if (rayA > 0 && Cs[2]) {
        for (var k6 = 0; k6 < 7; k6++) {
          var ra = -Math.PI / 2 + (k6 - 3) * 0.24 + Math.sin(T / 2200 + k6) * 0.05, rl = H * (0.55 + 0.1 * Math.sin(k6 * 3.1)) * rayA, rwd = 26 + 10 * (k6 % 3);
          var ex = Cs[0] + Math.cos(ra) * rl, ey = Cs[1] + Math.sin(ra) * rl, nx = -Math.sin(ra) * rwd, ny = Math.cos(ra) * rwd;
          var rg = cx.createLinearGradient(Cs[0], Cs[1], ex, ey);
          rg.addColorStop(0, 'rgba(244,150,104,' + (0.13 * rayA) + ')'); rg.addColorStop(1, 'rgba(244,150,104,0)');
          cx.fillStyle = rg;
          cx.beginPath(); cx.moveTo(Cs[0], Cs[1]); cx.lineTo(ex + nx, ey + ny); cx.lineTo(ex - nx, ey - ny); cx.closePath(); cx.fill();
        }
      }

      // a red aura, afterimages as he descends, then the man himself
      if (appear > 0 && Cs[2]) {
        var hs = hNow * Cs[2];
        cx.globalAlpha = appear * (0.35 + 0.25 * glow);
        cx.drawImage(SPR.red, Cs[0] - hs * 0.75, Cs[1] - hs * 0.6, hs * 1.5, hs * 1.4);
        cx.globalAlpha = 1;
        if (desc > 0 && desc < 1) {
          var tg = cx.createLinearGradient(Bp[0], Bp[1], Cs[0], Cs[1]);
          tg.addColorStop(0, 'rgba(214,84,52,0)'); tg.addColorStop(1, 'rgba(240,160,110,0.5)');
          cx.strokeStyle = tg; cx.lineWidth = 1.6;
          cx.beginPath(); cx.moveTo(Bp[0], Bp[1]); cx.lineTo(Cs[0], Cs[1]); cx.stroke();
        }
        cx.globalCompositeOperation = 'source-over';
        if (desc > 0 && desc < 1) { ghosts.unshift({ p: [Pf[0], Pf[1], Pf[2]], h: hNow }); if (ghosts.length > 7) ghosts.pop(); }
        else if (ghosts.length) ghosts.pop();
        for (i = ghosts.length - 1; i >= 1; i--) drawFig([ghosts[i].p[0], ghosts[i].p[1] - i * 6 * ghosts[i].p[2] / F, ghosts[i].p[2]], ghosts[i].h, 0.22 * (1 - i / 8), true, T - i * 40);
        drawFig([Pf[0], Pf[1] + (1 - appear) * 10 * Pf[2] / F, Pf[2]], hNow, appear, false, T);
      }

      // foreground: lens motes drifting against the camera, the landing flash, a vignette
      cx.globalCompositeOperation = 'lighter';
      for (i = 0; i < motes.length; i++) {
        var mo = motes[i], mx2 = ((mo.x - C[0] * mo.k + T / 1000 * mo.v) % (W + 140) + W + 140) % (W + 140) - 70, my2 = mo.y - C[1] * mo.k + Math.sin(T / 1500 + i) * 8;
        cx.globalAlpha = mo.a * sa;
        cx.drawImage(mo.warm ? SPR.warm : SPR.cool, mx2 - mo.r, my2 - mo.r, mo.r * 2, mo.r * 2);
      }
      cx.globalCompositeOperation = 'source-over';
      var fl2 = T > LAND ? 0.3 * (1 - eOut(span(T, LAND, LAND + 450))) : 0;
      if (fl2 > 0) { cx.globalAlpha = fl2; cx.fillStyle = '#ffd9c2'; cx.fillRect(0, 0, W, H); }
      cx.globalAlpha = 1;
      var vg = cx.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.3, W / 2, H * 0.46, Math.max(W, H) * 0.75);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.55)');
      cx.fillStyle = vg; cx.fillRect(0, 0, W, H);

      // the title
      if (T > LAND + 700) ov.classList.add('t1');
      if (T > LAND + 1150) ov.classList.add('t2');
      if (T > LAND + 1650) ov.classList.add('t3', 'bars-out');
      if (T > EXIT) finish(false);
      raf = requestAnimationFrame(frame);
    }
    function finish(fast) {
      if (ended) return;
      ended = true;
      ov.classList.add('is-out');
      if (fast) ov.classList.add('is-fast');
      root.classList.remove('intro-on');
      removeEventListener('keydown', onKey, true);
      setTimeout(function () {
        gone = true; cancelAnimationFrame(raf);
        removeEventListener('resize', fit);
        var lose = gl && gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
        ov.remove(); introOn = false;
      }, fast ? 500 : 1000);
    }
    function onKey(e) { if (e.key === 'Tab') return; e.preventDefault(); e.stopPropagation(); finish(true); }
    addEventListener('keydown', onKey, true);
    ov.addEventListener('click', function () { finish(true); });
    raf = requestAnimationFrame(frame);
  }
  document.addEventListener('click', function (e) {
    if (!e.target.closest('[data-intro]')) return;
    closeP();
    playIntro();
  });

  /* ---------- router ---------- */
  var lastView = '';
  function route() {
    if (cleanup) { cleanup(); cleanup = null; }
    closeP(); closePop(); closeTools(); ttsStop();
    currentChapter = null;
    var h = location.hash, m;
    if ((m = h.match(/^#\/read\/(\d+)(?:\/(quiz|p-\d+))?/))) { renderReader(parseInt(m[1], 10), m[2]); lastView = 'read'; }
    else if (h === '#/notes') { renderNotes(); lastView = 'notes'; }
    else if (h === '#/revise') { renderRevise(); lastView = 'revise'; }
    else if ((m = h.match(/^#\/codex(?:\/(\w+))?/))) { var keep = lastView === 'codex' ? scrollY : 0; renderCodex(m[1]); if (keep) window.scrollTo(0, keep); lastView = 'codex'; }
    else { renderHome(); lastView = 'home'; }
  }
  function navigate(ev) {
    var h = location.hash;
    var from = ev && ev.oldURL ? (ev.oldURL.split('#')[1] || '') : '';
    var a = from.match(/^\/read\/(\d+)/), b2 = h.match(/^#\/read\/(\d+)/);
    root.dataset.nav = a && b2 && a[1] !== b2[1] ? (+b2[1] > +a[1] ? 'next' : 'prev') : '';
    var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    var inPage = /^#\/codex/.test(h) && lastView === 'codex';
    if (document.startViewTransition && !reduce && !inPage) {
      var vt = document.startViewTransition(route);
      vt.finished.then(function () { root.dataset.nav = ''; }, function () { root.dataset.nav = ''; });
    } else route();
  }
  window.addEventListener('hashchange', navigate);
  window.addEventListener('pagehide', function () { if (cleanup) { cleanup(); cleanup = null; } });
  applySettings();
  route();
  if (introWanted()) playIntro(); else root.classList.remove('intro-pending');
})();
