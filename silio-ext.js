/* =====================================================================
   silio-ext.js — إضافات سيليو: صور الموديلات + فصل الترنج + دورات القص + موديلات مكتمله + التحليلات والإنتاج
   يرتبط بالتطبيق عبر SILIO_EXT.bind({...}) من داخل index.html (نقاط ربط صغيرة).
   كل البيانات تبقى داخل الموسم الحالي (صيفي/شتوي) كما هو في التطبيق: لا يوجد أي نظام ثانٍ.
   ===================================================================== */
(function () {
  'use strict';
  var C = null, EXT = window.SILIO_EXT = {};
  var KIND = { set: 'ترنج', shirt: 'تيشرت', pants: 'بنطلون', other: 'أخرى' };
  var MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var WD = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmt = function (n) { return (Math.round(Number(n) || 0)).toLocaleString('en-US'); };
  var f1 = function (n) { return (Math.round((Number(n) || 0) * 10) / 10).toLocaleString('en-US'); };
  var p2 = function (n) { return String(n).padStart(2, '0'); };
  var isoD = function (d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  var dnum = function (s) { var a = String(s).slice(0, 10).split('-'); return Math.round(Date.UTC(+a[0], +a[1] - 1, +a[2]) / 864e5); };
  var fromDn = function (n) { var d = new Date(n * 864e5); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()); };
  var today = function () { return isoD(new Date()); };
  var localDate = function (iso) { return iso ? isoD(new Date(iso)) : null; };
  var fdt = function (iso) { if (!iso) return '—'; var d = new Date(iso); return isoD(d) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  var median = function (a) { if (!a.length) return null; var b = a.slice().sort(function (x, y) { return x - y; }), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  var mean = function (a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; };
  var uniq = function (a) { var o = {}, r = []; a.forEach(function (x) { if (!o[x]) { o[x] = 1; r.push(x); } }); return r; };
  var nm = function (s) { return C.Core.nm(s); };

  EXT.bind = function (ctx) { C = ctx; };
  EXT.ready = function () { return !!C; };

  /* ------------------------------------------------------------------
     1) فهرس الإنتاج الفعلي (من الملخص الشهري) — كل الحسابات تُبنى عليه
     ------------------------------------------------------------------ */
  var _ix = null, _ixKey = '';
  function rowEntries(r) {
    if (r.days && typeof r.days === 'object') {
      var out = [], ok = false;
      Object.keys(r.days).forEach(function (k) { if (/^\d{4}-\d\d-\d\d$/.test(k)) { ok = true; out.push([k, Number(r.days[k]) || 0]); } });
      if (ok) return out;
    }
    return [[r.d, C.Core.sumQ(r)]];
  }
  function ix() {
    var S = C.S, key = S.summary.length + '|' + (S.ver || 0) + '|' + S.models.length;
    if (_ix && _ixKey === key) return _ix;
    var by = {}, all = [], kinds = {};
    S.models.forEach(function (m) { kinds[nm(m.code)] = m.kind || 'other'; });
    S.summary.forEach(function (r) {
      var code = nm(r.m); if (!code) return;
      rowEntries(r).forEach(function (e) {
        if (!e[0] || !/^\d{4}-\d\d-\d\d$/.test(e[0])) return;
        var o = by[code] || (by[code] = { dates: {}, first: null, last: null });
        if (e[1] > 0) o.dates[e[0]] = (o.dates[e[0]] || 0) + e[1];
        if (!o.first || e[0] < o.first) o.first = e[0];
        if (!o.last || e[0] > o.last) o.last = e[0];
        if (e[1] > 0) all.push({ d: e[0], q: e[1], code: code });
      });
    });
    all.forEach(function (x) {
      if (kinds[x.code] === undefined) { var k = C.Core.detectKind(x.code, S.summary).kind; kinds[x.code] = (k && KIND[k]) ? k : 'other'; }
      x.kind = kinds[x.code];
    });
    _ix = { by: by, all: all, kinds: kinds }; _ixKey = key; return _ix;
  }
  EXT._ix = function () { return ix(); };
  var kindOf = function (code) { var k = ix().kinds[nm(code)]; return KIND[k] ? k : 'other'; };

  /* ------------------------------------------------------------------
     2) دورات القص (تُحفظ داخل سجل الموديل نفسه: m.cycles — لا تُمسح ولا تُستبدل)
     ------------------------------------------------------------------ */
  function plainCycle(c) {
    var o = { n: c.n, start: c.start || null, startAt: c.startAt || null, end: c.end || null };
    if (c.qty != null) o.qty = c.qty; if (c.wd != null) o.wd = c.wd; if (c.reopened) o.reopened = true; if (c.firstSeen) o.firstSeen = c.firstSeen;
    return o;
  }
  function cyclesOf(m) {            // الدورات المحفوظة، أو دورة مُستنتجة من بيانات الإنتاج للموديلات القديمة
    if (Array.isArray(m.cycles) && m.cycles.length) return m.cycles.map(function (c) { return Object.assign({}, c); });
    var p = ix().by[nm(m.code)];
    if (!p || !p.first) return m.done && m.doneAt ? [{ n: 1, start: null, startAt: null, end: m.doneAt, derived: true }] : [];
    if (m.done) return [{ n: 1, start: p.first, startAt: null, end: m.doneAt || (p.last + 'T12:00:00'), derived: true }];
    return [{ n: 1, start: p.first, startAt: null, end: null, derived: true }];
  }
  function cycleStats(m, c) {
    var p = ix().by[nm(m.code)] || { dates: {} };
    var sd = c.start || (c.startAt ? localDate(c.startAt) : null); if (!sd) return null;
    var ed = c.end ? localDate(c.end) : today();
    var qty = 0, wd = 0;
    Object.keys(p.dates).forEach(function (d) { if (d >= sd && d <= ed) { qty += p.dates[d]; wd++; } });
    var days = Math.max(1, dnum(ed) - dnum(sd) + 1);
    var hours = (c.startAt && c.end) ? (new Date(c.end) - new Date(c.startAt)) / 36e5 : null;
    return { n: c.n, start: sd, end: c.end ? ed : null, endAt: c.end || null, startAt: c.startAt || null, open: !c.end, days: days, wd: wd, idle: Math.max(0, days - wd), qty: qty, hours: hours, derived: !!c.derived, reopened: !!c.reopened };
  }
  EXT.cycleStats = cycleStats; EXT.cyclesOf = cyclesOf;
  EXT.closeFields = function (m) {   // يُستدعى عند نقل الموديل إلى «موديلات مكتمله»
    var cs = cyclesOf(m), nowIso = new Date().toISOString(), p = ix().by[nm(m.code)];
    var last = cs[cs.length - 1];
    if (!last) cs = [{ n: 1, start: p && p.first || today(), startAt: null, end: nowIso }];
    else if (last.end) cs.push({ n: last.n + 1, start: today(), startAt: nowIso, end: nowIso });
    else last.end = nowIso;
    var l = cs[cs.length - 1], st = cycleStats(m, l); if (st) { l.qty = st.qty; l.wd = st.wd; }
    return { cycles: cs.map(plainCycle) };
  };
  EXT.reopenFields = function (m) {  // عند الإرجاع إلى النواقص: يُحفظ كل ما سبق وتُفتح دورة جديدة
    var cs = cyclesOf(m), nowIso = new Date().toISOString();
    if (!cs.length) cs = [{ n: 1, start: null, startAt: null, end: m.doneAt || nowIso }];
    var last = cs[cs.length - 1];
    if (!last.end) last.end = m.doneAt || nowIso;
    if (last.qty == null) { var st = cycleStats(m, last); if (st) { last.qty = st.qty; last.wd = st.wd; } }
    cs.push({ n: last.n + 1, start: today(), startAt: nowIso, end: null, reopened: true });
    return { cycles: cs.map(plainCycle) };
  };
  var _cycInflight = {};
  EXT.ensureCycles = async function () {   // موديل قيد العمل بدأ إنتاجه ولا دورة محفوظة له: تُسجَّل بدايته
    if (!C || !C.can('short.edit')) return;
    var S = C.S, td = today();
    for (var i = 0; i < S.models.length; i++) {
      var m = S.models[i];
      if (m.done || (Array.isArray(m.cycles) && m.cycles.length) || _cycInflight[m._id]) continue;
      var p = ix().by[nm(m.code)]; if (!p || !p.first) continue;
      _cycInflight[m._id] = 1;
      try {
        await C.col('models').doc(m._id).update({ cycles: [{ n: 1, start: p.first, startAt: p.first === td ? new Date().toISOString() : null, end: null, firstSeen: new Date().toISOString() }] });
      } catch (e) { /* لا نزعج المستخدم: سيُعاد المحاولة لاحقاً */ }
      delete _cycInflight[m._id];
    }
  };

  /* ------------------------------------------------------------------
     3) روابط الصور (Supabase Storage — حاوية مغلقة، روابط موقّعة 300 ثانية وكاش <= 240 ثانية)
     ------------------------------------------------------------------ */
  var URL_CACHE_TTL_MS = 240 * 1000;
  var urlCache = {}, urlBusy = {};
  function seasonOK(path) { return typeof path === 'string' && path.indexOf(C.seasonKey() + '/') === 0; }
  function urlCacheKey(path) { return ((C && C.S && C.S.uid) || '') + '|' + path; }
  function getUrl(path) {
    var ck = urlCacheKey(path), c = urlCache[ck];
    if (c && c.exp > Date.now()) return Promise.resolve(c.u);
    if (c) delete urlCache[ck];
    if (urlBusy[ck]) return urlBusy[ck];
    if (!seasonOK(path) || !C.BE || !C.BE.imgUrl) return Promise.reject(new Error('bad_path'));
    var season = C.seasonKey();
    return urlBusy[ck] = C.BE.imgUrl(path, { context: 'live', season: season }).then(function (u) {
      urlCache[ck] = { u: u, exp: Date.now() + URL_CACHE_TTL_MS };
      delete urlBusy[ck];
      return u;
    }, function (e) { delete urlBusy[ck]; throw e; });
  }
  EXT.afterRender = function () {
    if (!C) return;
    document.querySelectorAll('#view img[data-sp]').forEach(function (im) {
      if (im.getAttribute('src')) return;
      var p = im.getAttribute('data-sp'), c = urlCache[urlCacheKey(p)];
      if (c && c.exp > Date.now()) { im.src = c.u; return; }
      getUrl(p).then(function (u) { im.src = u; }, function () { im.replaceWith(Object.assign(document.createElement('span'), { className: 'mut', textContent: '⚠', title: 'تعذّر تحميل الصورة' })); });
    });
  };
  var imgPaths = function (m) { var i = m && m.img; return i ? [i.top, i.bottom, i.main].filter(Boolean) : []; };
  var permitPath = function (m) {
    var p = m && m.permitImg;
    if (!p) return '';
    if (typeof p === 'string') return p;
    return p.main || p.permit || '';
  };
  EXT.permitPath = permitPath;
  function pic(path, alt) { return '<img data-sp="' + esc(path) + '" alt="' + esc(alt) + '" loading="lazy">'; }
  EXT.thumb = function (m) {       // مصغّرة داخل الجداول
    var ps = imgPaths(m);
    if (!ps.length) return '<span class="mth mut" title="لا توجد صورة">—</span>';
    return '<span class="mth' + (ps.length > 1 ? ' two' : '') + '">' + ps.map(function (p) { return pic(p, m.code); }).join('') + '</span>';
  };
  EXT.permitThumb = function (m) { // مصغّرة صورة إذن الموديل داخل الجداول
    var p = permitPath(m);
    if (!p) return '<span class="mth mth-permit mut" title="لا توجد صورة إذن الموديل">—</span>';
    return '<span class="mth mth-permit" title="صورة إذن الموديل">' + pic(p, 'صورة إذن الموديل ' + m.code) + '</span>';
  };
  EXT.thumbCell = function (m) { return '<td>' + EXT.thumb(m) + '</td><td>' + EXT.permitThumb(m) + '</td>'; };

  /* لوحة الصورة + صورة إذن الموديل + سجل الدورات داخل تفاصيل الموديل (نواقص + مكتمله) */
  EXT.imgBlock = function (m) {
    if (!C) return '';
    var ed = C.can('short.edit'), has = imgPaths(m).length, isSet = m.kind === 'set', i = m.img || {};
    var pPath = permitPath(m), hasPermit = !!pPath;
    var figs;
    if (!has) figs = '<figure><div class="mpic" style="cursor:default">🖼<br>لا توجد صورة</div><figcaption>صورة الموديل</figcaption></figure>';
    else if (isSet) figs = '<figure><div class="mpic" data-xa="zoom" data-m="' + esc(m._id) + '">' + (i.top ? pic(i.top, 'الجزء العلوي') : '—') + '</div><figcaption>الجزء العلوي (تيشرت/جاكيت)</figcaption></figure>'
      + '<figure><div class="mpic" data-xa="zoom" data-m="' + esc(m._id) + '">' + (i.bottom ? pic(i.bottom, 'البنطلون') : '—') + '</div><figcaption>البنطلون</figcaption></figure>';
    else figs = '<figure><div class="mpic" data-xa="zoom" data-m="' + esc(m._id) + '">' + pic(i.main || i.top || i.bottom, m.code) + '</div><figcaption>' + esc(KIND[m.kind] || 'الموديل') + '</figcaption></figure>';
    var permitFig = hasPermit
      ? '<figure class="mfig-permit"><div class="mpic" data-xa="pzoom" data-m="' + esc(m._id) + '">' + pic(pPath, 'صورة إذن الموديل ' + m.code) + '</div><figcaption>صورة إذن الموديل</figcaption></figure>'
      : '<figure class="mfig-permit"><div class="mpic" style="cursor:default">📄<br>لا توجد صورة إذن</div><figcaption>صورة إذن الموديل</figcaption></figure>';
    var cs = cyclesOf(m).map(function (c) { return cycleStats(m, c); }).filter(Boolean);
    var cur = cs[cs.length - 1];
    var info = '<div class="minf noshot"><div class="xr" style="margin:0">'
      + '<button class="b ' + (has ? 'g' : 'y') + '" data-xa="img" data-m="' + esc(m._id) + '" ' + (ed ? '' : 'disabled title="ليست لديك صلاحية تعديل الموديلات"') + '>🖼 ' + (has ? 'تغيير صورة الموديل' : 'إضافة صورة الموديل') + '</button>'
      + (has && i.full ? '<button class="b g" data-xa="imgre" data-m="' + esc(m._id) + '" ' + (ed ? '' : 'disabled') + ' title="يعيد فتح الصورة الأصلية لتعديل القص">✂️ تعديل القص</button>' : '')
      + (has ? '<button class="b r" data-xa="imgdel" data-m="' + esc(m._id) + '" ' + (ed ? '' : 'disabled') + ' title="تُزال من العرض فقط؛ الملف يبقى محفوظاً في التخزين">🗑</button>' : '') + '</div>'
      + '<div class="xr" style="margin:0">'
      + '<button class="b ' + (hasPermit ? 'g' : 'y') + '" data-xa="pimg" data-m="' + esc(m._id) + '" ' + (ed ? '' : 'disabled title="ليست لديك صلاحية تعديل الموديلات"') + '>📄 ' + (hasPermit ? 'تغيير صورة إذن الموديل' : 'إضافة صورة إذن الموديل') + '</button>'
      + (hasPermit ? '<button class="b r" data-xa="pimgdel" data-m="' + esc(m._id) + '" ' + (ed ? '' : 'disabled') + ' title="تُزال صورة الإذن من العرض فقط؛ الملف يبقى محفوظاً في التخزين">🗑 حذف صورة الإذن</button>' : '')
      + '</div>'
      + (cur ? '<div class="mut">الدورة الحالية رقم ' + cur.n + ': ' + (cur.open ? 'قيد العمل منذ ' + cur.start + ' (' + cur.days + ' يوم)' : 'من ' + cur.start + ' إلى ' + localDate(cur.endAt) + ' (' + cur.days + ' يوم)') + '</div>' : '<div class="mut">لم يبدأ القص بعد — تُسجَّل البداية عند أول إنتاج.</div>')
      + '</div>';
    var hist = '';
    if (cs.length) {
      hist = '<details class="mcyc noshot" style="flex-basis:100%"><summary>سجل دورات القص (' + cs.length + ')</summary><div class="grid" style="max-height:none"><table><thead><tr><th>الدورة</th><th>بداية القص</th><th>نهاية القص</th><th>المدة (يوم)</th><th>أيام العمل</th><th>أيام بلا إنتاج</th><th>الكمية</th><th>الحالة</th></tr></thead><tbody>'
        + cs.map(function (s) {
          return '<tr><td>' + s.n + (s.reopened ? ' ↩' : '') + '</td><td>' + esc(s.start) + (s.startAt ? ' ' + fdt(s.startAt).slice(11) : '') + '</td><td>' + (s.endAt ? fdt(s.endAt) : '—') + '</td><td>' + s.days + (s.hours != null ? ' <span class="mut">(≈' + f1(s.hours) + ' ساعة)</span>' : '') + '</td><td>' + s.wd + '</td><td>' + s.idle + '</td><td>' + fmt(s.qty) + '</td><td>' + (s.open ? 'قيد العمل' : 'مغلقة') + (s.derived ? ' <span class="mut">(مستنتجة من الإنتاج)</span>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div></details>';
    }
    return '<div class="mimg">' + figs + permitFig + info + hist + '</div>';
  };

  /* ------------------------------------------------------------------
     4) معالجة الصور: كشف القطع (تيشرت/بنطلون) وقصّها — داخل المتصفح، بدون خدمات خارجية
     ------------------------------------------------------------------ */
  function mkCanvas(w, h) { var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
  function loadBitmap(blob) {
    if (window.createImageBitmap) return createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(function () { return imgEl(blob); });
    return imgEl(blob);
  }
  function imgEl(blob) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(blob), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); res(im); }; im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('bad_image')); }; im.src = u;
    });
  }
  function toFull(bmp) {        // نسخة العمل/التخزين: أقصى بُعد 1600px
    var W = bmp.width || bmp.naturalWidth, H = bmp.height || bmp.naturalHeight, s = Math.min(1, 1600 / Math.max(W, H));
    var c = mkCanvas(W * s, H * s), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height); return c;
  }
  var medOf = function (a) { a.sort(function (p, q) { return p - q; }); return a[a.length >> 1]; };

  function analyze(src) {
    var W = src.width, H = src.height, sc = Math.min(1, 640 / Math.max(W, H));
    var w = Math.max(8, Math.round(W * sc)), h = Math.max(8, Math.round(H * sc));
    var c = mkCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, w, h);
    var d = x.getImageData(0, 0, w, h).data;
    var ring = Math.max(2, Math.round(Math.min(w, h) * 0.02)), R = [], G = [], B = [];
    for (var y = 0; y < h; y++) for (var xx = 0; xx < w; xx++) {
      if (y < ring || y >= h - ring || xx < ring || xx >= w - ring) { if (((xx + y) & 1) === 0) { var i = (y * w + xx) * 4; R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]); } }
    }
    var bg = [medOf(R.slice()), medOf(G.slice()), medOf(B.slice())], sig = 0;
    for (var k = 0; k < R.length; k++) sig += Math.sqrt(Math.pow(R[k] - bg[0], 2) + Math.pow(G[k] - bg[1], 2) + Math.pow(B[k] - bg[2], 2));
    sig = R.length ? sig / R.length : 0;
    var thr = Math.max(34, Math.min(95, 3 * sig + 24));
    var cell = Math.max(3, Math.round(Math.max(w, h) / 120)), gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
    var on = new Uint8Array(gw * gh), cnt = new Uint16Array(gw * gh), tot = new Uint16Array(gw * gh);
    for (y = 0; y < h; y++) for (xx = 0; xx < w; xx++) {
      var j = (y * w + xx) * 4, dd = Math.sqrt(Math.pow(d[j] - bg[0], 2) + Math.pow(d[j + 1] - bg[1], 2) + Math.pow(d[j + 2] - bg[2], 2));
      var g = ((y / cell) | 0) * gw + ((xx / cell) | 0); tot[g]++; if (dd > thr) cnt[g]++;
    }
    for (g = 0; g < on.length; g++) on[g] = (tot[g] && cnt[g] / tot[g] >= 0.22) ? 1 : 0;
    // إزالة الخلايا المعزولة (ضجيج)
    var on2 = new Uint8Array(on);
    for (var gy = 0; gy < gh; gy++) for (var gx = 0; gx < gw; gx++) {
      if (!on[gy * gw + gx]) continue; var nb = 0;
      for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) { if ((ox || oy) && gx + ox >= 0 && gx + ox < gw && gy + oy >= 0 && gy + oy < gh && on[(gy + oy) * gw + gx + ox]) nb++; }
      if (nb < 2) on2[gy * gw + gx] = 0;
    }
    on = on2;
    // تجميع القطع: تمدّد خليتين ثم تسمية المكوّنات
    var dil = new Uint8Array(on.length);
    for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++) {
      if (!on[gy * gw + gx]) continue;
      for (oy = -2; oy <= 2; oy++) for (ox = -2; ox <= 2; ox++) { var ax = gx + ox, ay = gy + oy; if (ax >= 0 && ax < gw && ay >= 0 && ay < gh) dil[ay * gw + ax] = 1; }
    }
    var lab = new Int32Array(on.length), comps = [], totalReal = 0;
    for (g = 0; g < on.length; g++) totalReal += on[g];
    for (g = 0; g < dil.length; g++) {
      if (!dil[g] || lab[g]) continue;
      var id = comps.length + 1, st = [g], co = { n: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1, rows: {} }; lab[g] = id;
      while (st.length) {
        var cur = st.pop(), cx = cur % gw, cy = (cur / gw) | 0;
        if (on[cur]) { co.n++; co.x0 = Math.min(co.x0, cx); co.x1 = Math.max(co.x1, cx); co.y0 = Math.min(co.y0, cy); co.y1 = Math.max(co.y1, cy); co.rows[cy] = (co.rows[cy] || 0) + 1; }
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (v) {
          var nx = cx + v[0], ny = cy + v[1]; if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) return; var q = ny * gw + nx;
          if (dil[q] && !lab[q]) { lab[q] = id; st.push(q); }
        });
      }
      comps.push(co);
    }
    comps = comps.filter(function (q) { return q.n >= Math.max(5, 0.01 * totalReal); });
    return { W: W, H: H, w: w, h: h, kx: W / w, ky: H / h, bg: bg, thr: thr, sigma: sig, cell: cell, gw: gw, gh: gh, on: on, comps: comps, uniform: sig < 38 };
  }
  function cellRect(an, x0, y0, x1, y1) {   // خلايا → بكسلات الصورة الكاملة + هامش
    var rx0 = x0 * an.cell * an.kx, ry0 = y0 * an.cell * an.ky, rx1 = (x1 + 1) * an.cell * an.kx, ry1 = (y1 + 1) * an.cell * an.ky;
    var px = Math.max(6, 0.03 * (rx1 - rx0)), py = Math.max(6, 0.03 * (ry1 - ry0));
    rx0 = Math.max(0, rx0 - px); ry0 = Math.max(0, ry0 - py); rx1 = Math.min(an.W, rx1 + px); ry1 = Math.min(an.H, ry1 + py);
    return { x: Math.round(rx0), y: Math.round(ry0), w: Math.round(rx1 - rx0), h: Math.round(ry1 - ry0) };
  }
  var unionC = function (cs) { return { x0: Math.min.apply(0, cs.map(function (q) { return q.x0; })), y0: Math.min.apply(0, cs.map(function (q) { return q.y0; })), x1: Math.max.apply(0, cs.map(function (q) { return q.x1; })), y1: Math.max.apply(0, cs.map(function (q) { return q.y1; })) }; };
  function bestSplit(cs, axis) {    // أكبر فراغ بين مجموعتين على المحور (y: أعلى/أسفل، x: يمين/يسار)
    var a0 = axis === 'y' ? 'y0' : 'x0', a1 = axis === 'y' ? 'y1' : 'x1';
    var s = cs.slice().sort(function (p, q) { return p[a0] - q[a0]; }), best = null, reach = s[0][a1];
    for (var i = 1; i < s.length; i++) {
      var gap = s[i][a0] - reach - 1;
      if (gap > 0 && (!best || gap > best.gap)) best = { gap: gap, i: i };
      reach = Math.max(reach, s[i][a1]);
    }
    if (!best) return null;
    return { gap: best.gap, A: s.slice(0, best.i), B: s.slice(best.i) };
  }
  /* detect(): mode 'set' → قطعتان، غير ذلك → قطعة واحدة. يرجع المستطيلات + درجة الثقة */
  function detect(an, mode) {
    var out = { rects: [], conf: 'low', note: '' };
    if (!an.comps.length) { out.note = 'لم أستطع تمييز القطعة عن الخلفية — حدّد القص يدوياً.'; out.rects = mode === 'set' ? [{ x: 0, y: 0, w: an.W, h: Math.round(an.H / 2) }, { x: 0, y: Math.round(an.H / 2), w: an.W, h: Math.round(an.H / 2) }] : [{ x: 0, y: 0, w: an.W, h: an.H }]; return out; }
    var all = unionC(an.comps);
    if (mode !== 'set') { out.rects = [cellRect(an, all.x0, all.y0, all.x1, all.y1)]; out.conf = an.uniform ? 'high' : 'low'; out.note = an.uniform ? 'تم اقتصاص القطعة تلقائياً.' : 'الخلفية غير متجانسة — راجع حدود القص.'; return out; }
    var sy = an.comps.length > 1 ? bestSplit(an.comps, 'y') : null, sx = an.comps.length > 1 ? bestSplit(an.comps, 'x') : null;
    var gy = sy ? sy.gap / an.gh : 0, gx = sx ? sx.gap / an.gw : 0;
    if (sy && gy >= 0.02 && gy >= gx) {            // قطعتان فوق بعض
      var u1 = unionC(sy.A), u2 = unionC(sy.B);
      out.rects = [cellRect(an, u1.x0, u1.y0, u1.x1, u1.y1), cellRect(an, u2.x0, u2.y0, u2.x1, u2.y1)];
      out.conf = an.uniform ? 'high' : 'low'; out.note = 'تم فصل الجزء العلوي عن البنطلون من الفراغ الذي بينهما.'; return out;
    }
    if (sx && gx >= 0.03) {                        // قطعتان جنباً إلى جنب: البنطلون هو الأطول نسبةً لعرضه
      var a = unionC(sx.A), b = unionC(sx.B), ra = (a.y1 - a.y0 + 1) / (a.x1 - a.x0 + 1), rb = (b.y1 - b.y0 + 1) / (b.x1 - b.x0 + 1);
      var top = ra <= rb ? a : b, bot = ra <= rb ? b : a;
      out.rects = [cellRect(an, top.x0, top.y0, top.x1, top.y1), cellRect(an, bot.x0, bot.y0, bot.x1, bot.y1)];
      out.conf = 'low'; out.note = 'القطعتان متجاورتان أفقياً — تحقّق من أن العلوي والبنطلون في مكانهما الصحيح (يمكنك «تبديل»).'; return out;
    }
    // القطعتان متلاصقتان: نبحث عن أضيق صف (الخصر/الذيل) في وسط الارتفاع
    var rows = []; for (var y = all.y0; y <= all.y1; y++) { var cn = 0; an.comps.forEach(function (q) { cn += q.rows[y] || 0; }); rows.push(cn); }
    var sm = rows.map(function (v, i) { var s = 0, k = 0; for (var j = i - 1; j <= i + 1; j++) if (j >= 0 && j < rows.length) { s += rows[j]; k++; } return s / k; });
    var H = rows.length, mxw = Math.max.apply(0, sm), stepRow = -1;
    for (var r0 = Math.floor(H * 0.4); r0 <= Math.floor(H * 0.85) && r0 + 2 < H; r0++) {   // أسفل قفزة ملحوظة في العرض = حدّ التيشرت/البنطلون
      if (r0 - 2 >= 0 && Math.abs(sm[r0 + 2] - sm[r0 - 2]) >= 0.12 * mxw) stepRow = r0;
    }
    var lo = Math.floor(H * 0.3), hi = Math.ceil(H * 0.72), bi = -1, bv = 1e9;
    for (var r = lo; r <= hi && r < H; r++) if (sm[r] < bv) { bv = sm[r]; bi = r; }
    var pkA = Math.max.apply(0, sm.slice(0, Math.max(1, bi))), pkB = Math.max.apply(0, sm.slice(bi + 1).concat([0]));
    var neck = bi >= 0 && bv < 0.85 * Math.min(pkA, pkB || 1e9);
    var cut = stepRow >= 0 ? all.y0 + stepRow : neck ? all.y0 + bi : all.y0 + Math.round(H / 2);
    neck = neck || stepRow >= 0;
    out.rects = [cellRect(an, all.x0, all.y0, all.x1, Math.max(all.y0, cut - 1)), cellRect(an, all.x0, cut, all.x1, all.y1)];
    var cutPx = Math.round(cut * an.cell * an.ky);             // لا هامش على خط الفصل حتى لا تتداخل القطعتان
    out.rects[0].h = Math.max(24, cutPx - out.rects[0].y); out.rects[1].h = out.rects[1].y + out.rects[1].h - cutPx; out.rects[1].y = cutPx;
    out.conf = 'low'; out.note = neck ? 'القطعتان متلاصقتان — فُصلتا عند أضيق نقطة (الخصر). راجع الحدود قبل الحفظ.' : 'لم يظهر فاصل واضح بين القطعتين — قُسمت الصورة عند المنتصف مؤقتاً. عدّل الحدود يدوياً.';
    return out;
  }
  EXT._analyze = analyze; EXT._detect = detect;

  /* قصّ المستطيل + (اختياري) توحيد الخلفية إلى الأبيض دون المساس بالقطعة */
  function renderCrop(full, r, an, unify) {
    var s = Math.min(1, 900 / Math.max(r.w, r.h)), cw = Math.max(1, Math.round(r.w * s)), ch = Math.max(1, Math.round(r.h * s));
    var pad = Math.round(0.04 * Math.max(cw, ch)), c = mkCanvas(cw + 2 * pad, ch + 2 * pad), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(full, r.x, r.y, r.w, r.h, pad, pad, cw, ch);
    if (unify && an) {
      var im = x.getImageData(pad, pad, cw, ch), d = im.data, N = cw * ch, mark = new Uint8Array(N), thr = an.thr * 0.75, st = [];
      var dist = function (p) { var i = p * 4; return Math.sqrt(Math.pow(d[i] - an.bg[0], 2) + Math.pow(d[i + 1] - an.bg[1], 2) + Math.pow(d[i + 2] - an.bg[2], 2)); };
      var push = function (p) { if (!mark[p] && dist(p) < thr) { mark[p] = 1; st.push(p); } };
      for (var i = 0; i < cw; i++) { push(i); push((ch - 1) * cw + i); } for (i = 0; i < ch; i++) { push(i * cw); push(i * cw + cw - 1); }
      while (st.length) { var p = st.pop(), px = p % cw, py = (p / cw) | 0; if (px > 0) push(p - 1); if (px < cw - 1) push(p + 1); if (py > 0) push(p - cw); if (py < ch - 1) push(p + cw); }
      var soft = new Uint8Array(N);   // حافّة ناعمة: بكسلات مجاورة للخلفية وقريبة منها
      for (p = 0; p < N; p++) { if (mark[p]) continue; px = p % cw; py = (p / cw) | 0; if ((px > 0 && mark[p - 1]) || (px < cw - 1 && mark[p + 1]) || (py > 0 && mark[p - cw]) || (py < ch - 1 && mark[p + cw])) { var dd = dist(p); if (dd < an.thr * 1.2) soft[p] = Math.round(255 * (1 - Math.max(0, Math.min(1, (dd - thr) / (an.thr * 1.2 - thr))))); } }
      for (p = 0; p < N; p++) {
        var i4 = p * 4;
        if (mark[p]) { d[i4] = d[i4 + 1] = d[i4 + 2] = 255; }
        else if (soft[p]) { var a = soft[p] / 255; d[i4] = d[i4] * (1 - a) + 255 * a; d[i4 + 1] = d[i4 + 1] * (1 - a) + 255 * a; d[i4 + 2] = d[i4 + 2] * (1 - a) + 255 * a; }
      }
      x.putImageData(im, pad, pad);
    }
    return c;
  }
  var toBlob = function (c, q) { return new Promise(function (res) { c.toBlob(res, 'image/jpeg', q || 0.88); }); };
  EXT._renderCrop = renderCrop;

  /* ------------------------------------------------------------------
     5) نافذة صورة الموديل: اختيار الصورة ← كشف تلقائي ← مراجعة/قص يدوي ← حفظ
     ------------------------------------------------------------------ */
  function errMsg(e) { return (e && (e.code === 'bucket-missing' ? 'حاوية الصور غير مفعّلة: شغّل ملف database/04-model-images-storage.sql في Supabase' : e.code === 'permission-denied' ? 'ليست لديك صلاحية رفع الصور' : e.message)) || String(e); }
  function openImageDialog(m, reuseFull) {
    if (!C.can('short.edit')) { C.toast('ليست لديك صلاحية: تعديل جداول الموديلات'); return; }
    if (!C.BE || !C.BE.imgPut) { C.toast('خدمة تخزين الصور غير متاحة'); return; }
    var isSet = m.kind === 'set', mode = isSet ? 'set' : 'one';
    var mask = document.createElement('div'); mask.className = 'mask';
    mask.innerHTML = '<div class="dlg xdlg"><p style="font-weight:700;margin:0 0 6px">🖼 صورة الموديل ' + esc(m.code) + ' — ' + (isSet ? 'ترنج (صورة واحدة تحتوي القطعتين)' : esc(KIND[m.kind] || 'موديل')) + '</p><div id="xbody"></div></div>';
    document.body.appendChild(mask);
    var body = mask.querySelector('#xbody'), st = { full: null, an: null, rects: [], unify: true, busy: false, batchKey: null };
    var mkKey = function () { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('b-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)); };
    var resetBatch = function () { st.batchKey = null; };
    EXT._st = st;
    var close = function () { mask.remove(); };
    function stepPick() {
      body.innerHTML = '<p class="mut" style="white-space:normal">' + (isSet ? 'ارفع صورة واحدة للترنج كاملاً (الجزء العلوي + البنطلون) وسيفصلهما النظام تلقائياً، وتستطيع مراجعة القص وتعديله قبل الحفظ.' : 'ارفع صورة الموديل — سيُقتصّ الفراغ حول القطعة تلقائياً ويمكنك تعديله قبل الحفظ.') + '</p>'
        + '<div class="xr"><label class="b y" style="cursor:pointer;padding:6px 12px;border-radius:6px">📁 اختيار صورة<input id="xf" type="file" accept="image/*" hidden></label><label class="b g" style="cursor:pointer;padding:6px 12px;border-radius:6px">📸 كاميرا<input id="xcam" type="file" accept="image/*" capture="environment" hidden></label><button class="b g" id="xcl">إلغاء</button></div><p class="bad2" id="xerr"></p>';
      var pick = function (ev) { var f = ev.target.files && ev.target.files[0]; if (f) fromBlob(f); };
      body.querySelector('#xf').onchange = pick; body.querySelector('#xcam').onchange = pick; body.querySelector('#xcl').onclick = close;
    }
    async function fromBlob(f) {
      resetBatch();
      var er = body.querySelector('#xerr'); if (er) er.textContent = '';
      if (!/^image\//.test(f.type || 'image/jpeg')) { if (er) er.textContent = 'الملف ليس صورة'; return; }
      if (f.size > 25 * 1024 * 1024) { if (er) er.textContent = 'الصورة كبيرة جداً (الحد 25MB)'; return; }
      body.innerHTML = '<p class="mut">جارٍ تحليل الصورة…</p>';
      try {
        var bmp = await loadBitmap(f); st.full = toFull(bmp); if (bmp.close) bmp.close();
        st.an = analyze(st.full); var d = detect(st.an, mode); st.rects = d.rects; st.conf = d.conf; st.note = d.note; st.unify = st.an.uniform;
        stepReview();
      } catch (e) { stepPick(); var e2 = body.querySelector('#xerr'); if (e2) e2.textContent = 'تعذّر قراءة الصورة. جرّب صورة JPG/PNG أخرى.'; }
    }
    function stepReview() {
      var n = st.rects.length, names = isSet ? ['الجزء العلوي (تيشرت/جاكيت)', 'البنطلون'] : ['الموديل'];
      body.innerHTML = '<div class="aiw" id="xnote" style="font-size:13px"></div>'
        + '<div class="xst" id="xst"><canvas id="xc"></canvas></div>'
        + '<div class="xr"><b>اسحب المستطيل لتحريكه أو المقابض لتغيير حدوده.</b></div>'
        + '<div class="xr"><label style="min-width:0"><input type="checkbox" id="xun" ' + (st.unify ? 'checked' : '') + '> توحيد الخلفية (أبيض)</label>'
        + (isSet ? '<button class="b g" id="xsw">↔ تبديل العلوي/البنطلون</button>' : '') + '<button class="b g" id="xauto">🔄 إعادة الكشف التلقائي</button></div>'
        + '<div class="xr" id="xprev" style="align-items:flex-start;gap:14px"></div>'
        + '<div class="xr"><button class="b" id="xsave">✔ موافق وحفظ</button><button class="b g" id="xback">اختيار صورة أخرى</button><button class="b g" id="xcl2">إلغاء</button></div><p class="bad2" id="xerr"></p>';
      var cv = body.querySelector('#xc'); cv.width = st.full.width; cv.height = st.full.height; cv.getContext('2d').drawImage(st.full, 0, 0);
      var stage = body.querySelector('#xst'), els = [];
      var scale = function () { return cv.clientWidth / st.full.width; };
      function place() {
        var s = scale(); els.forEach(function (el, i) { var r = st.rects[i]; el.style.left = r.x * s + 'px'; el.style.top = r.y * s + 'px'; el.style.width = r.w * s + 'px'; el.style.height = r.h * s + 'px'; });
      }
      var clamp = function (r) { r.w = Math.max(24, Math.min(r.w, st.full.width)); r.h = Math.max(24, Math.min(r.h, st.full.height)); r.x = Math.max(0, Math.min(r.x, st.full.width - r.w)); r.y = Math.max(0, Math.min(r.y, st.full.height - r.h)); };
      st.rects.forEach(function (r, i) {
        var el = document.createElement('div'); el.className = 'xrect' + (i ? ' b2' : ''); el.dataset.i = i; el.tabIndex = 0;
        el.innerHTML = '<span class="xl">' + esc(names[i]) + '</span>' + ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(function (h) { return '<i class="xh" data-h="' + h + '"></i>'; }).join('');
        stage.appendChild(el); els.push(el);
        el.addEventListener('pointerdown', function (ev) {
          ev.preventDefault(); el.setPointerCapture(ev.pointerId);
          var h = ev.target.dataset && ev.target.dataset.h || 'move', s = scale(), o = { x: r.x, y: r.y, w: r.w, h: r.h }, sx = ev.clientX, sy = ev.clientY;
          var mv = function (e) {
            var dx = (e.clientX - sx) / s, dy = (e.clientY - sy) / s, n2 = { x: o.x, y: o.y, w: o.w, h: o.h };
            if (h === 'move') { n2.x = o.x + dx; n2.y = o.y + dy; }
            else {
              if (h.indexOf('e') >= 0) n2.w = o.w + dx; if (h.indexOf('s') >= 0) n2.h = o.h + dy;
              if (h.indexOf('w') >= 0) { n2.x = o.x + dx; n2.w = o.w - dx; } if (h.indexOf('n') >= 0) { n2.y = o.y + dy; n2.h = o.h - dy; }
              if (n2.w < 24) { if (h.indexOf('w') >= 0) n2.x = o.x + o.w - 24; n2.w = 24; } if (n2.h < 24) { if (h.indexOf('n') >= 0) n2.y = o.y + o.h - 24; n2.h = 24; }
              n2.x = Math.max(0, n2.x); n2.y = Math.max(0, n2.y); n2.w = Math.min(n2.w, st.full.width - n2.x); n2.h = Math.min(n2.h, st.full.height - n2.y);
            }
            r.x = Math.round(n2.x); r.y = Math.round(n2.y); r.w = Math.round(n2.w); r.h = Math.round(n2.h); clamp(r); place(); st.conf = 'edited'; resetBatch(); prevSoon();
          };
          var up = function () { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
          el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
        });
      });
      var pt = null;
      function prevSoon() { clearTimeout(pt); pt = setTimeout(prev, 60); }
      function prev() {
        var pv = body.querySelector('#xprev'); if (!pv) return; pv.innerHTML = '';
        st.outs = st.rects.map(function (r, i) {
          var c = renderCrop(st.full, r, st.an, st.unify); var fig = document.createElement('figure'); fig.style.margin = 0; fig.style.textAlign = 'center';
          c.style.cssText = 'max-width:200px;max-height:240px;border:1px solid var(--line);background:#fff;border-radius:6px'; c.dataset.out = i;
          var cap = document.createElement('figcaption'); cap.className = 'mut'; cap.style.fontSize = '12px'; cap.textContent = 'معاينة: ' + names[i];
          fig.appendChild(c); fig.appendChild(cap); pv.appendChild(fig); return c;
        });
        var nt = body.querySelector('#xnote'); if (nt) nt.textContent = (st.conf === 'edited' ? '✎ تم تعديل القص يدوياً. ' : st.conf === 'high' ? '✔ ' : '⚠ ') + (st.conf === 'edited' ? 'راجع المعاينة ثم احفظ.' : st.note);
      }
      window.addEventListener('resize', place);
      var origClose = close; close = function () { window.removeEventListener('resize', place); origClose(); };
      requestAnimationFrame(function () { place(); prev(); });
      setTimeout(place, 200);
      body.querySelector('#xun').onchange = function (e) { st.unify = e.target.checked; resetBatch(); prev(); };
      var sw = body.querySelector('#xsw'); if (sw) sw.onclick = function () { st.rects.reverse(); els.forEach(function (el, i) { el.classList.toggle('b2', i === 1); el.querySelector('.xl').textContent = names[i]; }); resetBatch(); place(); prev(); };
      body.querySelector('#xauto').onclick = function () { var d = detect(st.an, mode); st.rects.forEach(function (r, i) { Object.assign(r, d.rects[i]); }); st.conf = d.conf; st.note = d.note; resetBatch(); place(); prev(); };
      body.querySelector('#xback').onclick = stepPick; body.querySelector('#xcl2').onclick = function () { close(); };
      body.querySelector('#xsave').onclick = save;
    }
    async function save() {
      if (st.busy) return; st.busy = true;
      var btn = body.querySelector('#xsave'), er = body.querySelector('#xerr'); btn.disabled = true; btn.textContent = 'جارٍ الحفظ…'; if (er) er.textContent = '';
      try {
        if (!C.can('short.edit')) throw Object.assign(new Error('ليست لديك صلاحية تعديل الموديلات'), { code: 'permission-denied' });
        if (!st.batchKey) st.batchKey = mkKey();
        var BE = C.BE, fullB = await toBlob(st.full, 0.85), outs = st.rects.map(function (r) { return renderCrop(st.full, r, st.an, st.unify); });
        var blobs = await Promise.all(outs.map(function (c) { return toBlob(c, 0.88); }));
        var files = isSet ? { full: fullB, top: blobs[0], bottom: blobs[1] } : { full: fullB, main: blobs[0] };
        if (!BE.imgSaveBundle) throw new Error('خدمة حفظ الصور غير متاحة');
        await BE.imgSaveBundle({ modelId: m._id, kind: isSet ? 'set' : 'one', files: files, batchKey: st.batchKey });
        C.toast('✔ تم حفظ صورة الموديل ' + m.code); close(); C.render();
      } catch (e) { st.busy = false; btn.disabled = false; btn.textContent = '✔ موافق وحفظ'; if (er) er.textContent = 'تعذّر الحفظ: ' + errMsg(e); }
    }
    if (reuseFull) {
      body.innerHTML = '<p class="mut">جارٍ فتح الصورة الأصلية…</p>';
      getUrl(reuseFull).then(function (u) { return fetch(u); }).then(function (r) { return r.blob(); }).then(fromBlob).catch(function () { stepPick(); var e2 = body.querySelector('#xerr'); if (e2) e2.textContent = 'تعذّر فتح الصورة الأصلية — اختر صورة جديدة.'; });
    } else stepPick();
  }
  EXT.openImageDialog = openImageDialog;
  EXT.offerImage = async function (code) {      // بعد إنشاء موديل جديد
    for (var i = 0; i < 20; i++) { var m = C.S.models.find(function (x) { return nm(x.code) === nm(code); }); if (m) { if (await C.modal('هل تريد إضافة صورة للموديل ' + m.code + ' الآن؟', { ok: 'إضافة صورة', cancel: 'لاحقاً' })) openImageDialog(m); return; } await new Promise(function (r) { setTimeout(r, 150); }); }
  };
  async function removeImage(m) {
    if (!await C.modal('إزالة صورة الموديل ' + m.code + ' من العرض؟\nالملف يبقى محفوظاً في التخزين ولا يُحذف نهائياً.')) return;
    var bk = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('rm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
    if (await C.guard(function () { return C.BE && C.BE.imgRemove ? C.BE.imgRemove(m._id, bk) : Promise.reject(new Error('خدمة إزالة الصور غير متاحة')); }, 'short.edit')) { C.toast('أُزيلت الصورة من العرض'); C.render(); }
  }
  function zoom(m) {
    var ps = imgPaths(m); if (!ps.length) return;
    var mask = document.createElement('div'); mask.className = 'mask'; mask.style.cursor = 'zoom-out';
    mask.innerHTML = '<div class="dlg xdlg" style="text-align:center"><p style="font-weight:700;margin:0 0 6px">' + esc(m.code) + ' — ' + esc(m.type || '') + '</p><div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">' + ps.map(function (p) { return '<div class="mpic" style="width:min(420px,44vw);height:70vh;max-height:560px;cursor:zoom-out">' + pic(p, m.code) + '</div>'; }).join('') + '</div></div>';
    mask.onclick = function () { mask.remove(); }; document.body.appendChild(mask);
    mask.querySelectorAll('img[data-sp]').forEach(function (im) { getUrl(im.dataset.sp).then(function (u) { im.src = u; }); });
  }
  function openPermitImageDialog(m) {
    if (!C.can('short.edit')) { C.toast('ليست لديك صلاحية: تعديل جداول الموديلات'); return; }
    if (!C.BE || !C.BE.imgPut) { C.toast('خدمة تخزين الصور غير متاحة'); return; }
    var mask = document.createElement('div'); mask.className = 'mask';
    mask.innerHTML = '<div class="dlg xdlg"><p style="font-weight:700;margin:0 0 6px">📄 صورة إذن الموديل ' + esc(m.code) + '</p><div id="pxbody"></div></div>';
    document.body.appendChild(mask);
    var body = mask.querySelector('#pxbody'), st = { full: null, busy: false, batchKey: null };
    var mkKey = function () { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('pb-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)); };
    var resetBatch = function () { st.batchKey = null; };
    EXT._pst = st;
    var close = function () { mask.remove(); };
    function stepPick() {
      var curP = permitPath(m);
      body.innerHTML = '<p class="mut" style="white-space:normal">ارفع صورة واحدة لإذن الموديل — تُحفظ بشكل مستقل تماماً عن صورة الموديل، ويمكنك استبدالها أو حذفها في أي وقت.</p>'
        + (curP ? '<div style="margin:8px 0;text-align:center"><div class="mpic" style="margin:0 auto;width:190px;height:220px;cursor:default">' + pic(curP, 'صورة إذن الموديل ' + m.code) + '</div><div class="mut" style="font-size:12px;margin-top:4px">صورة الإذن المحفوظة حالياً</div></div>' : '')
        + '<div class="xr"><label class="b y" style="cursor:pointer;padding:6px 12px;border-radius:6px">📁 اختيار صورة الإذن<input id="pxf" type="file" accept="image/*" hidden></label><label class="b g" style="cursor:pointer;padding:6px 12px;border-radius:6px">📸 كاميرا<input id="pxcam" type="file" accept="image/*" capture="environment" hidden></label><button class="b g" id="pxcl">إلغاء</button></div><p class="bad2" id="pxerr"></p>';
      if (curP) {
        var curImgEl = body.querySelector('img[data-sp]');
        if (curImgEl) getUrl(curP).then(function (u) { curImgEl.src = u; }, function () {});
      }
      var pick = function (ev) { var f = ev.target.files && ev.target.files[0]; if (f) fromBlob(f); };
      body.querySelector('#pxf').onchange = pick; body.querySelector('#pxcam').onchange = pick; body.querySelector('#pxcl').onclick = close;
    }
    async function fromBlob(f) {
      resetBatch();
      var er = body.querySelector('#pxerr'); if (er) er.textContent = '';
      if (!/^image\//.test(f.type || 'image/jpeg')) { if (er) er.textContent = 'الملف ليس صورة'; return; }
      if (f.size > 25 * 1024 * 1024) { if (er) er.textContent = 'الصورة كبيرة جداً (الحد 25MB)'; return; }
      body.innerHTML = '<p class="mut">جارٍ تجهيز صورة الإذن…</p>';
      try {
        var bmp = await loadBitmap(f); st.full = toFull(bmp); if (bmp.close) bmp.close();
        stepReview();
      } catch (e) { stepPick(); var e2 = body.querySelector('#pxerr'); if (e2) e2.textContent = 'تعذّر قراءة الصورة. جرّب صورة JPG/PNG أخرى.'; }
    }
    function stepReview() {
      body.innerHTML = '<div class="aiok" style="font-size:13px;margin-bottom:6px">✔ راجع معاينة صورة إذن الموديل ثم اضغط حفظ.</div>'
        + '<div style="text-align:center;margin:8px 0"><canvas id="pxc" style="max-width:min(420px,88vw);max-height:55vh;border:1px solid var(--line);background:#fff;border-radius:6px"></canvas></div>'
        + '<div class="xr"><button class="b" id="pxsave">✔ موافق وحفظ</button><button class="b g" id="pxback">اختيار صورة أخرى</button><button class="b g" id="pxcl2">إلغاء</button></div><p class="bad2" id="pxerr"></p>';
      var cv = body.querySelector('#pxc'); cv.width = st.full.width; cv.height = st.full.height; cv.getContext('2d').drawImage(st.full, 0, 0);
      body.querySelector('#pxback').onclick = stepPick;
      body.querySelector('#pxcl2').onclick = close;
      body.querySelector('#pxsave').onclick = save;
    }
    async function save() {
      if (st.busy) return; st.busy = true;
      var btn = body.querySelector('#pxsave'), er = body.querySelector('#pxerr'); btn.disabled = true; btn.textContent = 'جارٍ الحفظ…'; if (er) er.textContent = '';
      try {
        if (!C.can('short.edit')) throw Object.assign(new Error('ليست لديك صلاحية تعديل الموديلات'), { code: 'permission-denied' });
        if (!st.batchKey) st.batchKey = mkKey();
        var BE = C.BE, blob = await toBlob(st.full, 0.88);
        if (BE.imgSavePermit) {
          await BE.imgSavePermit({ modelId: m._id, file: blob, batchKey: st.batchKey });
        } else if (BE.imgSaveBundle) {
          await BE.imgSaveBundle({ modelId: m._id, kind: 'permit', files: { permit: blob }, batchKey: st.batchKey });
        } else {
          throw new Error('خدمة حفظ الصور غير متاحة');
        }
        C.toast('✔ تم حفظ صورة إذن الموديل ' + m.code); close(); C.render();
      } catch (e) { st.busy = false; btn.disabled = false; btn.textContent = '✔ موافق وحفظ'; if (er) er.textContent = 'تعذّر الحفظ: ' + errMsg(e); }
    }
    stepPick();
  }
  EXT.openPermitImageDialog = openPermitImageDialog;
  async function removePermitImage(m) {
    if (!await C.modal('إزالة صورة إذن الموديل ' + m.code + ' من العرض؟\nالملف يبقى محفوظاً في التخزين ولا يُحذف نهائياً.')) return;
    var bk = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('prm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
    if (await C.guard(function () { return C.BE && (C.BE.imgRemovePermit ? C.BE.imgRemovePermit(m._id, bk) : (C.BE.imgRemove ? C.BE.imgRemove(m._id, bk, 'permit') : Promise.reject(new Error('خدمة إزالة الصور غير متاحة')))); }, 'short.edit')) { C.toast('أُزيلت صورة الإذن من العرض'); C.render(); }
  }
  function zoomPermit(m) {
    var p = permitPath(m); if (!p) return;
    var mask = document.createElement('div'); mask.className = 'mask'; mask.style.cursor = 'zoom-out';
    mask.innerHTML = '<div class="dlg xdlg" style="text-align:center"><p style="font-weight:700;margin:0 0 6px">صورة إذن الموديل ' + esc(m.code) + ' — ' + esc(m.type || '') + '</p><div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><div class="mpic" style="width:min(520px,86vw);height:72vh;max-height:600px;cursor:zoom-out">' + pic(p, 'صورة إذن الموديل ' + m.code) + '</div></div></div>';
    mask.onclick = function () { mask.remove(); }; document.body.appendChild(mask);
    mask.querySelectorAll('img[data-sp]').forEach(function (im) { getUrl(im.dataset.sp).then(function (u) { im.src = u; }); });
  }
  document.addEventListener('click', function (ev) {
    if (!C) return; var t = ev.target.closest && ev.target.closest('[data-xa]'); if (!t) return;
    var a = t.dataset.xa, m = t.dataset.m && C.S.models.find(function (x) { return x._id === t.dataset.m; });
    if (a === 'img' && m) openImageDialog(m);
    else if (a === 'imgre' && m && m.img && m.img.full) openImageDialog(m, m.img.full);
    else if (a === 'imgdel' && m) removeImage(m);
    else if (a === 'zoom' && m) zoom(m);
    else if (a === 'pimg' && m) openPermitImageDialog(m);
    else if (a === 'pimgdel' && m) removePermitImage(m);
    else if (a === 'pzoom' && m) zoomPermit(m);
  });

  /* ------------------------------------------------------------------
     6) محرك التحليلات — كل الأرقام تُحسب من الإنتاج المسجَّل فعلاً (الملخص الشهري + دورات الموديلات)
     ------------------------------------------------------------------ */
  var A = { view: 'month', year: null, month: null, useRange: false, from: '', to: '', kind: '', status: '', cmp: [], years: [], target: '' };
  function modelsAll() { return C.S.models; }
  function passModel(m, f) { return (!f.kind || (m.kind || 'other') === f.kind) && (!f.status || (f.status === 'done' ? !!m.done : !m.done)); }
  function allCycles(f) {
    var out = []; modelsAll().forEach(function (m) {
      if (!passModel(m, f)) return;
      cyclesOf(m).forEach(function (c) { var s = cycleStats(m, c); if (s) out.push(Object.assign({ code: m.code, kind: m.kind || 'other', done: !!m.done }, s)); });
    }); return out;
  }
  function delayInfo(f) {            // الحدّ الطبيعي = 1.5 × وسيط مدة الدورات المغلقة (يلزم 5 دورات على الأقل)
    var cl = allCycles(f).filter(function (c) { return !c.open; });
    if (cl.length < 5) return { ok: false, n: cl.length };
    var med = median(cl.map(function (c) { return c.days; })); return { ok: true, n: cl.length, med: med, thr: med * 1.5 };
  }
  function metrics(from, to, f) {
    var I = ix(), codes = {}; modelsAll().forEach(function (m) { if (passModel(m, f)) codes[nm(m.code)] = 1; });
    var ents = I.all.filter(function (e) { return e.d >= from && e.d <= to && codes[e.code]; });
    var byDay = {}, byKind = {}, active = {};
    ents.forEach(function (e) { byDay[e.d] = (byDay[e.d] || 0) + e.q; active[e.code] = 1; var k = byKind[e.kind] || (byKind[e.kind] = { qty: 0, comp: 0, durs: [], active: {} }); k.qty += e.q; k.active[e.code] = 1; });
    var days = Object.keys(byDay).filter(function (d) { return byDay[d] > 0; }).sort(), qty = ents.reduce(function (s, e) { return s + e.q; }, 0);
    var cyc = allCycles(f), started = {}, comp = [], prog = {};
    cyc.forEach(function (c) {
      if (c.start >= from && c.start <= to) started[nm(c.code)] = 1;
      if (c.end && c.end >= from && c.end <= to) { comp.push(c); (byKind[c.kind] || (byKind[c.kind] = { qty: 0, comp: 0, durs: [], active: {} })).comp++; byKind[c.kind].durs.push(c.days); }
      if (c.start <= to && (!c.end || c.end > to)) prog[nm(c.code)] = 1;
    });
    var compCodes = uniq(comp.map(function (c) { return nm(c.code); })), best = null, worst = null;
    days.forEach(function (d) { if (!best || byDay[d] > byDay[best]) best = d; if (!worst || byDay[d] < byDay[worst]) worst = d; });
    var denom = Object.keys(active).concat(compCodes); denom = uniq(denom).length;
    var di = delayInfo(f), late = [];
    if (di.ok) {
      cyc.forEach(function (c) { if (c.days > di.thr && ((c.end && c.end >= from && c.end <= to) || (c.open && c.start <= to))) late.push(c); });
    }
    var series = [], cum = 0, total = dnum(to) - dnum(from) + 1;
    if (total > 0 && total <= 400) for (var i = 0; i < total; i++) { var d = fromDn(dnum(from) + i), q = byDay[d] || 0; cum += q; series.push({ d: d, q: q, cum: cum, comp: comp.filter(function (c) { return c.end === d; }).length }); }
    Object.keys(byKind).forEach(function (k) { byKind[k].avgDur = mean(byKind[k].durs); byKind[k].nActive = Object.keys(byKind[k].active).length; });
    return {
      from: from, to: to, qty: qty, workdays: days.length, avgDaily: days.length ? qty / days.length : null, best: best, bestQ: best ? byDay[best] : null, worst: worst, worstQ: worst ? byDay[worst] : null,
      started: Object.keys(started).length, completed: compCodes.length, completedCycles: comp.length, inProgress: Object.keys(prog).length, active: Object.keys(active).length,
      avgDur: mean(comp.map(function (c) { return c.days; })), avgWd: mean(comp.map(function (c) { return c.wd; })), perDay: days.length ? comp.length / days.length : null,
      rate: denom ? compCodes.length / denom : null, byKind: byKind, byDay: byDay, series: series, late: late, delay: di, daysList: days
    };
  }
  EXT.metrics = metrics;
  function monthRange(y, m) { var last = new Date(y, m, 0).getDate(); return [y + '-' + p2(m) + '-01', y + '-' + p2(m) + '-' + p2(last)]; }
  function dataYears() {
    var ys = {}; ix().all.forEach(function (e) { ys[e.d.slice(0, 4)] = 1; });
    modelsAll().forEach(function (m) { cyclesOf(m).forEach(function (c) { if (c.start) ys[c.start.slice(0, 4)] = 1; if (c.end) ys[localDate(c.end).slice(0, 4)] = 1; }); });
    ys[String(new Date().getFullYear())] = 1; return Object.keys(ys).sort().map(Number);
  }
  function periodOf() {
    if (A.useRange && A.from) { var a = A.from, b = A.to || A.from; return a <= b ? [a, b] : [b, a]; }
    return monthRange(A.year, A.month);
  }
  EXT._periodOf = periodOf;
  function yearMetrics(y, f) {
    var months = []; for (var m = 1; m <= 12; m++) { var r = monthRange(y, m); months.push(metrics(r[0], r[1], f)); }
    var tot = metrics(y + '-01-01', y + '-12-31', f), withData = months.map(function (mm, i) { return { i: i, q: mm.qty, wd: mm.workdays }; }).filter(function (x) { return x.wd > 0; });
    var best = null, worst = null; withData.forEach(function (x) { if (!best || x.q > best.q) best = x; if (!worst || x.q < worst.q) worst = x; });
    var avgM = withData.length ? mean(withData.map(function (x) { return x.q; })) : null;
    return { y: y, tot: tot, months: months, best: best, worst: worst, avgM: avgM, high: withData.filter(function (x) { return avgM && x.q >= avgM * 1.2; }), low: withData.filter(function (x) { return avgM && x.q <= avgM * 0.8; }) };
  }
  EXT._yearMetrics = yearMetrics;

  /* التوصيات: كل توصية = {t: العنوان, why: السبب, ev: الدليل الرقمي, lv: w|i} وإلا تُذكر «بيانات غير كافية» */
  function recommend(f) {
    var recs = [], gaps = [], I = ix(), td = today();
    var allDays = {}; I.all.forEach(function (e) { if (C.Core && modelsAll().some(function (m) { return passModel(m, f) && nm(m.code) === e.code; })) allDays[e.d] = (allDays[e.d] || 0) + e.q; });
    var dl = Object.keys(allDays).sort(), dq = dl.map(function (d) { return allDays[d]; });
    // أ) أشهر الانخفاض (أشهر مكتملة فقط)
    var mm = {}; dl.forEach(function (d) { var k = d.slice(0, 7); (mm[k] = mm[k] || { q: 0, wd: 0 }); mm[k].q += allDays[d]; mm[k].wd++; });
    var curM = td.slice(0, 7), ks = Object.keys(mm).sort().filter(function (k) { return k !== curM && mm[k].wd >= 5; });
    if (ks.length < 2) gaps.push('الانخفاض الشهري: يلزم شهران مكتملان على الأقل (كل منهما 5 أيام عمل فأكثر) — المتاح ' + ks.length);
    else {
      var drops = [];
      for (var i = 1; i < ks.length; i++) { var a = mm[ks[i - 1]], b = mm[ks[i]]; if (b.q < a.q * 0.8) drops.push({ k: ks[i], p: ks[i - 1], a: a.q, b: b.q, pct: (b.q - a.q) / a.q * 100 }); }
      if (drops.length) drops.forEach(function (x) { recs.push({ lv: 'w', t: 'انخفاض الإنتاج في ' + MON[+x.k.slice(5) - 1] + ' ' + x.k.slice(0, 4), why: 'الإنتاج أقل من الشهر السابق بأكثر من 20%.', ev: fmt(x.b) + ' قطعة مقابل ' + fmt(x.a) + ' في ' + MON[+x.p.slice(5) - 1] + ' (' + f1(x.pct) + '%). أيام العمل: ' + mm[x.k].wd + ' مقابل ' + mm[x.p].wd + '.' }); });
      else recs.push({ lv: 'i', t: 'لا يوجد انخفاض شهري حاد', why: 'لم ينخفض أي شهر مكتمل بأكثر من 20% عن سابقه.', ev: 'تمت مقارنة ' + ks.length + ' أشهر مكتملة.' });
    }
    // ب) موديلات أبطأ من المعتاد
    var di = delayInfo(f), cyc = allCycles(f);
    if (!di.ok) gaps.push('الموديلات الأبطأ من المعتاد: يلزم 5 دورات قص مغلقة على الأقل لحساب «المعتاد» — المتاح ' + di.n);
    else {
      var slow = cyc.filter(function (c) { return !c.open && c.days > di.thr; }).sort(function (x, y) { return y.days - x.days; }).slice(0, 6);
      var openLate = cyc.filter(function (c) { return c.open && c.days > di.thr; }).sort(function (x, y) { return y.days - x.days; }).slice(0, 6);
      if (slow.length) recs.push({ lv: 'w', t: 'موديلات استغرقت أطول من المعتاد', why: 'مدتها أكبر من 1.5× الوسيط (' + f1(di.med) + ' يوم → الحد ' + f1(di.thr) + ' يوم).', ev: slow.map(function (c) { return c.code + ': ' + c.days + ' يوم' + (c.wd ? ' (' + c.wd + ' يوم عمل)' : ''); }).join('، ') });
      if (openLate.length) recs.push({ lv: 'w', t: 'تأخر في إغلاق موديلات قيد العمل', why: 'ما زالت مفتوحة منذ أكثر من الحد الطبيعي (' + f1(di.thr) + ' يوم).', ev: openLate.map(function (c) { return c.code + ': منذ ' + c.days + ' يوم'; }).join('، ') });
      if (!slow.length && !openLate.length) recs.push({ lv: 'i', t: 'لا توجد موديلات متأخرة عن المعتاد', why: 'كل الدورات ضمن 1.5× الوسيط.', ev: 'الوسيط ' + f1(di.med) + ' يوم من ' + di.n + ' دورة مغلقة.' });
    }
    // ج) أسرع أنواع الموديلات
    var kd = {}; cyc.filter(function (c) { return !c.open; }).forEach(function (c) { (kd[c.kind] = kd[c.kind] || []).push(c.days); });
    var ke = Object.keys(kd).filter(function (k) { return kd[k].length >= 2; });
    if (ke.length < 2) gaps.push('أسرع نوع موديل: يلزم نوعان على الأقل لكل منهما دورتان مغلقتان');
    else { var rk = ke.map(function (k) { return { k: k, avg: mean(kd[k]), n: kd[k].length }; }).sort(function (x, y) { return x.avg - y.avg; }); recs.push({ lv: 'i', t: 'أسرع الأنواع تنفيذاً: ' + KIND[rk[0].k], why: 'أقل متوسط مدة بين الأنواع (يُقارَن عدد الدورات لكل نوع لتقدير الاعتماد على الرقم).', ev: rk.map(function (x) { return KIND[x.k] + ': ' + f1(x.avg) + ' يوم (' + x.n + ' دورة)'; }).join(' — ') }); }
    // د) أيام الإنتاج المنخفض
    if (dl.length < 10) gaps.push('الأيام منخفضة الإنتاج وتوزيع أيام الأسبوع: يلزم 10 أيام عمل مسجلة على الأقل — المتاح ' + dl.length);
    else {
      var avg = mean(dq), P = periodOf(), inP = dl.filter(function (d) { return d >= P[0] && d <= P[1]; }), lowD = inP.filter(function (d) { return allDays[d] < avg * 0.5; });
      if (lowD.length) recs.push({ lv: 'w', t: 'أيام إنتاجها منخفض في الفترة المختارة', why: 'أقل من نصف المتوسط اليومي العام (' + fmt(avg) + ' قطعة).', ev: lowD.slice(0, 8).map(function (d) { return d + ' (' + fmt(allDays[d]) + ')'; }).join('، ') + (lowD.length > 8 ? ' … و' + (lowD.length - 8) + ' أخرى' : '') });
      var wk = {}; dl.forEach(function (d) { var w = new Date(d + 'T12:00:00').getDay(); (wk[w] = wk[w] || []).push(allDays[d]); });
      var wr = Object.keys(wk).filter(function (w) { return wk[w].length >= 3; }).map(function (w) { return { w: +w, avg: mean(wk[w]), n: wk[w].length }; }).sort(function (x, y) { return x.avg - y.avg; });
      if (wr.length >= 2 && wr[0].avg < avg * 0.8) recs.push({ lv: 'w', t: 'أضعف يوم في الأسبوع: ' + WD[wr[0].w], why: 'متوسطه أقل من 80% من المتوسط العام.', ev: f1(wr[0].avg) + ' قطعة/يوم (' + wr[0].n + ' يوم مسجل) مقابل ' + f1(avg) + ' للمتوسط العام. الأعلى: ' + WD[wr[wr.length - 1].w] + ' ' + f1(wr[wr.length - 1].avg) + '.' });
      // هـ) فرصة زيادة: لو بلغ كل يوم عمل الوسيط على الأقل
      var md = median(dq), gain = dq.reduce(function (s, q) { return s + Math.max(0, md - q); }, 0), below = dq.filter(function (q) { return q < md; }).length;
      if (gain > 0) recs.push({ lv: 'i', t: 'فرصة زيادة الإنتاج', why: 'رفع الأيام الأقل من الوسيط إلى مستوى الوسيط يضيف إنتاجاً دون زيادة أيام العمل.', ev: 'الوسيط اليومي ' + fmt(md) + ' قطعة؛ ' + below + ' يوماً دونه؛ المكسب المحتمل ≈ ' + fmt(gain) + ' قطعة (' + f1(gain / dq.reduce(function (s, q) { return s + q; }, 0) * 100) + '% من إجمالي الإنتاج المسجل).' });
      // و) الهدف
      var tg = Number(A.target), PM = metrics(P[0], P[1], f);
      if (tg > 0) { if (PM.qty > 0 && PM.workdays > 0) { var need = tg / PM.qty - 1; recs.push({ lv: need > 0 ? 'w' : 'i', t: 'الهدف الإنتاجي ' + fmt(tg) + ' قطعة', why: need > 0 ? 'لبلوغ الهدف بنفس عدد أيام العمل يلزم رفع المتوسط اليومي.' : 'الهدف محقَّق بالفعل في الفترة المختارة.', ev: 'المنجز ' + fmt(PM.qty) + ' قطعة في ' + PM.workdays + ' يوم عمل (متوسط ' + fmt(PM.avgDaily) + '/يوم)' + (need > 0 ? ' ← المطلوب ' + fmt(tg / PM.workdays) + '/يوم (+' + f1(need * 100) + '%).' : '.') }); } else gaps.push('الهدف الإنتاجي: لا يوجد إنتاج في الفترة المختارة لحساب نسبة التحسن'); }
    }
    // ز) موديلات قاربت الاكتمال ولا إنتاج لها منذ أسبوع / مقفولة ولم تُنقل
    var stalled = [], stuck = [];
    modelsAll().forEach(function (m) {
      if (m.done || !passModel(m, f)) return; var e; try { e = C.evalFresh(m); } catch (x) { return; }
      var p = I.by[nm(m.code)], idle = p && p.last ? dnum(td) - dnum(p.last) : null;
      if (e.closed && m.reopen) stuck.push(m.code + ' (مقفول وفي وضع التعديل)');
      else if (e.ind && e.ind.pct >= 0.9 && e.ind.pct < 0.999 && idle != null && idle >= 7) stalled.push(m.code + ': ' + Math.round(e.ind.pct * 100) + '% بلا إنتاج منذ ' + idle + ' يوم');
    });
    if (stalled.length || stuck.length) recs.push({ lv: 'w', t: 'تأخر في إغلاق الموديلات', why: 'موديلات شبه مكتملة متوقفة، أو مقفولة لكنها لم تُنقل لـ«موديلات مكتمله».', ev: stalled.concat(stuck).join('؛ ') });
    return { recs: recs, gaps: gaps };
  }
  EXT._recommend = recommend;

  /* ------------------------------------------------------------------
     7) رسوم بيانية خفيفة (SVG مضمّن — بلا مكتبات خارجية)
     ------------------------------------------------------------------ */
  var PAL = ['#1f6fb5', '#ef8a17', '#2e7d32', '#8e24aa', '#c62828', '#00838f'];
  function svgBars(items, o) {
    o = o || {}; var W = 640, H = 210, pl = 38, pb = 34, pt = 12, n = items.length; if (!n) return '<p class="mut">لا توجد بيانات للرسم.</p>';
    var mx = Math.max.apply(0, items.map(function (x) { return x.v; })) || 1, bw = (W - pl - 8) / n, ih = H - pb - pt, step = Math.ceil(n / 16), g = '';
    for (var t = 0; t <= 4; t++) { var yy = pt + ih - ih * t / 4; g += '<line x1="' + pl + '" x2="' + (W - 6) + '" y1="' + yy + '" y2="' + yy + '" stroke="var(--line)" stroke-width="1"/><text x="' + (pl - 4) + '" y="' + (yy + 4) + '" font-size="10" text-anchor="end" fill="var(--mut)">' + fmt(mx * t / 4) + '</text>'; }
    items.forEach(function (it, i) {
      var h = ih * it.v / mx, x = pl + i * bw + bw * 0.15;
      g += '<rect x="' + x + '" y="' + (pt + ih - h) + '" width="' + bw * 0.7 + '" height="' + Math.max(0, h) + '" rx="2" fill="' + (it.c || o.color || PAL[0]) + '"><title>' + esc(it.l) + ': ' + fmt(it.v) + '</title></rect>';
      if (i % step === 0) g += '<text x="' + (x + bw * 0.35) + '" y="' + (H - pb + 14) + '" font-size="10" text-anchor="middle" fill="var(--mut)">' + esc(it.s || it.l) + '</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;max-height:260px" role="img" aria-label="' + esc(o.label || 'رسم بياني') + '">' + g + '</svg>';
  }
  function svgLine(pts, o) {
    o = o || {}; var W = 640, H = 200, pl = 44, pb = 26, pt = 12, n = pts.length; if (n < 2) return '<p class="mut">لا توجد بيانات كافية للخط.</p>';
    var mx = Math.max.apply(0, pts.map(function (x) { return x.v; })) || 1, iw = W - pl - 10, ih = H - pb - pt, g = '';
    for (var t = 0; t <= 4; t++) { var yy = pt + ih - ih * t / 4; g += '<line x1="' + pl + '" x2="' + (W - 8) + '" y1="' + yy + '" y2="' + yy + '" stroke="var(--line)"/><text x="' + (pl - 4) + '" y="' + (yy + 4) + '" font-size="10" text-anchor="end" fill="var(--mut)">' + fmt(mx * t / 4) + '</text>'; }
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + (pl + iw * i / (n - 1)).toFixed(1) + ' ' + (pt + ih - ih * p.v / mx).toFixed(1); }).join(' ');
    g += '<path d="' + d + '" fill="none" stroke="' + (o.color || PAL[2]) + '" stroke-width="2.5"/>';
    var step = Math.ceil(n / 10); pts.forEach(function (p, i) { if (i % step === 0) g += '<text x="' + (pl + iw * i / (n - 1)) + '" y="' + (H - 8) + '" font-size="10" text-anchor="middle" fill="var(--mut)">' + esc(p.s || p.l) + '</text>'; });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;max-height:240px" role="img" aria-label="' + esc(o.label || 'خط بياني') + '">' + g + '</svg>';
  }
  function svgGroup(labels, series) {
    var W = 640, H = 230, pl = 44, pb = 32, pt = 14, n = labels.length, ns = series.length, ih = H - pb - pt, g = '';
    var mx = Math.max.apply(0, series.map(function (s) { return Math.max.apply(0, s.vals); })) || 1, gw = (W - pl - 8) / n;
    for (var t = 0; t <= 4; t++) { var yy = pt + ih - ih * t / 4; g += '<line x1="' + pl + '" x2="' + (W - 6) + '" y1="' + yy + '" y2="' + yy + '" stroke="var(--line)"/><text x="' + (pl - 4) + '" y="' + (yy + 4) + '" font-size="10" text-anchor="end" fill="var(--mut)">' + fmt(mx * t / 4) + '</text>'; }
    labels.forEach(function (lb, i) {
      series.forEach(function (s, j) { var bw = gw * 0.8 / ns, h = ih * s.vals[i] / mx; g += '<rect x="' + (pl + i * gw + gw * 0.1 + j * bw) + '" y="' + (pt + ih - h) + '" width="' + bw * 0.92 + '" height="' + h + '" fill="' + PAL[j % PAL.length] + '"><title>' + esc(s.name) + ' — ' + esc(lb) + ': ' + fmt(s.vals[i]) + '</title></rect>'; });
      g += '<text x="' + (pl + i * gw + gw / 2) + '" y="' + (H - 12) + '" font-size="10" text-anchor="middle" fill="var(--mut)">' + esc(lb) + '</text>';
    });
    var lg = series.map(function (s, j) { return '<span style="margin-inline-end:12px"><i style="display:inline-block;width:11px;height:11px;border-radius:3px;background:' + PAL[j % PAL.length] + ';margin-inline-end:4px"></i>' + esc(s.name) + '</span>'; }).join('');
    return '<div class="mut" style="margin-bottom:4px">' + lg + '</div><svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto;max-height:280px" role="img" aria-label="مقارنة">' + g + '</svg>';
  }
  function dlt(a, b, inv, unit) {      // فرق وقيمة نسبية بين قيمتين (inv=true: الأقل أفضل مثل المدة)
    if (a == null || b == null) return '<span class="mut">—</span>';
    var d = b - a, pct = a ? d / a * 100 : null, good = d === 0 ? null : (inv ? d < 0 : d > 0);
    var col = good === null ? 'var(--mut)' : good ? 'var(--ok)' : 'var(--bad)', ar = d > 0 ? '▲' : d < 0 ? '▼' : '＝';
    return '<span style="color:' + col + ';font-weight:700;white-space:nowrap">' + ar + ' ' + (d > 0 ? '+' : '') + f1(d) + (unit || '') + (pct == null ? '' : ' (' + (pct > 0 ? '+' : '') + f1(pct) + '%)') + '</span>';
  }
  var kpi = function (l, v, s) { return '<div class="kpi">' + esc(l) + '<b>' + v + '</b>' + (s ? '<small style="opacity:.75">' + s + '</small>' : '') + '</div>'; };
  var val = function (v, u) { return v == null ? '—' : f1(v) + (u || ''); };

  /* ------------------------------------------------------------------
     8) واجهة تبويب «التحليلات والإنتاج»
     ------------------------------------------------------------------ */
  function initState() {
    if (A.year) return; var d = new Date(), ys = dataYears();
    A.year = d.getFullYear(); A.month = d.getMonth() + 1;
    var pm = d.getMonth() === 0 ? { y: d.getFullYear() - 1, m: 12 } : { y: d.getFullYear(), m: d.getMonth() };
    A.cmp = [{ y: pm.y, m: pm.m }, { y: d.getFullYear(), m: d.getMonth() + 1 }];
    A.years = ys.slice(-2);
  }
  var sel = function (id, f, opts, cur, extra) { return '<select id="' + id + '" data-xf="' + f + '" data-keep="1" ' + (extra || '') + '>' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; };
  function monthOpts() { return MON.map(function (n, i) { return [i + 1, n]; }); }
  function yearOpts() { return dataYears().map(function (y) { return [y, y]; }); }
  function filterBar() {
    return '<span class="mut">نوع الموديل:</span>' + sel('xa-kind', 'kind', [['', 'الكل'], ['set', 'ترنج'], ['shirt', 'تيشرت'], ['pants', 'بنطلون'], ['other', 'أخرى']], A.kind)
      + '<span class="mut">حالة الموديل:</span>' + sel('xa-status', 'status', [['', 'الكل'], ['open', 'قيد العمل'], ['done', 'مكتمل']], A.status);
  }
  function periodBar() {
    return '<label><input type="checkbox" data-xf="useRange" data-keep="1" id="xa-ur" ' + (A.useRange ? 'checked' : '') + '> فترة من تاريخ إلى تاريخ</label>'
      + (A.useRange ? '<input type="date" id="xa-from" data-xf="from" data-keep="1" value="' + esc(A.from) + '"><input type="date" id="xa-to" data-xf="to" data-keep="1" value="' + esc(A.to) + '">'
        : sel('xa-month', 'month', monthOpts(), A.month) + sel('xa-year', 'year', yearOpts(), A.year));
  }
  EXT.vAna = function () {
    if (!C) return ''; initState();
    var seg = [['month', 'التحليل الشهري'], ['cmp', 'مقارنة فترات'], ['year', 'السنوي والمقارنة'], ['recs', 'التوصيات الذكية']].map(function (v) { return '<button data-xa="view" data-v="' + v[0] + '" class="' + (A.view === v[0] ? 'on' : '') + '">' + v[1] + '</button>'; }).join('');
    var h = '<div class="bar" data-keep="1"><b>الموسم: ' + esc(C.seasonName()) + '</b><span class="seg">' + seg + '</span>' + filterBar() + '</div>';
    if (!C.S.loaded.models || !C.S.loaded.summary) return h + '<p class="mut">جارٍ تحميل البيانات…</p>';
    if (!ix().all.length) return h + '<p class="mut">لا توجد بيانات إنتاج مسجلة في هذا الموسم بعد — تظهر التحليلات تلقائياً عند وجود صفوف في «الملخص الشهري».</p>';
    var f = { kind: A.kind, status: A.status };
    return h + (A.view === 'cmp' ? vCmp(f) : A.view === 'year' ? vYear(f) : A.view === 'recs' ? vRecs(f) : vMonth(f)) + '<p class="mut" style="margin-top:14px;font-size:12px">كل الأرقام محسوبة من «الملخص الشهري» (الإنتاج الفعلي) ودورات القص المسجلة لكل موديل في موسم «' + esc(C.seasonName()) + '» فقط. المدة بالأيام تشمل يوم البداية.</p>';
  };
  function vMonth(f) {
    var P = periodOf(), M = metrics(P[0], P[1], f), h = '<div class="bar" data-keep="1">' + periodBar() + '<span class="mut">الفترة: ' + P[0] + ' → ' + P[1] + '</span></div>';
    if (!M.qty && !M.started && !M.completed) return h + '<p class="mut">لا يوجد إنتاج ولا موديلات في هذه الفترة والفلاتر المختارة.</p>';
    h += '<div class="kpis">' + kpi('موديلات بدأ العمل عليها', M.started) + kpi('الموديلات المكتملة', M.completed) + kpi('قيد العمل', M.inProgress) + kpi('إجمالي كميات القص', fmt(M.qty))
      + kpi('متوسط مدة قص الموديل', val(M.avgDur, ' يوم'), M.completed ? 'من ' + M.completedCycles + ' دورة' : 'لا دورات مغلقة') + kpi('أيام العمل', M.workdays) + kpi('متوسط الإنتاج اليومي', M.avgDaily == null ? '—' : fmt(M.avgDaily))
      + kpi('موديلات منجزة/يوم عمل', val(M.perDay)) + kpi('نسبة الإنجاز', M.rate == null ? '—' : f1(M.rate * 100) + '%', M.rate == null ? '' : M.completed + ' من ' + (M.completed && M.rate ? Math.round(M.completed / M.rate) : 0) + ' موديل نشط') + '</div>';
    h += '<div class="chart"><b>أعلى يوم إنتاجاً:</b> ' + (M.best ? esc(M.best) + ' — ' + fmt(M.bestQ) + ' قطعة' : '—') + ' &nbsp;|&nbsp; <b>أقل يوم إنتاجاً (بين أيام العمل):</b> ' + (M.worst ? esc(M.worst) + ' — ' + fmt(M.worstQ) + ' قطعة' : '—') + '</div>';
    if (M.series.length) {
      h += '<div class="charts2"><div class="chart"><h2>الإنتاج اليومي</h2>' + svgBars(M.series.map(function (s) { return { l: s.d, s: s.d.slice(8), v: s.q }; }), { label: 'الإنتاج اليومي' }) + '</div>'
        + '<div class="chart"><h2>تطور الإنتاج التراكمي خلال الفترة</h2>' + svgLine(M.series.map(function (s) { return { l: s.d, s: s.d.slice(8), v: s.cum }; }), { label: 'الإنتاج التراكمي' }) + '</div></div>';
    } else h += '<p class="mut">الفترة أطول من 400 يوم — عُرضت المؤشرات دون الرسم اليومي.</p>';
    var ks = Object.keys(M.byKind); if (ks.length) {
      h += '<h2>مقارنة أنواع الموديلات (الإنتاج والمدة)</h2><div class="grid" style="max-height:none"><table><thead><tr><th>النوع</th><th>الكمية</th><th>الموديلات النشطة</th><th>المكتملة</th><th>متوسط المدة (يوم)</th></tr></thead><tbody>'
        + ks.map(function (k) { var o = M.byKind[k]; return '<tr><td><b>' + esc(KIND[k] || k) + '</b></td><td>' + fmt(o.qty) + '</td><td>' + o.nActive + '</td><td>' + o.comp + '</td><td>' + val(o.avgDur) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }
    h += '<h2>الموديلات التي تأخر إنجازها</h2>';
    if (!M.delay.ok) h += '<p class="mut">بيانات غير كافية: يلزم 5 دورات قص مغلقة على الأقل لتحديد «التأخر» (المتاح ' + M.delay.n + ').</p>';
    else if (!M.late.length) h += '<p class="mut">لا توجد موديلات متأخرة في هذه الفترة (الحد: ' + f1(M.delay.thr) + ' يوم = 1.5× الوسيط ' + f1(M.delay.med) + ').</p>';
    else h += '<div class="grid" style="max-height:none"><table><thead><tr><th>الموديل</th><th>النوع</th><th>بداية</th><th>نهاية</th><th>المدة</th><th>الزيادة عن الحد</th></tr></thead><tbody>' + M.late.sort(function (a, b) { return b.days - a.days; }).map(function (c) { return '<tr><td><b>' + esc(c.code) + '</b></td><td>' + esc(KIND[c.kind]) + '</td><td>' + c.start + '</td><td>' + (c.end || 'قيد العمل') + '</td><td>' + c.days + ' يوم</td><td class="bd">+' + f1(c.days - M.delay.thr) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    h += '<details><summary>جدول الإنتاج اليومي</summary><div class="grid" style="max-height:50vh"><table><thead><tr><th>التاريخ</th><th>الكمية</th><th>موديلات أُغلقت</th></tr></thead><tbody>' + M.series.filter(function (s) { return s.q || s.comp; }).map(function (s) { return '<tr><td>' + s.d + '</td><td>' + fmt(s.q) + '</td><td>' + s.comp + '</td></tr>'; }).join('') + '</tbody></table></div></details>';
    return h;
  }
  function vCmp(f) {
    var rows = A.cmp.map(function (p, i) {
      return '<div class="xr">' + sel('xa-cm' + i, 'cmpm:' + i, monthOpts(), p.m) + sel('xa-cy' + i, 'cmpy:' + i, yearOpts(), p.y) + (A.cmp.length > 2 ? '<button class="b g" data-xa="cmpdel" data-i="' + i + '">✕</button>' : '') + '</div>';
    }).join('');
    var h = '<div class="chart" data-keep="1"><b>اختر الفترات للمقارنة (أي شهر وأي سنة — ليست بالضرورة متتالية):</b>' + rows + (A.cmp.length < 6 ? '<button class="b g" data-xa="cmpadd">＋ إضافة فترة</button>' : '') + '</div>';
    var Ms = A.cmp.map(function (p) { var r = monthRange(p.y, p.m); return { p: p, lb: MON[p.m - 1] + ' ' + p.y, m: metrics(r[0], r[1], f) }; });
    if (Ms.every(function (x) { return !x.m.qty && !x.m.completed; })) return h + '<p class="mut">لا توجد بيانات في الفترات المختارة.</p>';
    var base = Ms[0], defs = [['إجمالي الإنتاج (قطعة)', 'qty', false, fmt], ['الموديلات المكتملة', 'completed', false], ['الموديلات التي بدأت', 'started', false], ['متوسط مدة القص (يوم)', 'avgDur', true], ['الإنتاج اليومي (متوسط)', 'avgDaily', false], ['أيام العمل', 'workdays', false], ['كفاءة الإنجاز (%)', 'rate', false]];
    var cell = function (k, v) { return v == null ? '—' : k === 'rate' ? f1(v * 100) + '%' : k === 'qty' ? fmt(v) : f1(v); };
    h += '<div class="grid" style="max-height:none"><table><thead><tr><th>المؤشر</th>' + Ms.map(function (x) { return '<th>' + esc(x.lb) + '</th>'; }).join('') + Ms.slice(1).map(function (x) { return '<th>الفرق: ' + esc(x.lb) + ' ↔ ' + esc(base.lb) + '</th>'; }).join('') + '</tr></thead><tbody>'
      + defs.map(function (d) {
        var k = d[1], bv = base.m[k];
        return '<tr><td><b>' + d[0] + '</b></td>' + Ms.map(function (x) { return '<td>' + cell(k, x.m[k]) + '</td>'; }).join('') + Ms.slice(1).map(function (x) { return '<td>' + (k === 'rate' ? dlt(bv == null ? null : bv * 100, x.m[k] == null ? null : x.m[k] * 100, d[2], ' نقطة') : dlt(bv, x.m[k], d[2])) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
    h += '<div class="chart"><h2>الإنتاج حسب الفترة</h2>' + svgBars(Ms.map(function (x, i) { return { l: x.lb, v: x.m.qty, c: PAL[i % PAL.length] }; }), { label: 'مقارنة الإنتاج' }) + '</div>';
    var kinds = uniq([].concat.apply([], Ms.map(function (x) { return Object.keys(x.m.byKind); })));
    if (kinds.length && Ms.length >= 2) {
      var last = Ms[Ms.length - 1], rk = kinds.map(function (k) { var a = (base.m.byKind[k] || {}).qty || 0, b = (last.m.byKind[k] || {}).qty || 0; return { k: k, a: a, b: b, d: b - a, pct: a ? (b - a) / a * 100 : null }; });
      var up = rk.slice().sort(function (x, y) { return y.d - x.d; })[0], dn = rk.slice().sort(function (x, y) { return x.d - y.d; })[0];
      h += '<h2>تغيّر الأنواع (' + esc(last.lb) + ' مقابل ' + esc(base.lb) + ')</h2><div class="grid" style="max-height:none"><table><thead><tr><th>النوع</th>' + Ms.map(function (x) { return '<th>' + esc(x.lb) + '</th>'; }).join('') + '<th>الفرق</th><th>متوسط المدة (قبل ← بعد)</th></tr></thead><tbody>'
        + rk.map(function (r) { return '<tr><td><b>' + esc(KIND[r.k] || r.k) + '</b></td>' + Ms.map(function (x) { return '<td>' + fmt((x.m.byKind[r.k] || {}).qty || 0) + '</td>'; }).join('') + '<td>' + dlt(r.a, r.b) + '</td><td>' + val((base.m.byKind[r.k] || {}).avgDur) + ' ← ' + val((last.m.byKind[r.k] || {}).avgDur) + '</td></tr>'; }).join('') + '</tbody></table></div>'
        + (up.d > 0 ? '<p>🔼 <b>أكثر الأنواع تحسناً:</b> ' + esc(KIND[up.k]) + ' (' + (up.d > 0 ? '+' : '') + fmt(up.d) + ' قطعة)</p>' : '') + (dn.d < 0 ? '<p>🔽 <b>أكثر الأنواع تراجعاً:</b> ' + esc(KIND[dn.k]) + ' (' + fmt(dn.d) + ' قطعة)</p>' : '');
    }
    return h;
  }
  function vYear(f) {
    var ys = dataYears(), chips = '<div class="chips" data-keep="1"><span class="mut">السنوات للمقارنة:</span>' + ys.map(function (y) { return '<button class="chip' + (A.years.indexOf(y) >= 0 ? ' on' : '') + '" data-xa="yr" data-y="' + y + '">' + y + '</button>'; }).join('') + '</div>';
    var sy = A.years.slice().sort(), h = chips; if (!sy.length) return h + '<p class="mut">اختر سنة واحدة على الأقل.</p>';
    var Y = sy.map(function (y) { return yearMetrics(y, f); });
    h += '<div class="grid" style="max-height:none"><table><thead><tr><th>المؤشر</th>' + Y.map(function (y) { return '<th>' + y.y + '</th>'; }).join('') + (Y.length > 1 ? '<th>التغيّر (' + Y[Y.length - 1].y + ' مقابل ' + Y[0].y + ')</th>' : '') + '</tr></thead><tbody>';
    [['إجمالي الإنتاج السنوي', function (y) { return y.tot.qty; }, false, 1], ['الموديلات المكتملة', function (y) { return y.tot.completed; }, false], ['إجمالي الكميات المقصوصة', function (y) { return y.tot.qty; }, false, 1], ['متوسط زمن تنفيذ الموديل (يوم)', function (y) { return y.tot.avgDur; }, true], ['متوسط الإنتاج اليومي', function (y) { return y.tot.avgDaily; }, false], ['أيام العمل', function (y) { return y.tot.workdays; }, false]].forEach(function (r) {
      h += '<tr><td><b>' + r[0] + '</b></td>' + Y.map(function (y) { var v = r[1](y); return '<td>' + (v == null ? '—' : r[3] ? fmt(v) : f1(v)) + '</td>'; }).join('') + (Y.length > 1 ? '<td>' + dlt(r[1](Y[0]), r[1](Y[Y.length - 1]), r[2]) + '</td>' : '') + '</tr>';
    });
    h += '<tr><td><b>أفضل شهر إنتاجاً</b></td>' + Y.map(function (y) { return '<td>' + (y.best ? MON[y.best.i] + ' (' + fmt(y.best.q) + ')' : '—') + '</td>'; }).join('') + (Y.length > 1 ? '<td></td>' : '') + '</tr>'
      + '<tr><td><b>أقل شهر إنتاجاً (بين الأشهر ذات الإنتاج)</b></td>' + Y.map(function (y) { return '<td>' + (y.worst ? MON[y.worst.i] + ' (' + fmt(y.worst.q) + ')' : '—') + '</td>'; }).join('') + (Y.length > 1 ? '<td></td>' : '') + '</tr>'
      + '<tr><td><b>فترات الارتفاع (≥120% من متوسط أشهر السنة)</b></td>' + Y.map(function (y) { return '<td>' + (y.high.length ? y.high.map(function (x) { return MON[x.i]; }).join('، ') : '—') + '</td>'; }).join('') + (Y.length > 1 ? '<td></td>' : '') + '</tr>'
      + '<tr><td><b>فترات الانخفاض (≤80% من متوسط أشهر السنة)</b></td>' + Y.map(function (y) { return '<td>' + (y.low.length ? y.low.map(function (x) { return MON[x.i]; }).join('، ') : '—') + '</td>'; }).join('') + (Y.length > 1 ? '<td></td>' : '') + '</tr></tbody></table></div>';
    h += '<div class="chart"><h2>الإنتاج الشهري لكل سنة</h2>' + svgGroup(MON.map(function (n) { return n.slice(0, 4); }), Y.map(function (y) { return { name: String(y.y), vals: y.months.map(function (m) { return m.qty; }) }; })) + '</div>';
    h += '<h2>مقارنة كل شهر بنظيره</h2><div class="grid" style="max-height:none"><table><thead><tr><th>الشهر</th>' + Y.map(function (y) { return '<th>' + y.y + '</th>'; }).join('') + (Y.length > 1 ? '<th>التغيّر (' + Y[Y.length - 1].y + ' مقابل ' + Y[0].y + ')</th>' : '') + '</tr></thead><tbody>'
      + MON.map(function (n, i) { return '<tr><td><b>' + n + '</b></td>' + Y.map(function (y) { return '<td>' + (y.months[i].qty ? fmt(y.months[i].qty) : '—') + '</td>'; }).join('') + (Y.length > 1 ? '<td>' + (Y[0].months[i].qty || Y[Y.length - 1].months[i].qty ? dlt(Y[0].months[i].qty, Y[Y.length - 1].months[i].qty) : '<span class="mut">—</span>') + '</td>' : '') + '</tr>'; }).join('') + '</tbody></table></div>';
    if (Y.length === 1) h += '<p class="mut">اختر سنة ثانية لعرض معدل التحسن أو التراجع السنوي.</p>';
    return h;
  }
  function vRecs(f) {
    var R = recommend(f), h = '<div class="bar" data-keep="1">' + periodBar() + '<span class="mut">هدف إنتاجي للفترة (قطعة):</span><input type="number" id="xa-target" data-xf="target" data-keep="1" min="0" value="' + esc(A.target) + '" style="width:110px"></div>';
    h += '<p class="mut">توصيات مبنية فقط على أرقام الإنتاج المسجلة؛ لا تُذكر أسباب غير مدعومة بالبيانات.</p>';
    h += R.recs.length ? R.recs.map(function (r) { return '<div class="rec ' + r.lv + '"><b>' + (r.lv === 'w' ? '⚠ ' : 'ℹ ') + esc(r.t) + '</b><small>السبب: ' + esc(r.why) + '</small><small>الدليل: ' + esc(r.ev) + '</small></div>'; }).join('') : '<p class="mut">لا توجد توصيات يمكن دعمها بالبيانات الحالية.</p>';
    if (R.gaps.length) h += '<h2>بيانات غير كافية لهذه التوصيات</h2><ul>' + R.gaps.map(function (g) { return '<li class="mut">' + esc(g) + '</li>'; }).join('') + '</ul>';
    return h;
  }
  document.addEventListener('click', function (ev) {
    if (!C) return; var t = ev.target.closest && ev.target.closest('[data-xa]'); if (!t) return; var a = t.dataset.xa;
    if (a === 'view') { A.view = t.dataset.v; C.render(); }
    else if (a === 'cmpadd') { var l = A.cmp[A.cmp.length - 1]; A.cmp.push({ y: l.y, m: l.m }); C.render(); }
    else if (a === 'cmpdel') { A.cmp.splice(+t.dataset.i, 1); C.render(); }
    else if (a === 'yr') { var y = +t.dataset.y, i = A.years.indexOf(y); if (i >= 0) A.years.splice(i, 1); else A.years.push(y); C.render(); }
  });
  document.addEventListener('change', function (ev) {
    if (!C) return; var t = ev.target; if (!t.dataset || !t.dataset.xf) return; var f = t.dataset.xf;
    if (f.indexOf('cmpm:') === 0) A.cmp[+f.split(':')[1]].m = +t.value; else if (f.indexOf('cmpy:') === 0) A.cmp[+f.split(':')[1]].y = +t.value;
    else if (f === 'useRange') { A.useRange = t.checked; if (t.checked && !A.from) { var r = monthRange(A.year, A.month); A.from = r[0]; A.to = r[1]; } }
    else if (f === 'year' || f === 'month') A[f] = +t.value; else A[f] = t.value;
    C.render();
  });

  /* ------------------------------------------------------------------
     9) تحسينات تبويب «موديلات مكتمله»
     ------------------------------------------------------------------ */
  function lastStat(m) { var cs = cyclesOf(m).map(function (c) { return cycleStats(m, c); }).filter(Boolean); return { all: cs, last: cs[cs.length - 1] || null }; }
  EXT.doneHead = function () { return '<th>الصورة</th><th>صورة إذن الموديل</th>'; };
  EXT.doneHead2 = function () { return '<th>بداية القص</th><th>نهاية القص</th><th>المدة</th><th>الدورات</th><th>السرعة</th>'; };
  EXT.doneCells = function (m) {
    var s = lastStat(m), l = s.last, di = delayInfo({}), tag = '<span class="mut">—</span>';
    if (l && !l.open && di.ok) tag = l.days <= di.med * 0.7 ? '<span class="lv l">سريع</span>' : l.days > di.thr ? '<span class="lv c">بطيء</span>' : '<span class="lv m">معتاد</span>';
    return '<td>' + (l ? esc(l.start) + (l.startAt ? ' <span class="mut">' + fdt(l.startAt).slice(11) + '</span>' : '') : '—') + '</td><td>' + (l && l.endAt ? fdt(l.endAt) : '—') + '</td><td>' + (l ? l.days + ' يوم' + (s.all.length > 1 ? ' <span class="mut">(آخر دورة)</span>' : '') + '<br><span class="mut">' + l.wd + ' يوم عمل</span>' : '—') + '</td><td>' + s.all.length + '</td><td>' + tag + '</td>';
  };
  EXT.doneInsights = function (done) {      // done: كل الموديلات المكتملة (قبل البحث) — مع الكمية المنفذة
    if (!C || !done.length) return '';
    var di = delayInfo({}), rows = done.map(function (m) { var s = lastStat(m); return { m: m, l: s.last, n: s.all.length }; }).filter(function (x) { return x.l && !x.l.open; });
    var durs = rows.map(function (x) { return x.l.days; }), totQ = done.reduce(function (s, m) { return s + (m._e ? m._e.fin : 0); }, 0);
    var fast = rows.slice().sort(function (a, b) { return a.l.days - b.l.days; })[0], slow = rows.slice().sort(function (a, b) { return b.l.days - a.l.days; })[0];
    var allM = C.S.models.length, rate = allM ? done.length / allM * 100 : null;
    var kd = {}; rows.forEach(function (x) { (kd[x.m.kind || 'other'] = kd[x.m.kind || 'other'] || []).push(x.l.days); });
    var kb = Object.keys(kd).map(function (k) { return { k: k, avg: mean(kd[k]), n: kd[k].length }; }).sort(function (a, b) { return a.avg - b.avg; }), mxv = Math.max.apply(0, kb.map(function (x) { return x.avg; })) || 1;
    var h = '<div class="kpis">' + kpi('متوسط مدة التنفيذ', durs.length ? f1(mean(durs)) + ' يوم' : '—', durs.length ? 'من ' + durs.length + ' موديل' : '') + kpi('إجمالي الكميات المنفذة', fmt(totQ)) + kpi('معدل الإنجاز', rate == null ? '—' : f1(rate) + '%', done.length + ' من ' + allM + ' موديل')
      + kpi('الأسرع', fast ? esc(fast.m.code) : '—', fast ? fast.l.days + ' يوم' : '') + kpi('الأبطأ', slow ? esc(slow.m.code) : '—', slow ? slow.l.days + ' يوم' : '') + '</div>';
    h += '<div class="chart"><b>مؤشر السرعة:</b> ' + (di.ok ? 'سريع ≤ ' + f1(di.med * 0.7) + ' يوم — معتاد حتى ' + f1(di.thr) + ' يوم — بطيء أكثر من ذلك (الوسيط ' + f1(di.med) + ' يوم من ' + di.n + ' دورة مغلقة).' : 'غير متاح بعد: يلزم 5 دورات قص مغلقة على الأقل (المتاح ' + di.n + ').');
    if (kb.length) h += '<div style="margin-top:6px"><b>متوسط زمن التنفيذ حسب النوع:</b>' + kb.map(function (x) { return '<div class="crow"><div>' + esc(KIND[x.k] || x.k) + ' (' + x.n + ')</div><div class="t"><i style="display:block;height:100%;border-radius:8px;background:var(--teal);width:' + Math.round(x.avg / mxv * 100) + '%"></i></div><div>' + f1(x.avg) + ' يوم</div></div>'; }).join('') + '</div>';
    return h + '</div>';
  };
})();
