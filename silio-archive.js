/* =====================================================================
   silio-archive.js — تبويب «الأرشيف»: أرشفة سنوية + التخزين السحابي (Supabase Storage ZIP متدفق) + معاينة واستعادة + تصدير Excel
   إضافة مستقلة بنفس نمط silio-prod.js: لا تغيّر أي جدول قائم ولا أي مسار حفظ للإنتاج اليومي.
   • القراءة من جداول archive_* (محمية بـ RLS) • الكتابة فقط عبر دوال الخادم (RPC) ودالة Edge «drive-archive».
   • لا أسرار هنا: الوصول لحاوية archive-backups الخاصة يتم حصراً على الخادم بمفتاح الخدمة.
   • لا توجد أي تقارير أو إحصاءات أو ترتيب لإنتاج العمّال: كل التجميعات حسب الشهر/النوع/الموديل فقط.
   ===================================================================== */
(function () {
  'use strict';
  var C = null, A = window.SILIO_ARCH = {};
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmt = function (n) { return (Math.round(Number(n) || 0)).toLocaleString('en-US'); };
  var MON = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var KIND = { set: 'ترنج', shirt: 'تيشرت', pants: 'بنطلون', other: 'أخرى' };
  var TBL_AR = { summary: 'الإنتاج (الملخص الشهري)', models: 'الموديلات', log: 'سجل الترحيل', daily: 'الإنتاج اليومي', settings: 'الإعدادات' };
  var TBL_SHORT = { summary: 'الإنتاج', models: 'الموديلات', log: 'الترحيل', daily: 'اليومي', settings: 'الإعدادات' };
  var ALL_TBLS = ['summary', 'models', 'log', 'daily', 'settings'];
  var PAL = function (i) { return 'hsl(' + ((i * 67 + 210) % 360) + ',55%,48%)'; };
  var sb = function () { return window.sb || null; };
  var nm = function (s) { return String(s == null ? '' : s).replace(/ {2,}/g, ' ').trim().toLowerCase(); };
  var dt = function (s) { if (!s) return '—'; var d = new Date(s); return isNaN(d) ? '—' : d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }); };
  var mb = function (n) { n = Number(n) || 0; return n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KB' : n + ' B'; };
  var sumQ = function (d) { if (d && d.days && typeof d.days === 'object') { var t = 0; for (var k in d.days) t += Number(d.days[k]) || 0; return t; } return Number(d && d.q) || 0; };
  var isoDate = function (d) { var x = d || new Date(); return x.toISOString().slice(0, 10); };

  var curYear = new Date().getFullYear();
  var AR = {
    inited: false, loading: false, err: '', years: [], cand: null, notifs: [], jobs: [], drive: null, driveErr: '', sugg: {},
    sub: 'home', year: null, rows: {}, rowsLoading: {}, f: { tbl: 'prod', code: '', color: '', story: '', type: '', kind: '', status: '', limit: 200 },
    cmp: [], busy: '', prog: '', zipResult: null,
    zb: {
      open: false, mode: 'year', year: String(curYear), season: 'summer',
      from: curYear + '-01-01', to: isoDate(new Date()), source: 'live',
      tables: { summary: 1, models: 1, log: 1, daily: 1, settings: 1 },
      incUndatedDaily: true, includeImages: true, summary: null, paused: false, busyErr: ''
    },
    rs: {
      list: null, sel: '', selFmt: 'legacy', insp: null, target: 'archive',
      tables: { summary: 1, models: 1, log: 1 }, images: true, confirm: false, text: '', report: null, prevTbl: ''
    },
    xl: { sourceLabel: '', scope: null, counts: null, books: null, bundleBlob: null, err: '' },
    imgUrls: {}, chan: null, tick: null
  };
  A.bind = function (ctx) { C = ctx; bindEvents(); };
  A.ready = function () { return !!C; };
  var isAdm = function () { return C && C.isAdmin(); };
  var redraw = function () { try { C.render(); } catch (e) { console.error(e); } };

  /* ---------- الاتصال بالخادم ---------- */
  async function fn(action, body) {
    if (!sb()) throw new Error('الاتصال بـ Supabase غير مهيّأ');
    var r = await sb().functions.invoke('drive-archive', { body: Object.assign({ action: action }, body || {}) });
    if (r.error) {
      var msg = r.error.message || 'فشل الاتصال بالدالة', code = '';
      try { var j = await r.error.context.json(); msg = j.message || msg; code = j.error || ''; } catch (e) { }
      if (/Failed to send|FunctionsFetchError|not found|404/i.test(msg) && !code) msg = 'دالة drive-archive غير منشورة بعد أو لا يمكن الوصول إليها (تحقّق من نشر الدالة وإعداد Supabase Storage).';
      var er = new Error(msg); er.code = code; throw er;
    }
    return r.data;
  }
  var rpcErr = function (e) {
    var m = String((e && e.message) || e);
    if (/already_archived/.test(m)) return 'هذه السنة مؤرشفة من قبل — لا يمكن تكرار الأرشفة.';
    if (/no_data/.test(m)) return 'لا توجد بيانات مؤرخة في هذه السنة.';
    if (/forbidden|42501|permission/.test(m)) return 'ليست لديك صلاحية لهذه العملية (للمدير فقط).';
    if (/not_found/.test(m)) return 'غير موجود.';
    return m;
  };

  /* ---------- تحميل البيانات ---------- */
  async function load(force) {
    if (!sb() || AR.loading) return; if (AR.inited && !force) return;
    AR.loading = true; AR.err = '';
    if (force) AR.imgUrls = {};
    try {
      var y = await sb().from('archive_years').select('*').order('year', { ascending: false });
      if (y.error) throw y.error;
      AR.years = y.data || [];
      if (isAdm()) {
        var c = await sb().rpc('silio_archive_candidates'); AR.cand = c.error ? [] : (c.data || []);
        var n = await sb().from('archive_notifications').select('*').order('ts', { ascending: false }).limit(30); AR.notifs = n.data || [];
        var j = await sb().from('drive_jobs').select('*').order('created_at', { ascending: false }).limit(40); AR.jobs = j.data || [];
        var k = await sb().from('archive_kv').select('data').eq('key', 'suggest').maybeSingle(); AR.sugg = (k.data && k.data.data) || {};
        loadDrive();
      }
      if (!AR.year || !AR.years.some(function (a) { return a.year === AR.year; })) AR.year = AR.years.length ? AR.years[0].year : null;
      AR.inited = true; subscribe();
    } catch (e) { AR.err = (/relation .* does not exist|archive_years/i.test(String(e.message)) ? 'جداول الأرشيف غير موجودة بعد — شغّل ملفات SQL (07 ثم 08 ثم 10) كما في الدليل.' : rpcErr(e)); AR.inited = true; }
    AR.loading = false; redraw();
  }
  async function loadDrive() {
    try { AR.drive = await fn('status'); AR.driveErr = ''; } catch (e) { AR.drive = null; AR.driveErr = e.message; }
    if (C && C.S.tab === 'arch') redraw();
    startTick();
  }
  async function loadYear(y) {
    if (AR.rows[y] || AR.rowsLoading[y] || !sb()) return; AR.rowsLoading[y] = true;
    try {
      var out = [], from = 0;
      for (; ;) {
        var r = await sb().from('archive_rows').select('tbl,season,id,data').eq('year', y).order('tbl').order('season').order('id').range(from, from + 999);
        if (r.error) throw r.error; out = out.concat(r.data || []); if (!r.data || r.data.length < 1000) break; from += 1000;
      }
      AR.rows[y] = out;
    } catch (e) { C.toast('تعذّر تحميل بيانات السنة: ' + rpcErr(e)); AR.rows[y] = []; }
    AR.rowsLoading[y] = false; redraw();
  }
  function subscribe() {
    if (AR.chan || !sb() || !isAdm()) return;
    try {
      AR.chan = sb().channel('silio-archive')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'archive_notifications' }, function (p) {
          var n = p.new || {}; AR.notifs.unshift(n); C.toast((n.level === 'err' ? '⚠️ ' : n.level === 'ok' ? '✔ ' : 'ℹ️ ') + n.title);
          refreshJobs(); if (C.S.tab === 'arch') redraw();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'archive_years' }, function () { AR.rows = {}; load(true); })
        .subscribe();
    } catch (e) { }
  }
  async function refreshJobs() { try { var j = await sb().from('drive_jobs').select('*').order('created_at', { ascending: false }).limit(40); AR.jobs = j.data || []; var s = await fn('status'); AR.drive = s; } catch (e) { } }
  function startTick() {
    if (AR.tick || !AR.drive || !AR.drive.connected || !AR.drive.schedule || AR.drive.schedule.mode === 'off') return;
    AR.tick = setInterval(async function () { try { var r = await fn('run-due'); if (r && r.ran) { await refreshJobs(); if (C.S.tab === 'arch') redraw(); } } catch (e) { } }, 10 * 60 * 1000);
    setTimeout(function () { fn('run-due').then(function (r) { if (r && r.ran) refreshJobs().then(function () { if (C.S.tab === 'arch') redraw(); }); }).catch(function () { }); }, 4000);
  }

  /* ---------- الحالة المشتقة ---------- */
  function lastBackup(y) { var j = AR.jobs.filter(function (x) { return x.kind === 'backup' && x.status === 'done' && (y == null || x.year === y); })[0]; return j || null; }
  function backupState(y) {
    var j = AR.jobs.filter(function (x) { return x.kind === 'backup' && x.year === y; })[0];
    if (!j) return ['—', 'mut'];
    if (j.status === 'done') return ['✔ تم', 'ok']; if (j.status === 'running' || j.status === 'pending') return ['… جارٍ', 'wn']; return ['✖ فشل', 'bd'];
  }
  function suggestion() {
    if (!isAdm() || !AR.cand) return null;
    var cy = new Date().getFullYear(), py = cy - 1, c = AR.cand.filter(function (x) { return x.year === py; })[0];
    if (!c || c.archived) return null;
    var s = AR.sugg[py]; if (s === 'ignore' || (typeof s === 'number' && s > Date.now())) return null;
    return c;
  }
  function formatScope(sc) {
    if (!sc) return '—';
    if (sc.mode === 'year') return 'سنة ' + sc.year + (sc.source === 'archive' ? ' (أرشيف)' : ' (حيّة)');
    if (sc.mode === 'season') return 'موسم ' + (sc.season === 'winter' ? 'الشتوي' : 'الصيفي') + (sc.year ? ' (' + sc.year + ')' : ' (كل السنوات)');
    if (sc.mode === 'range') return 'من ' + sc.from + ' إلى ' + sc.to;
    return '—';
  }
  function currentZipScope() {
    var z = AR.zb;
    var tbls = ALL_TBLS.filter(function (t) { return !!z.tables[t]; });
    return {
      mode: z.mode,
      year: (z.mode === 'year' || (z.mode === 'season' && z.year !== 'all')) ? Number(z.year) : null,
      season: z.mode === 'season' ? z.season : null,
      from: z.mode === 'range' ? z.from : null,
      to: z.mode === 'range' ? z.to : null,
      source: z.mode === 'year' ? z.source : 'live',
      tables: tbls,
      incUndatedDaily: !!z.incUndatedDaily,
      includeImages: !!z.includeImages
    };
  }

  /* ---------- العرض ---------- */
  var CSS = '<style>.ar-sub{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}.ar-sub button{padding:6px 12px;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;cursor:pointer;font:inherit}.ar-sub button.on{background:var(--nav);color:#fff;border-color:var(--nav)}' +
    '.ar-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px;margin-bottom:12px}.ar-c{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}.ar-c h3{margin:0 0 8px;font-size:14px;color:var(--nav)}' +
    '.ar-t{overflow:auto;border:1px solid var(--line);border-radius:8px;background:var(--card);max-height:60vh}.ar-t table{width:100%}.ar-t th{position:sticky;top:0;background:var(--hd);z-index:1}' +
    '.ar-al{border-radius:8px;padding:10px 14px;margin-bottom:10px;font-weight:700;border:2px solid var(--warn);background:var(--warnbg);color:var(--warn);display:flex;gap:8px;flex-wrap:wrap;align-items:center}.ar-al.k{border-color:var(--ok);background:var(--okbg);color:var(--ok)}.ar-al.r{border-color:var(--bad);background:var(--badbg);color:var(--bad)}' +
    '.ar-ch{display:flex;gap:4px;flex-wrap:wrap}.ar-ch button{padding:3px 10px;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:14px;cursor:pointer;font:inherit}.ar-ch button.on{background:var(--blue);color:#fff;border-color:var(--blue)}' +
    '.ar-cols{display:flex;align-items:flex-end;gap:3px;height:150px;direction:ltr}.ar-col{flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;min-width:0}.ar-col i{display:block;width:100%;border-radius:3px 3px 0 0;min-height:1px;background:var(--blue)}.ar-col span{font-size:10px;color:var(--mut)}.ar-col b{font-size:10px}' +
    '.ar-row{display:grid;grid-template-columns:minmax(90px,150px) 1fr 90px;gap:8px;align-items:center;margin:4px 0;font-size:13px}.ar-tr{height:12px;background:var(--hd);border-radius:8px;overflow:hidden}.ar-tr i{display:block;height:100%;background:var(--teal)}' +
    '.ar-th{width:44px;height:44px;object-fit:cover;border-radius:6px;border:1px solid var(--line);cursor:zoom-in;background:var(--hd)}.ar-nt{padding:6px 8px;border-bottom:1px solid var(--line);font-size:13px}.ar-nt.u{font-weight:700}.ar-nt.err{color:var(--bad)}.ar-nt.ok{color:var(--ok)}' +
    '.ar-f{display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end;margin-bottom:8px}.ar-f label{display:flex;flex-direction:column;font-size:12px;color:var(--mut);gap:2px}.ar-pg{height:10px;background:var(--hd);border-radius:6px;overflow:hidden}.ar-pg i{display:block;height:100%;background:var(--gold)}' +
    '.ar-zchk{display:flex;gap:10px;flex-wrap:wrap;margin:6px 0}.ar-zchk label{display:inline-flex;flex-direction:row;align-items:center;gap:4px;color:var(--ink);font-size:13px}' +
    '@media(max-width:560px){.ar-row{grid-template-columns:80px 1fr 70px}}</style>';

  A.vArch = function () {
    if (!sb()) return CSS + '<p class="mut">الاتصال بـ Supabase غير مهيّأ.</p>';
    if (!AR.inited) { load(); return CSS + '<p class="mut">⏳ جارٍ تحميل الأرشيف…</p>'; }
    if (AR.err) return CSS + '<div class="ar-al r"><span>' + esc(AR.err) + '</span> <button class="b g" data-ar="reload">↻ إعادة المحاولة</button></div>';
    var adm = isAdm(), subs = [['home', '📊 لوحة المتابعة'], ['year', '📁 بيانات سنة'], ['cmp', '⚖️ مقارنة السنوات']];
    if (adm) subs.push(['drive', '☁️ التخزين السحابي والنسخ الاحتياطي'], ['restore', '♻️ الاستعادة']);
    if (subs.every(function (s) { return s[0] !== AR.sub; })) AR.sub = 'home';
    var h = CSS + '<div class="ar-sub">' + subs.map(function (s) { return '<button data-ar="sub" data-v="' + s[0] + '" class="' + (AR.sub === s[0] ? 'on' : '') + '">' + s[1] + '</button>'; }).join('') + '</div>';
    if (adm) h += notifBox() + suggestBox();
    if (!adm) h += '<p class="mut">🔒 عرض فقط — الأرشفة والنسخ الاحتياطي والاستعادة للمدير.</p>';
    if (AR.sub === 'home') h += vHome(adm);
    else if (AR.sub === 'year') h += vYear();
    else if (AR.sub === 'cmp') h += vCmp();
    else if (AR.sub === 'drive' && adm) h += vDrive();
    else if (AR.sub === 'restore' && adm) h += vRestore();
    if (adm && AR.zb.open) h += vZipModal();
    return h;
  };
  A.afterRender = function () {
    try { if (C.S.tab !== 'arch') return; if (isAdm() && !AR.inited) load();
      if (AR.sub === 'year' && AR.year) loadYear(AR.year);
      if (AR.sub === 'cmp') AR.cmp.forEach(loadYear);
      hydrateImgs(); } catch (e) { console.error(e); }
  };

  function notifBox() {
    var un = AR.notifs.filter(function (n) { return !n.read; });
    if (!AR.notifs.length) return '';
    return '<details class="ar-c" style="margin-bottom:10px"' + (un.length ? ' open' : '') + '><summary><b>🔔 تنبيهات الأرشيف</b> ' + (un.length ? '<span class="pill bd">' + un.length + ' جديد</span>' : '<span class="mut">لا جديد</span>') + '</summary>' +
      AR.notifs.slice(0, 8).map(function (n) { return '<div class="ar-nt ' + (n.read ? '' : 'u ') + n.level + '">' + (n.level === 'err' ? '⚠️ ' : n.level === 'ok' ? '✔ ' : 'ℹ️ ') + esc(n.title) + (n.body ? ' — <span class="mut">' + esc(n.body) + '</span>' : '') + ' <span class="mut">(' + dt(n.ts) + ')</span></div>'; }).join('') +
      (un.length ? '<p><button class="b g" data-ar="readall">تعليم الكل كمقروء</button></p>' : '') + '</details>';
  }
  function suggestBox() {
    var c = suggestion(); if (!c) return '';
    return '<div class="ar-al"><span>📌 بدأت سنة جديدة — يُقترح أرشفة سنة <b>' + c.year + '</b> (' + fmt(c.summary) + ' صف إنتاج، إجمالي ' + fmt(c.qty) + '). لن يُنفَّذ شيء ولن تُحذف بيانات إلا بموافقتك.</span>' +
      ' <button class="b" data-ar="mk" data-y="' + c.year + '">أرشفة الآن…</button><button class="b g" data-ar="snooze" data-y="' + c.year + '">ذكّرني بعد أسبوع</button><button class="b g" data-ar="ignore" data-y="' + c.year + '">تجاهل</button></div>';
  }

  function vHome(adm) {
    var ys = AR.years, tq = ys.reduce(function (s, y) { return s + Number((y.totals || {}).qty || 0); }, 0);
    var imgs = ys.reduce(function (s, y) { return s + Number((y.counts || {}).images || 0); }, 0), last = ys.reduce(function (m, y) { return !m || y.created_at > m ? y.created_at : m; }, null);
    var lb = adm ? lastBackup(null) : null, d = AR.drive;
    var h = '<div class="kpis"><div class="kpi">السنوات المؤرشفة<b>' + ys.length + '</b></div><div class="kpi">إجمالي الإنتاج المؤرشف<b>' + fmt(tq) + '</b></div><div class="kpi">الصور المحفوظة<b>' + fmt(imgs) + '</b></div><div class="kpi">آخر أرشفة<b style="font-size:14px">' + (last ? dt(last) : '—') + '</b></div>' +
      (adm ? '<div class="kpi">آخر نسخة سحابية<b style="font-size:14px">' + (lb ? dt(lb.finished_at) : '—') + '</b></div><div class="kpi">حالة التخزين<b style="font-size:14px">' + (d ? (d.connected ? (d.lastFailure && (!lb || d.lastFailure.at > lb.finished_at) ? '⚠️ فيها خطأ' : '✔ جاهز') : '⚠️ غير مهيّأ') : '—') + '</b></div>' : '') + '</div>';
    if (adm) h += '<div class="bar"><button class="b" data-ar="mk">＋ إنشاء أرشيف لسنة…</button><button class="b" data-ar="zipopen">☁️ نسخ احتياطي إلى التخزين السحابي</button><button class="b g" data-ar="reload">↻ تحديث</button></div>';
    if (!ys.length) return h + '<p class="mut">لا توجد سنوات مؤرشفة بعد.' + (adm ? ' اضغط «إنشاء أرشيف لسنة» لأرشفة أول سنة؛ لن تُحذف أي بيانات من النظام.' : '') + '</p>';
    h += '<div class="ar-t"><table><tr><th>السنة</th><th>الموديلات</th><th>صفوف الإنتاج</th><th>إجمالي الإنتاج</th><th>أيام العمل</th><th>الصور</th><th>تاريخ الأرشفة</th><th>بواسطة</th>' + (adm ? '<th>آخر نسخة سحابية</th><th>الحالة</th>' : '') + '<th></th></tr>' +
      ys.map(function (y) {
        var c = y.counts || {}, t = y.totals || {}, lby = adm ? lastBackup(y.year) : null, bs = adm ? backupState(y.year) : null;
        return '<tr><td><b>' + y.year + '</b></td><td>' + fmt(c.models) + '</td><td>' + fmt(c.summary) + '</td><td><b>' + fmt(t.qty) + '</b></td><td>' + fmt(t.workDays) + '</td><td>' + fmt(c.images) + '</td><td>' + dt(y.created_at) + '</td><td>' + esc(y.created_by_name || '—') + '</td>' +
          (adm ? '<td>' + (lby ? dt(lby.finished_at) + ' · ' + mb(lby.bytes_total) : '—') + '</td><td class="' + bs[1] + '">' + bs[0] + '</td>' : '') +
          '<td><button class="b g" data-ar="open" data-y="' + y.year + '">فتح</button>' + (adm ? '<button class="b g" data-ar="bk" data-y="' + y.year + '" data-s="archive">☁️ نسخ</button><button class="b g" data-ar="verify" data-y="' + y.year + '">🔎 تحقق</button><button class="b r" data-ar="del" data-y="' + y.year + '">🗑</button>' : '<button class="b g" data-ar="verify" data-y="' + y.year + '">🔎 تحقق</button>') + '</td></tr>';
      }).join('') + '</table></div>';
    var asc = ys.slice().reverse(), mx = Math.max(1, Math.max.apply(null, asc.map(function (y) { return Number((y.totals || {}).qty || 0); })));
    h += '<div class="ar-c" style="margin-top:12px"><h3>تطور الإنتاج السنوي</h3>' + asc.map(function (y, i) { var q = Number((y.totals || {}).qty || 0); return '<div class="ar-row"><span>' + y.year + '</span><span class="ar-tr"><i style="width:' + Math.max(1, Math.round(q / mx * 100)) + '%;background:' + PAL(i) + '"></i></span><b>' + fmt(q) + '</b></div>'; }).join('') + '</div>';
    if (adm && AR.cand) {
      var un = AR.cand.filter(function (c) { return !c.archived; }), dr = AR.cand.filter(function (c) { return c.archived && c.drift; });
      if (un.length) h += '<p class="mut">سنوات فيها بيانات ولم تُؤرشف بعد: ' + un.map(function (c) { return '<span class="pill">' + c.year + '</span>'; }).join('') + '</p>';
      if (dr.length) h += '<p class="mut">⚠️ سنوات تغيّرت بياناتها الحيّة بعد أرشفتها (اللقطة محفوظة كما كانت): ' + dr.map(function (c) { return '<span class="pill wn">' + c.year + '</span>'; }).join('') + '</p>';
    }
    return h;
  }

  /* ---------- بيانات سنة ---------- */
  function yearNav() {
    var ys = AR.years.map(function (y) { return y.year; }), i = ys.indexOf(AR.year);
    return '<div class="bar"><b>السنة:</b><button class="b g" data-ar="yn" data-v="1" ' + (i >= ys.length - 1 ? 'disabled' : '') + '>◀ الأقدم</button><span class="ar-ch">' + ys.map(function (y) { return '<button data-ar="yr" data-y="' + y + '" class="' + (y === AR.year ? 'on' : '') + '">' + y + '</button>'; }).join('') + '</span><button class="b g" data-ar="yn" data-v="-1" ' + (i <= 0 ? 'disabled' : '') + '>الأحدث ▶</button></div>';
  }
  function vYear() {
    if (!AR.years.length) return '<p class="mut">لا توجد سنوات مؤرشفة بعد.</p>';
    var y = AR.years.filter(function (a) { return a.year === AR.year; })[0] || AR.years[0], t = y.totals || {}, c = y.counts || {};
    var h = yearNav() + '<div class="kpis"><div class="kpi">إجمالي الإنتاج<b>' + fmt(t.qty) + '</b></div><div class="kpi">الموديلات<b>' + fmt(c.models) + '</b></div><div class="kpi">أيام العمل<b>' + fmt(t.workDays) + '</b></div><div class="kpi">الصور<b>' + fmt(c.images) + '</b></div><div class="kpi">الفترة<b style="font-size:13px">' + esc(t.first || '—') + ' → ' + esc(t.last || '—') + '</b></div></div>';
    var bm = t.byMonth || {}, mx = Math.max(1, Math.max.apply(null, Object.keys(bm).map(function (k) { return Number(bm[k]); }).concat([1])));
    h += '<div class="ar-g"><div class="ar-c"><h3>الإنتاج الشهري</h3><div class="ar-cols">' + MON.map(function (m, i) { var q = Number(bm[String(i + 1).padStart(2, '0')] || 0); return '<div class="ar-col"><b>' + (q ? fmt(q) : '') + '</b><i style="height:' + Math.round(q / mx * 100) + '%"></i><span>' + (i + 1) + '</span></div>'; }).join('') + '</div></div>';
    var bt = t.byType || {}, tk = Object.keys(bt).sort(function (a, b) { return bt[b] - bt[a]; }), tm = Math.max(1, bt[tk[0]] || 1);
    h += '<div class="ar-c"><h3>حسب النوع</h3>' + (tk.length ? tk.slice(0, 12).map(function (k, i) { return '<div class="ar-row"><span title="' + esc(k) + '">' + esc(k) + '</span><span class="ar-tr"><i style="width:' + Math.max(1, Math.round(bt[k] / tm * 100)) + '%;background:' + PAL(i) + '"></i></span><b>' + fmt(bt[k]) + '</b></div>'; }).join('') : '<span class="mut">—</span>') + '</div></div>';
    var rows = AR.rows[y.year];
    if (!rows) return h + '<p class="mut">⏳ جارٍ تحميل سجلات السنة…</p>';
    h += '<div class="ar-sub"><button data-ar="tbl" data-v="prod" class="' + (AR.f.tbl === 'prod' ? 'on' : '') + '">الإنتاج اليومي السابق</button><button data-ar="tbl" data-v="models" class="' + (AR.f.tbl === 'models' ? 'on' : '') + '">الموديلات (مكتملة / غير مكتملة)</button></div>' +
      '<div class="ar-f" data-keep="1"><label>الكود<input data-arf="code" value="' + esc(AR.f.code) + '" placeholder="كود الموديل"></label>' +
      (AR.f.tbl === 'prod' ? '<label>اللون<input data-arf="color" value="' + esc(AR.f.color) + '"></label><label>القصة<input data-arf="story" value="' + esc(AR.f.story) + '"></label>' : '<label>الحالة<select data-arf="status"><option value="">الكل</option><option value="done"' + (AR.f.status === 'done' ? ' selected' : '') + '>مكتملة</option><option value="open"' + (AR.f.status === 'open' ? ' selected' : '') + '>غير مكتملة</option></select></label>') +
      '<label>النوع<input data-arf="type" value="' + esc(AR.f.type) + '"></label></div><div id="ar-res">' + resHtml(rows) + '</div>';
    return h;
  }
  function resHtml(rows) {
    var f = AR.f, code = nm(f.code), col = nm(f.color), st = nm(f.story), ty = nm(f.type);
    if (f.tbl === 'models') {
      var ms = rows.filter(function (r) { return r.tbl === 'models'; }).filter(function (r) { var d = r.data || {}; return (!code || nm(d.code).indexOf(code) >= 0) && (!ty || nm(d.type + ' ' + (KIND[d.kind] || '')).indexOf(ty) >= 0) && (!f.status || (f.status === 'done') === !!d.done); });
      var nd = ms.filter(function (r) { return r.data && r.data.done; }).length;
      return '<p class="mut">' + ms.length + ' موديل — <span class="pill ok">مكتمل ' + nd + '</span><span class="pill wn">غير مكتمل ' + (ms.length - nd) + '</span></p><div class="ar-t"><table><tr><th>الصورة</th><th>صورة إذن الموديل</th><th>الكود</th><th>النوع</th><th>الخامة</th><th>الحالة</th><th>عدد الدورات</th><th>بداية أول دورة</th><th>نهاية آخر دورة</th><th>الموسم</th></tr>' +
        ms.map(function (r) {
          var d = r.data || {}, cy = Array.isArray(d.cycles) ? d.cycles : [], first = cy.length ? cy[0].start : '', ends = cy.filter(function (c) { return c.end; }), lastE = ends.length ? ends[ends.length - 1].end : '';
          var im = d.img ? [d.img.top, d.img.bottom, d.img.main].filter(Boolean) : []; if (!im.length && d.img && d.img.full) im = [d.img.full];
          var pm = d.permitImg ? (typeof d.permitImg === 'string' ? d.permitImg : (d.permitImg.main || d.permitImg.permit || '')) : '';
          return '<tr><td>' + (im.map(function (p) { return '<img class="ar-th" data-ap="' + esc(p) + '" alt="">'; }).join('') || '—') + '</td><td>' + (pm ? '<img class="ar-th ar-th-permit" data-ap="' + esc(pm) + '" alt="صورة إذن الموديل" title="صورة إذن الموديل">' : '—') + '</td><td><b>' + esc(d.code) + '</b></td><td>' + esc(d.type || KIND[d.kind] || '') + '</td><td>' + esc(d.fabric || '') + '</td><td class="' + (d.done ? 'ok' : 'wn') + '">' + (d.done ? 'مكتمل' : 'غير مكتمل') + '</td><td>' + cy.length + '</td><td>' + esc(first || '—') + '</td><td>' + esc(lastE || '—') + '</td><td>' + (r.season === 'summer' ? 'صيفي' : 'شتوي') + '</td></tr>';
        }).join('') + '</table></div>';
    }
    var ps = rows.filter(function (r) { return r.tbl === 'summary'; }).filter(function (r) { var d = r.data || {}; return (!code || nm(d.m).indexOf(code) >= 0) && (!col || nm(d.c).indexOf(col) >= 0) && (!st || nm(d.g).indexOf(st) >= 0) && (!ty || nm(d.t).indexOf(ty) >= 0); });
    ps.sort(function (a, b) { return String((b.data || {}).d || '').localeCompare(String((a.data || {}).d || '')); });
    var tot = ps.reduce(function (s, r) { return s + sumQ(r.data); }, 0), shown = ps.slice(0, f.limit);
    return '<p class="mut">' + fmt(ps.length) + ' صف — الإجمالي <b>' + fmt(tot) + '</b></p><div class="ar-t"><table><tr><th>التاريخ</th><th>الموديل</th><th>النوع</th><th>القصة</th><th>اللون</th><th>الفترة</th><th>الكمية</th></tr>' +
      shown.map(function (r) { var d = r.data || {}; return '<tr><td>' + esc(d.d || '') + '</td><td>' + esc(d.m) + '</td><td>' + esc(d.t) + '</td><td>' + esc(d.g) + '</td><td>' + esc(d.c) + '</td><td>' + esc(d.s || 'يوم طبيعي') + '</td><td><b>' + fmt(sumQ(d)) + '</b></td></tr>'; }).join('') + '</table></div>' +
      (ps.length > shown.length ? '<p><button class="b g" data-ar="more">عرض المزيد (' + fmt(ps.length - shown.length) + ' متبقٍ)</button></p>' : '');
  }

  /* ---------- مقارنة ---------- */
  function vCmp() {
    if (AR.years.length < 2) return '<p class="mut">تلزم سنتان مؤرشفتان على الأقل للمقارنة.</p>';
    if (!AR.cmp.length) AR.cmp = AR.years.slice(0, 2).map(function (y) { return y.year; });
    var sel = AR.cmp.slice().sort(), by = {}; AR.years.forEach(function (y) { by[y.year] = y; });
    var h = '<div class="bar"><b>اختر السنوات:</b><span class="ar-ch">' + AR.years.map(function (y) { return '<button data-ar="cmpt" data-y="' + y.year + '" class="' + (sel.indexOf(y.year) >= 0 ? 'on' : '') + '">' + y.year + '</button>'; }).join('') + '</span></div>';
    var mx = 1; sel.forEach(function (y) { var b = (by[y].totals || {}).byMonth || {}; for (var k in b) mx = Math.max(mx, Number(b[k])); });
    h += '<div class="ar-c"><h3>الإنتاج الشهري لكل سنة</h3><div class="ar-cols" style="height:200px">' + MON.map(function (m, i) {
      var k = String(i + 1).padStart(2, '0');
      return '<div class="ar-col" style="flex-direction:column"><div style="display:flex;align-items:flex-end;gap:1px;height:100%;width:100%">' + sel.map(function (y, j) { var q = Number(((by[y].totals || {}).byMonth || {})[k] || 0); return '<i title="' + y + ': ' + fmt(q) + '" style="flex:1;height:' + Math.round(q / mx * 100) + '%;background:' + PAL(j) + ';border-radius:3px 3px 0 0;min-height:1px"></i>'; }).join('') + '</div><span>' + (i + 1) + '</span></div>';
    }).join('') + '</div><div>' + sel.map(function (y, j) { return '<span class="pill" style="border-inline-start:10px solid ' + PAL(j) + '">' + y + '</span>'; }).join('') + '</div></div>';
    h += '<div class="ar-t" style="margin-top:10px"><table><tr><th>المؤشر</th>' + sel.map(function (y) { return '<th>' + y + '</th>'; }).join('') + '</tr>';
    var row = function (lb, f) { return '<tr><td><b>' + lb + '</b></td>' + sel.map(function (y) { return '<td>' + f(by[y]) + '</td>'; }).join('') + '</tr>'; };
    h += row('إجمالي الإنتاج', function (y) { return '<b>' + fmt((y.totals || {}).qty) + '</b>'; }) + row('أيام العمل', function (y) { return fmt((y.totals || {}).workDays); }) +
      row('متوسط الإنتاج لكل يوم عمل', function (y) { var t = y.totals || {}; return t.workDays ? fmt(t.qty / t.workDays) : '—'; }) + row('عدد الموديلات', function (y) { return fmt((y.counts || {}).models); }) + row('صفوف الإنتاج', function (y) { return fmt((y.counts || {}).summary); }) + row('الصور', function (y) { return fmt((y.counts || {}).images); });
    h += '<tr><td><b>التغيّر عن السنة السابقة في القائمة</b></td>' + sel.map(function (y, i) { if (!i) return '<td>—</td>'; var a = Number((by[sel[i - 1]].totals || {}).qty || 0), b = Number((by[y].totals || {}).qty || 0); return '<td class="' + (b >= a ? 'ok' : 'bd') + '">' + (a ? ((b - a) / a * 100).toFixed(1) + '%' : '—') + '</td>'; }).join('') + '</tr></table></div>';
    var types = {}; sel.forEach(function (y) { var b = (by[y].totals || {}).byType || {}; for (var k in b) types[k] = 1; });
    h += '<div class="ar-t" style="margin-top:10px"><table><tr><th>النوع</th>' + sel.map(function (y) { return '<th>' + y + '</th>'; }).join('') + '</tr>' + Object.keys(types).sort().map(function (k) { return '<tr><td>' + esc(k) + '</td>' + sel.map(function (y) { return '<td>' + fmt(((by[y].totals || {}).byType || {})[k] || 0) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div>';
    return h;
  }

  /* ---------- بطاقة نتيجة ZIP وتصدير Excel ---------- */
  function vZipResultCard() {
    var zr = AR.zipResult;
    if (!zr) return '';
    return '<div class="ar-c ok" id="ar-zip-result" style="margin-bottom:12px">' +
      '<h3>✔ اكتمل تجهيز وحفظ النسخة الاحتياطية (ZIP) في التخزين السحابي</h3>' +
      '<p>اسم الملف: <b dir="ltr">' + esc(zr.fileName) + '</b> · الحجم: <b>' + mb(zr.size) + '</b> · تاريخ الإنشاء: <b>' + dt(zr.createdTime) + '</b></p>' +
      (zr.counts ? '<p class="mut">الملخص: ' + fmt(zr.counts.summary) + ' · الموديلات: ' + fmt(zr.counts.models) + ' · الترحيل: ' + fmt(zr.counts.log) + ' · اليومي: ' + fmt(zr.counts.daily) + ' · الصور: ' + fmt((zr.counts.images || 0) + (zr.counts.oldImages || 0)) + '</p>' : '') +
      '<div class="bar">' +
      '<button class="b" data-ar="zipdl" data-id="' + esc(zr.driveFileId) + '" data-nm="' + esc(zr.fileName) + '" data-sz="' + esc(zr.size || '') + '">⬇️ تنزيل ZIP</button>' +
      '<button class="b g" data-ar="xlfromdrive" data-id="' + esc(zr.driveFileId) + '" data-nm="' + esc(zr.fileName) + '">📊 تصدير Excel</button>' +
      '<button class="b g" data-ar="rins" data-m="' + esc(zr.driveFileId) + '" data-fmt="zip">♻️ فحص ومعاينة</button>' +
      '</div></div>';
  }

  function vExcelBox() {
    var xl = AR.xl;
    var h = '<div class="ar-c" id="ar-excel-box" style="margin-top:12px">' +
      '<h3>📊 تصدير Excel المنظّم حسب نوع البيانات (5 ملفات قياسية)</h3>' +
      '<div class="ar-f" data-keep="1">' +
      '<label style="flex-direction:row;align-items:center;gap:8px;color:var(--ink)"><span>📂 قراءة ملف ZIP محلي من جهازك لتحويله إلى Excel (بدون رفع أو تعديل):</span><input type="file" id="ar-xlzip" accept=".zip"></label>' +
      '</div>';
    if (xl.err) h += '<div class="ar-al r">' + esc(xl.err) + '</div>';
    if (xl.books && xl.books.length) {
      h += '<p>المصدر الجاهز: <b>' + esc(xl.sourceLabel) + '</b>' + (xl.scope ? ' — <span class="mut">' + esc(formatScope(xl.scope)) + '</span>' : '') + '</p>' +
        '<div class="bar"><button class="b" data-ar="xlbundle">📦 تنزيل حزمة ZIP (تشمل الملفات الخمسة معاً)</button></div>' +
        '<div class="ar-zchk">' + xl.books.map(function (b) {
          return '<button class="b g" data-ar="xlsingle" data-t="' + esc(b.target) + '">⬇️ ' + esc(b.title) + ' (' + esc(b.fileName) + ' · ' + fmt(b.rowCount) + ' صف)</button>';
        }).join('') + '</div>';
    } else {
      h += '<p class="mut">اختر «📊 Excel» بجانب أي نسخة في التخزين السحابي أو افتح ملف ZIP محلي لعرض حزمة Excel الكاملة وأزرار التنزيل الفردي.</p>';
    }
    return h + '</div>';
  }

  /* ---------- نافذة النسخ الاحتياطي إلى التخزين السحابي (ZIP) ---------- */
  function vZipModal() {
    var d = AR.drive, z = AR.zb, connected = !!(d && d.connected);
    var yearOpts = [], seen = {};
    AR.years.forEach(function (y) { seen[y.year] = 1; yearOpts.push(y.year); });
    if (AR.cand) AR.cand.forEach(function (c) { if (!seen[c.year]) { seen[c.year] = 1; yearOpts.push(c.year); } });
    for (var yy = curYear; yy >= curYear - 2; yy--) if (!seen[yy]) { seen[yy] = 1; yearOpts.push(yy); }
    yearOpts.sort(function (a, b) { return b - a; });

    var scHtml = '';
    if (z.mode === 'year') {
      scHtml = '<label>السنة<select id="ar-zby">' + yearOpts.map(function (y) { return '<option value="' + y + '"' + (String(y) === String(z.year) ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select></label>' +
        '<label>مصدر البيانات<select id="ar-zbs"><option value="live"' + (z.source === 'live' ? ' selected' : '') + '>البيانات الحيّة</option><option value="archive"' + (z.source === 'archive' ? ' selected' : '') + '>الأرشيف السنوي</option></select></label>';
    } else if (z.mode === 'season') {
      scHtml = '<label>الموسم<select id="ar-zbse"><option value="summer"' + (z.season === 'summer' ? ' selected' : '') + '>الصيفي</option><option value="winter"' + (z.season === 'winter' ? ' selected' : '') + '>الشتوي</option></select></label>' +
        '<label>تقييد بسنة (اختياري)<select id="ar-zby"><option value="all"' + (z.year === 'all' ? ' selected' : '') + '>كل السنوات</option>' + yearOpts.map(function (y) { return '<option value="' + y + '"' + (String(y) === String(z.year) ? ' selected' : '') + '>' + y + '</option>'; }).join('') + '</select></label>';
    } else {
      scHtml = '<label>من تاريخ<input id="ar-zbf" type="date" value="' + esc(z.from) + '"></label>' +
        '<label>إلى تاريخ<input id="ar-zbt" type="date" value="' + esc(z.to) + '"></label>';
    }

    var sumHtml = '';
    if (z.summary) {
      var sc = z.summary.counts || {}, st = z.summary.totals || {};
      sumHtml = '<div class="ar-al k" style="font-weight:400">معاينة النطاق: الإنتاج <b>' + fmt(sc.summary) + '</b> · الموديلات <b>' + fmt(sc.models) + '</b> · الترحيل <b>' + fmt(sc.log) + '</b> · اليومي <b>' + fmt(sc.daily) + '</b> · الإعدادات <b>' + fmt(sc.settings) + '</b> · الصور <b>' + fmt((sc.imagesCurrent || 0) + (sc.imagesOld || 0)) + '</b> · إجمالي الكمية <b>' + fmt(st.qty) + '</b></div>';
    }

    return '<div class="mask" id="ar-zipmodal"><div class="dlg" style="width:min(680px,96vw);max-height:92vh;overflow:auto">' +
      '<h3 style="margin-top:0">☁️ نسخ احتياطي إلى التخزين السحابي (ملف ZIP قياسي)</h3>' +
      (!connected ? '<div class="ar-al r">' + esc((d && d.storageError) || 'مخزن archive-backups غير جاهز بعد (شغّل ملف 10-archive-storage.sql).') + '</div>' : '') +
      '<div class="ar-f" data-keep="1">' +
      '<label>نوع النطاق<select id="ar-zbm">' +
      '<option value="year"' + (z.mode === 'year' ? ' selected' : '') + '>سنة كاملة</option>' +
      '<option value="season"' + (z.mode === 'season' ? ' selected' : '') + '>موسم صيف أو شتاء</option>' +
      '<option value="range"' + (z.mode === 'range' ? ' selected' : '') + '>فترة من تاريخ إلى تاريخ</option>' +
      '</select></label>' + scHtml + '</div>' +
      '<b>البيانات والملفات المرتبطة المشمولة (محددة افتراضياً):</b>' +
      '<div class="ar-zchk">' + ALL_TBLS.map(function (t) {
        return '<label><input type="checkbox" data-zbt="' + t + '"' + (z.tables[t] ? ' checked' : '') + '> ' + TBL_SHORT[t] + '</label>';
      }).join('') +
      '<label><input type="checkbox" id="ar-zbimg"' + (z.includeImages ? ' checked' : '') + '> تضمين الصور والملفات المرتبطة (img وimgOld وصور الأنواع)</label>' +
      '<label><input type="checkbox" id="ar-zbund"' + (z.incUndatedDaily ? ' checked' : '') + '> تضمين اليوميات غير المؤرخة</label>' +
      '</div>' + sumHtml +
      (z.busyErr ? '<div class="ar-al r">' + esc(z.busyErr) + '</div>' : '') +
      (AR.busy ? '<div class="ar-c" style="margin:8px 0"><b>' + esc(AR.busy) + '</b><div class="ar-pg" style="margin-top:6px"><i style="width:' + (AR.prog || 10) + '%"></i></div></div>' : '') +
      '<div class="row" style="margin-top:10px">' +
      '<button class="b g" data-ar="zipcheck"' + (AR.busy ? ' disabled' : '') + '>🔎 معاينة النطاق</button>' +
      (AR.busy ? '<button class="b r" data-ar="zippause">⏹ إيقاف مؤقت</button>' : '<button class="b" data-ar="zipgo"' + (connected ? '' : ' disabled') + '>☁️ تنفيذ النسخ وحفظ ZIP</button>') +
      '<button class="b g" data-ar="zipclose"' + (AR.busy ? ' disabled' : '') + '>إغلاق</button>' +
      '</div></div></div>';
  }

  /* ---------- التخزين السحابي (Supabase Storage) ---------- */
  function vDrive() {
    var d = AR.drive, h = '';
    if (AR.driveErr) return h + '<div class="ar-al r">' + esc(AR.driveErr) + '<button class="b g" data-ar="rdrive">↻ إعادة المحاولة</button></div><p class="mut">تأكّد من تشغيل ملفات SQL (07 و 08 و 10) ونشر دالة drive-archive، ثم اضغط إعادة المحاولة.</p>';
    if (!d) return '<p class="mut">⏳ جارٍ فحص حالة التخزين السحابي…</p>';
    if (d.secretsMissing && d.secretsMissing.length) h += '<div class="ar-al r">أسرار الدالة غير مكتملة على الخادم: ' + d.secretsMissing.map(esc).join(' ، ') + ' — راجع الدليل.</div>';
    h += '<div class="ar-g"><div class="ar-c"><h3>🗄️ التخزين السحابي (Supabase Storage)</h3>';
    if (d.connected) h += '<p>✔ جاهز ومحمي داخل نفس المشروع.<br><span class="mut">الحاوية: <b dir="ltr">' + esc(d.bucket || 'archive-backups') + '</b> (' + (d.bucketPrivate !== false ? 'خاصة' : 'عامة') + ')</span></p><p class="mut">تُحفظ النسخ الاحتياطية وتُستعاد مباشرةً عبر خادم التطبيق دون الحاجة لأي حساب أو ربط خارجي.</p><p><button class="b g" data-ar="rdrive">↻ فحص الحالة</button></p>';
    else h += '<p class="bd">⚠️ مخزن النسخ غير جاهز: ' + esc(d.storageError || 'نفّذ ملف database/10-archive-storage.sql') + '</p><p><button class="b" data-ar="rdrive">↻ فحص مرة أخرى</button></p><p class="mut">تأكّد من إنشاء حاوية archive-backups الخاصة عبر 10-archive-storage.sql.</p>';
    h += '</div>';
    var ok = d.lastSuccess, bad = d.lastFailure, badNewer = bad && (!ok || bad.at > ok.at);
    h += '<div class="ar-c"><h3>🕒 آخر نسخة احتياطية</h3>' + (ok ? '<p class="' + (badNewer ? '' : 'ok') + '" style="padding:6px;border-radius:6px">' + (badNewer ? '' : '✔ ') + 'نجحت: <b>' + dt(ok.at) + '</b><br>سنة ' + (ok.year || 'متعدد') + ' · ' + (ok.source === 'live' ? 'بيانات حيّة' : 'أرشيف') + ' · ' + mb(ok.bytes) + ' · ' + ok.files + ' ملف</p>' : '<p class="mut">لم تُنفَّذ أي نسخة بعد.</p>') +
      (badNewer ? '<p class="bd" style="padding:6px;border-radius:6px">⚠️ آخر محاولة فشلت (' + dt(bad.at) + '): ' + esc(bad.error || '') + ' <button class="b g" data-ar="retry" data-j="' + esc(bad.jobId) + '"' + (AR.busy ? ' disabled' : '') + '>إعادة المحاولة</button></p>' : '') + '</div>';
    var s = d.schedule || { mode: 'off', hour: 3, dow: 5, dom: 1 };
    h += '<div class="ar-c"><h3>⏱ النسخ الاحتياطي التلقائي</h3><div class="ar-f" data-keep="1"><label>التكرار<select id="ar-sm"><option value="off"' + (s.mode === 'off' ? ' selected' : '') + '>يدوي فقط</option><option value="daily"' + (s.mode === 'daily' ? ' selected' : '') + '>يومياً</option><option value="weekly"' + (s.mode === 'weekly' ? ' selected' : '') + '>أسبوعياً</option><option value="monthly"' + (s.mode === 'monthly' ? ' selected' : '') + '>شهرياً</option></select></label>' +
      '<label>الساعة<input id="ar-sh" type="number" min="0" max="23" value="' + s.hour + '" style="width:70px"></label><label>اليوم (أسبوعي)<select id="ar-sd">' + ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'].map(function (n, i) { return '<option value="' + i + '"' + (s.dow === i ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label><label>يوم الشهر<input id="ar-sg" type="number" min="1" max="31" value="' + s.dom + '" style="width:70px"></label><button class="b" data-ar="saveSch">حفظ</button></div>' +
      '<p class="mut">التوقيت: ' + esc(s.tz || 'Africa/Cairo') + '. تنسخ الجدولة السنة الجارية (بيانات حيّة) وأي سنة مؤرشفة لم تُنسخ أو تغيّرت. بدون تفعيل ملف 09 يعمل الفحص فقط أثناء فتحك للتطبيق.</p></div></div>';

    var cy = new Date().getFullYear();
    h += '<div class="bar" data-keep="1">' +
      '<button class="b" data-ar="zipopen">☁️ نسخ احتياطي إلى التخزين السحابي (ZIP)</button>' +
      '<span>| سريع:</span>' +
      '<select id="ar-bs">' + AR.years.map(function (y) { return '<option value="a:' + y.year + '">سنة ' + y.year + ' — من الأرشيف</option>'; }).join('') + '<option value="l:' + cy + '">سنة ' + cy + ' — من البيانات الحيّة</option>' + (cy > 2000 ? '<option value="l:' + (cy - 1) + '">سنة ' + (cy - 1) + ' — من البيانات الحيّة</option>' : '') + '</select>' +
      '<button class="b g" data-ar="bknow"' + (d.connected && !AR.busy ? '' : ' disabled') + '>☁️ ابدأ النسخ</button></div>';

    if (AR.busy && !AR.zb.open) h += '<div class="ar-c"><b>' + esc(AR.busy) + '</b><div class="ar-pg" style="margin-top:6px"><i style="width:' + (AR.prog || 5) + '%"></i></div></div>';
    h += vZipResultCard();
    h += '<h3>سجل عمليات النسخ الاحتياطي</h3><div class="ar-t"><table><tr><th>التاريخ</th><th>النطاق / السنة</th><th>المصدر</th><th>التشغيل</th><th>بواسطة</th><th>الحالة</th><th>الملفات</th><th>الحجم</th><th>الخطأ</th><th></th></tr>' +
      (AR.jobs.filter(function (j) { return j.kind === 'backup'; }).map(function (j) {
        var m = j.meta || {}, isZip = m.format === 'zip';
        var cls = j.status === 'done' ? 'ok' : (j.status === 'running' || j.status === 'pending') ? 'wn' : 'bd', lb = { done: '✔ تمت', running: '… جارية', pending: '… بانتظار', partial: '⚠️ ناقصة', failed: '✖ فشلت' }[j.status] || j.status;
        var label = isZip && m.scope ? formatScope(m.scope) : (j.year || '—');
        var actions = (j.status === 'partial' || j.status === 'failed' ? '<button class="b g" data-ar="retry" data-j="' + j.id + '"' + (AR.busy ? ' disabled' : '') + '>↻ إعادة المحاولة</button>' : '') +
          (j.status === 'running' || j.status === 'pending' ? '<button class="b g" data-ar="resume" data-j="' + j.id + '">▶ متابعة</button>' : '') +
          (isZip && j.status === 'done' && m.driveFileId
            ? '<button class="b g" data-ar="zipdl" data-id="' + esc(m.driveFileId) + '" data-nm="' + esc(m.fileName || '') + '" data-sz="' + esc(m.size || '') + '">⬇️ ZIP</button>' +
              '<button class="b g" data-ar="xlfromdrive" data-id="' + esc(m.driveFileId) + '" data-nm="' + esc(m.fileName || '') + '">📊 Excel</button>'
            : '<button class="b g" data-ar="jf" data-j="' + j.id + '">الملفات</button>');
        return '<tr><td>' + dt(j.created_at) + '</td><td>' + esc(label) + '</td><td>' + (j.source === 'live' ? 'حيّة' : 'أرشيف') + '</td><td>' + ({ manual: 'يدوي', schedule: 'مجدول', retry: 'إعادة' }[j.trigger] || '') + '</td><td>' + esc(j.created_by_name || '') + '</td><td class="' + cls + '">' + lb + '</td><td>' + j.files_done + '/' + j.files_total + '</td><td>' + mb(j.bytes_total) + '</td><td style="white-space:normal;max-width:260px">' + esc(j.error || '') + '</td><td>' + actions + '</td></tr>';
      }).join('') || '<tr><td colspan="10" class="mut">لا عمليات بعد</td></tr>') + '</table></div><div id="ar-jf"></div>';

    var rs = AR.jobs.filter(function (j) { return j.kind === 'restore'; });
    if (rs.length) h += '<h3>سجل الاستعادة</h3><div class="ar-t"><table><tr><th>التاريخ</th><th>النطاق / السنة</th><th>الهدف</th><th>بواسطة</th><th>الحالة</th><th>الخطأ</th></tr>' + rs.map(function (j) { var m = j.meta || {}; return '<tr><td>' + dt(j.created_at) + '</td><td>' + esc(j.year || (m.report && formatScope(m.report.scope)) || '—') + '</td><td>' + (m.target === 'live' ? 'بيانات حيّة (' + (m.mode === 'overwrite' ? 'مع الكتابة فوق' : 'المفقود فقط') + ')' : 'لقطة الأرشيف') + '</td><td>' + esc(j.created_by_name || '') + '</td><td class="' + (j.status === 'done' ? 'ok' : 'bd') + '">' + (j.status === 'done' ? '✔ تمت' : '✖ فشلت') + '</td><td>' + esc(j.error || '') + '</td></tr>'; }).join('') + '</table></div>';
    h += vExcelBox();
    return h;
  }

  /* ---------- الاستعادة والمعاينة ---------- */
  function renderPreviewSamples(i) {
    var pv = i.preview;
    if (!pv || typeof pv !== 'object') return '';
    var keys = ALL_TBLS.filter(function (t) { return Array.isArray(pv[t]) && pv[t].length > 0; });
    if (!keys.length) return '';
    var cur = AR.rs.prevTbl && pv[AR.rs.prevTbl] && pv[AR.rs.prevTbl].length ? AR.rs.prevTbl : keys[0];
    var rows = pv[cur] || [];
    var cols = rows.length ? Object.keys(rows[0]) : [];
    return '<div class="ar-c" style="margin-top:10px"><h3>👀 معاينة عينات من النسخة قبل الاستعادة</h3>' +
      '<div class="ar-ch" style="margin-bottom:8px">' + keys.map(function (k) {
        return '<button data-ar="rsprev" data-t="' + k + '" class="' + (k === cur ? 'on' : '') + '">' + TBL_SHORT[k] + ' (' + pv[k].length + ')</button>';
      }).join('') + '</div>' +
      '<div class="ar-t" style="max-height:220px"><table><tr>' + cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr>' +
      rows.map(function (r) { return '<tr>' + cols.map(function (c) { return '<td>' + esc(r[c] == null ? '' : r[c]) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</table></div></div>';
  }

  function vRestore() {
    var d = AR.drive, rs = AR.rs;
    if (AR.driveErr) return '<div class="ar-al r">' + esc(AR.driveErr) + '</div>';
    if (!d) return '<p class="mut">⏳ جارٍ فحص حالة التخزين السحابي…</p>';
    if (!d.connected) return '<div class="ar-al r">' + esc(d.storageError || 'مخزن النسخ السحابي غير جاهز بعد.') + ' <button class="b g" data-ar="rdrive">↻ فحص الحالة</button></div>';
    var h = '<div class="ar-al k" style="font-weight:400">الاستعادة لا تكتب شيئاً قبل أن تراجع التفاصيل والمعاينة وتوافق صراحةً. ولا يُعدَّل ملف النسخة الأصلية في التخزين السحابي إطلاقاً.</div>' +
      '<div class="ar-al k" style="font-weight:400">📦 <b>محتوى أي نسخة:</b> الملخص الشهري + سجل التحويلات + الموديلات فقط. <b>الإنتاج اليومي غير مشمول</b> في أي نسخة، ولا يمكن استعادته من الأرشيف — سجلاته تبقى كما هي في البرنامج.</div>' +
      '<div class="bar"><button class="b" data-ar="rlist"' + (AR.busy ? ' disabled' : '') + '>📥 عرض النسخ المحفوظة في التخزين</button></div>';
    if (AR.busy) h += '<div class="ar-c" style="margin-bottom:8px"><b>' + esc(AR.busy) + '</b><div class="ar-pg" style="margin-top:6px"><i style="width:' + (AR.prog || 15) + '%"></i></div></div>';
    if (rs.list) {
      h += '<div class="ar-t"><table><tr><th>النوع</th><th>السنة / النطاق</th><th>الملف</th><th>المصدر</th><th>تاريخ الحفظ</th><th>الحجم</th><th>الحالة</th><th></th></tr>' + (rs.list.map(function (b) {
        var isZip = b.format === 'zip';
        var idVal = b.driveFileId || b.manifestId || '';
        var scopeLbl = b.year ? String(b.year) : (b.mode === 'season' ? ('موسم ' + (b.season || '')) : (b.mode || '—'));
        var btns = b.complete
          ? '<button class="b" data-ar="rins" data-m="' + esc(idVal) + '" data-fmt="' + (isZip ? 'zip' : 'legacy') + '">فحص وتفاصيل</button>' +
            (isZip ? ' <button class="b g" data-ar="zipdl" data-id="' + esc(idVal) + '" data-nm="' + esc(b.name) + '" data-sz="' + esc(b.size || '') + '">⬇️ ZIP</button>' : '') +
            ' <button class="b g" data-ar="xlfromdrive" data-id="' + esc(idVal) + '" data-nm="' + esc(b.name) + '">📊 Excel</button>'
          : '<span class="mut">لا تُستعاد</span>';
        return '<tr><td>' + (isZip ? '<span class="pill">ZIP</span>' : '<span class="mut">V1</span>') + '</td><td><b>' + esc(scopeLbl) + '</b></td><td dir="ltr" style="text-align:left">' + esc(b.name) + '</td><td>' + (b.source === 'live' ? 'حيّة' : 'أرشيف') + '</td><td>' + dt(b.createdTime) + '</td><td>' + mb(b.size) + '</td><td class="' + (b.complete ? 'ok' : 'bd') + '">' + (b.complete ? 'مكتملة' : 'غير مكتملة') + '</td><td>' + btns + '</td></tr>';
      }).join('') || '<tr><td colspan="8" class="mut">لا توجد نسخ محفوظة في التخزين</td></tr>') + '</table></div>';
    }
    var i = rs.insp;
    if (i) {
      var titleLbl = i.year ? ('سنة ' + i.year) : formatScope(i.scope);
      var imgsOk = (i.files && i.files.imagesOk != null) ? i.files.imagesOk : 0;
      var imgsTot = (i.imagesStatus && i.imagesStatus.total != null) ? i.imagesStatus.total : ((i.files && i.files.images) || 0);
      h += '<div class="ar-c" style="margin-top:12px"><h3>تفاصيل ومعاينة النسخة — ' + esc(titleLbl) + '</h3>' +
        '<p class="' + (i.ok ? 'ok' : 'bd') + '" style="padding:6px;border-radius:6px">' + (i.ok ? '✔ اجتازت التحقق من السلامة (CRC32 + SHA256 + التوافق)' : '✖ فشل التحقق: ' + (i.issues || []).map(esc).join(' | ')) + '</p>' +
        '<p>اسم النسخة: <b dir="ltr">' + esc(i.name || rs.sel) + '</b>' + (i.size ? ' · الحجم: <b>' + mb(i.size) + '</b>' : '') + ' · أُنشئت: ' + dt(i.createdAt && String(i.createdAt).replace(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/, '$1-$2-$3T$4:$5:$6Z')) + ' · بواسطة ' + esc(i.createdBy || '—') + ' · النطاق: <b>' + esc(i.scope ? formatScope(i.scope) : (i.source === 'live' ? 'بيانات حيّة' : 'أرشيف')) + '</b></p>' +
        '<div class="kpis">' +
        '<div class="kpi">صفوف الإنتاج<b>' + fmt((i.counts || {}).summary) + '</b></div>' +
        '<div class="kpi">الموديلات<b>' + fmt((i.counts || {}).models) + '</b></div>' +
        '<div class="kpi">الترحيلات<b>' + fmt((i.counts || {}).log) + '</b></div>' +
        ((i.counts || {}).daily != null ? '<div class="kpi">اليومي<b>' + fmt(i.counts.daily) + '</b></div>' : '') +
        ((i.counts || {}).settings != null ? '<div class="kpi">الإعدادات<b>' + fmt(i.counts.settings) + '</b></div>' : '') +
        '<div class="kpi">الصور<b>' + imgsOk + '/' + imgsTot + '</b></div>' +
        '<div class="kpi">إجمالي الإنتاج<b>' + fmt((i.totals || {}).qty) + '</b></div>' +
        '</div>' +
        (i.imagesStatus ? '<p class="mut">حالة الصور في التخزين: متوفرة ' + fmt(i.imagesStatus.existing) + ' · مفقودة (ستُستعاد) <b>' + fmt(i.imagesStatus.missing) + '</b> · صور الأنواع ' + fmt(i.imagesStatus.typeImages) + '</p>' : '') +
        (i.skippedImages ? '<p class="mut">' + i.skippedImages + ' عنصر لم يكن موجوداً وقت إنشاء النسخة.</p>' : '');

      if (i.ok) {
        var L = i.live || {};
        var tblList = ALL_TBLS.filter(function (t) { return !!L[t]; });
        if (!tblList.length) tblList = ['summary', 'models', 'log'];
        var canArch = !!i.year && (!i.scope || i.scope.mode === 'year');
        if (!canArch && rs.target === 'archive') rs.target = 'live';

        h += '<div class="ar-t"><table><tr><th>الجدول</th><th>في النسخة</th><th>مفقود حالياً</th><th>مطابق</th><th>موجود ومختلف</th></tr>' +
          tblList.map(function (t) {
            var x = L[t] || {};
            return '<tr><td>' + (TBL_AR[t] || t) + '</td><td>' + fmt(x.total) + '</td><td>' + fmt(x.missing) + '</td><td>' + fmt(x.same) + '</td><td class="' + (x.differ ? 'wn' : '') + '">' + fmt(x.differ) + '</td></tr>';
          }).join('') + '</table></div>';

        h += renderPreviewSamples(i);

        h += '<div class="ar-f" data-keep="1" style="margin-top:10px;flex-direction:column;align-items:flex-start"><b>ماذا تريد أن تفعل؟</b>' +
          (canArch ? '<label style="flex-direction:row;gap:6px;color:var(--ink)"><input type="radio" name="ar-tg" value="archive"' + (rs.target === 'archive' ? ' checked' : '') + '> استعادة <b>لقطة الأرشيف</b> للسنة كاملة (آمن: لا يمس البيانات الحيّة)' + (i.archiveExists ? ' — <span class="wn pill">الأرشيف موجود: يتطلب عبارة استبدال</span>' : '') + '</label>' : '') +
          '<label style="flex-direction:row;gap:6px;color:var(--ink)"><input type="radio" name="ar-tg" value="live"' + (rs.target === 'live' ? ' checked' : '') + '> استعادة <b>المفقود فقط</b> إلى البيانات الحيّة (آمن: لا يكتب فوق أي سجل أو إعداد موجود)</label>' +
          '<label style="flex-direction:row;gap:6px;color:var(--ink)"><input type="radio" name="ar-tg" value="live-ow"' + (rs.target === 'live-ow' ? ' checked' : '') + '> استعادة إلى البيانات الحيّة <b>مع الكتابة فوق</b> المختلف (⚠️ خطِر — القديم يُحفظ في تقرير الاستعادة)</label>';
        if (rs.target !== 'archive') {
          h += '<div>الجداول: ' + tblList.map(function (t) {
            return '<label style="flex-direction:row;gap:4px;display:inline-flex;color:var(--ink)"><input type="checkbox" data-art="' + t + '"' + (rs.tables[t] ? ' checked' : '') + '>' + TBL_SHORT[t] + '</label>';
          }).join(' ') + '</div>';
        }
        h += '<label style="flex-direction:row;gap:6px;color:var(--ink)"><input type="checkbox" id="ar-ri"' + (rs.images ? ' checked' : '') + '> استعادة الصور المفقودة (الحالية والقديمة وصور الأنواع — لا تُستبدل صورة موجودة)</label>';
        var need = rs.target === 'live-ow' ? 'استعادة وكتابة فوق' : (rs.target === 'archive' && i.archiveExists ? 'استبدال الأرشيف' : '');
        if (need) h += '<label>اكتب العبارة حرفياً للتأكيد: <b>' + need + '</b><input id="ar-rt" value="' + esc(rs.text) + '" style="min-width:240px"></label>';
        h += '<label style="flex-direction:row;gap:6px;color:var(--ink)"><input type="checkbox" id="ar-rc"' + (rs.confirm ? ' checked' : '') + '> أوافق على تنفيذ الاستعادة المحددة أعلاه</label>' +
          '<div class="bar"><button class="b ' + (rs.target === 'live-ow' ? 'r' : '') + '" data-ar="rgo"' + (AR.busy ? ' disabled' : '') + '>♻️ نفّذ الاستعادة</button>' +
          '<button class="b g" data-ar="xlfromdrive" data-id="' + esc(i.driveFileId || rs.sel) + '" data-nm="' + esc(i.name || '') + '">📊 تصدير Excel من هذه النسخة</button></div></div>';
      }
      h += '</div>';
    }
    if (rs.report) {
      var r = rs.report;
      h += '<div class="ar-c" id="ar-restore-report" style="margin-top:12px"><h3>📋 تقرير الاستعادة</h3><p>' + esc(r.year ? ('السنة ' + r.year) : formatScope(r.scope)) + ' · ' + (r.target === 'archive' ? 'لقطة الأرشيف' : 'البيانات الحيّة (' + (r.mode === 'overwrite' ? 'مع الكتابة فوق' : 'المفقود فقط') + ')') + '</p>' +
        (r.archive ? '<p>استُعيدت لقطة الأرشيف: ' + fmt(r.archive.summary) + ' صف إنتاج · ' + fmt(r.archive.models) + ' موديل · ' + fmt(r.archive.log) + ' ترحيل' + (r.archive.replacedExisting ? ' (استُبدلت لقطة سابقة)' : '') + '</p>' : '') +
        Object.keys(r.tables || {}).map(function (t) {
          var x = r.tables[t];
          if (t === 'settings' && r.mode === 'missing' && x.merged != null) {
            return '<p>' + TBL_SHORT[t] + ': أُضيف <b>' + fmt(x.inserted) + '</b> · دُمجت مفاتيح ناقصة <b>' + fmt(x.merged) + '</b> · بلا تغيير ' + fmt(x.unchanged) + '</p>';
          }
          return '<p>' + (TBL_SHORT[t] || t) + ': أُضيف <b>' + fmt(x.inserted) + '</b> · مطابق ' + fmt(x.same) + ' · موجود ومختلف ' + fmt(x.differ) + (r.mode === 'overwrite' ? ' (استُبدل)' : ' (لم يُمسّ)') + '</p>';
        }).join('') +
        '<p>الصور: استُعيدت <b>' + (r.images ? r.images.restored : 0) + '</b> · موجودة سابقاً ' + (r.images ? r.images.existing : 0) + ' · غير متوفرة ' + (r.images ? r.images.missing : 0) +
        (r.typeImages ? (' | صور الأنواع المستعادة: <b>' + r.typeImages.restored + '</b>') : '') + '</p></div>';
    }
    h += vExcelBox();
    return h;
  }

  /* ---------- الصور (روابط موقّعة 300 ثانية وكاش <= 240 ثانية عبر الخادم) ---------- */
  var ARCH_IMG_CACHE_MS = 240 * 1000;
  function hydrateImgs() {
    var curUid = (C && C.S && C.S.uid) || '';
    document.querySelectorAll('img.ar-th[data-ap]').forEach(function (im) {
      if (im.dataset.ld) return; im.dataset.ld = '1'; var p = im.dataset.ap;
      var set = function (u) { im.src = u; };
      var cached = AR.imgUrls[p];
      if (cached && cached.uid === curUid && cached.exp > Date.now()) return set(cached.u);
      delete AR.imgUrls[p];
      try {
        C.BE.imgUrl(p, { context: 'arch' }).then(function (u) {
          AR.imgUrls[p] = { u: u, exp: Date.now() + ARCH_IMG_CACHE_MS, uid: curUid };
          set(u);
        }, function () { im.style.opacity = '.3'; });
      } catch (e) { }
    });
  }

  /* ---------- العمليات ---------- */
  async function askYear() {
    var cand = (AR.cand || []).filter(function (c) { return !c.archived; });
    if (!cand.length) { C.toast('لا توجد سنة غير مؤرشفة فيها بيانات'); return null; }
    var v = await C.modal('اختر السنة المراد أرشفتها. ستُنسخ سجلاتها إلى الأرشيف ولن يُحذف شيء من النظام الحالي:', { opts: cand.map(function (c) { return [String(c.year), c.year + ' — ' + c.summary + ' صف إنتاج، إجمالي ' + fmt(c.qty)]; }), ok: 'متابعة' });
    return v ? Number(v) : null;
  }
  async function doCreate(y) {
    if (!y) y = await askYear(); if (!y) return;
    if (!(await C.modal('تأكيد أرشفة سنة ' + y + '؟ تُنسخ بياناتها (لقطة) وتبقى بيانات النظام الحالية كما هي دون أي حذف. لا يمكن تكرار أرشفة نفس السنة.', { ok: 'أرشِف الآن' }))) return;
    AR.busy = 'جارٍ إنشاء أرشيف سنة ' + y + '…'; AR.prog = 30; redraw();
    var r = await sb().rpc('silio_archive_create', { p_year: y, p_note: null });
    AR.busy = ''; AR.prog = '';
    if (r.error) { C.toast('تعذّرت الأرشفة: ' + rpcErr(r.error)); redraw(); return; }
    C.toast('✔ تم إنشاء أرشيف ' + y + ' (' + r.data.summary + ' صف، ' + r.data.models + ' موديل)'); AR.year = y; AR.rows = {}; await load(true);
  }
  async function doDelete(y) {
    var t = await C.modal('حذف لقطة أرشيف سنة ' + y + ' (لا يمسّ بيانات النظام الحالية، ولا النسخ في التخزين السحابي). للتأكيد اكتب السنة:', { input: true, ok: 'حذف اللقطة' });
    if (t == null) return; if (String(t).trim() !== String(y)) { C.toast('لم تُكتب السنة بشكل صحيح — أُلغي الحذف'); return; }
    var r = await sb().rpc('silio_archive_delete', { p_year: y });
    if (r.error) { C.toast('تعذّر الحذف: ' + rpcErr(r.error)); return; }
    C.toast('تم حذف لقطة ' + y); AR.rows = {}; await load(true);
  }
  async function doVerify(y) {
    var r = await sb().rpc('silio_archive_verify', { p_year: y });
    if (r.error) C.toast('تعذّر التحقق: ' + rpcErr(r.error)); else C.toast(r.data.ok ? '✔ أرشيف ' + y + ' سليم (البصمة مطابقة)' : '⚠️ أرشيف ' + y + ': البصمة لا تطابق — تواصل مع مالك النظام');
  }
  async function setSugg(y, v) { AR.sugg[y] = v; await sb().from('archive_kv').upsert({ key: 'suggest', data: AR.sugg }, { onConflict: 'key' }); redraw(); }
  async function runBackup(year, source) {
    AR.busy = 'جارٍ تجهيز نسخة سنة ' + year + '…'; AR.prog = 5; redraw();
    try {
      var s = await fn('backup-start', { year: year, source: source }); await drive(s.jobId);
    } catch (e) { C.toast('⚠️ ' + e.message); }
    AR.busy = ''; AR.prog = ''; await refreshJobs(); redraw();
  }
  async function runZipBackup() {
    var sc = currentZipScope();
    if (!sc.tables.length) { AR.zb.busyErr = 'اختر جدولاً واحداً على الأقل'; redraw(); return; }
    AR.zb.busyErr = ''; AR.zb.paused = false; AR.zipResult = null; AR.busy = 'جارٍ تجهيز حزمة ZIP وحفظها في التخزين السحابي…'; AR.prog = 5; redraw();
    try {
      var st = await fn('zip-backup-start', { scope: sc });
      var fin = await drive(st.jobId);
      if (fin && fin.status === 'done' && fin.meta) {
        AR.zipResult = {
          jobId: fin.id,
          driveFileId: fin.meta.driveFileId,
          fileName: fin.meta.fileName,
          size: fin.meta.size || fin.bytes_total,
          createdTime: fin.meta.createdTime || fin.finished_at,
          counts: fin.meta.counts || null,
          totals: fin.meta.totals || null,
          skipped: fin.meta.skipped || 0
        };
        AR.zb.open = false;
        AR.sub = 'drive';
      } else if (fin && fin.error) {
        AR.zb.busyErr = fin.error;
      }
    } catch (e) { AR.zb.busyErr = e.message; C.toast('⚠️ ' + e.message); }
    AR.busy = ''; AR.prog = ''; await refreshJobs(); redraw();
  }
  async function drive(jobId) {
    var lockedRetries = 0;
    for (var i = 0; i < 5000; i++) {
      if (AR.zb.paused) { C.toast('تم إيقاف البث مؤقتاً — يمكنك المتابعة في أي وقت'); return await fn('job-files', { jobId: jobId }).then(function (x) { return x.job; }); }
      var j;
      try {
        var r = await fn('backup-step', { jobId: jobId });
        j = r.job;
        lockedRetries = 0;
      } catch (er) {
        if (er && er.code === 'job_locked' && lockedRetries < 20) {
          lockedRetries++;
          await new Promise(function (ok) { setTimeout(ok, 1500); });
          var jf = await fn('job-files', { jobId: jobId });
          j = jf && jf.job;
          if (!j || j.status === 'running' || j.status === 'pending') continue;
        } else {
          throw er;
        }
      }
      var m = j.meta || {};
      if (m.format === 'zip') {
        var ph = { init: 'تحضير…', rows: 'ضغط وتدفق السجلات…', images: 'تضمين الصور…', type_images: 'تضمين صور الأنواع…', finalize: 'إغلاق ZIP…', commit_init: 'تجهيز الحزمة للرفع…', commit: 'رفع واعتماد الحزمة عبر TUS…', verify: 'التحقق من سلامة الحزمة…' }[m.phase] || 'تجهيز حزمة ZIP…';
        AR.prog = m.phase === 'verify' ? 97 : (m.phase === 'commit' ? 92 : (m.phase === 'commit_init' || m.phase === 'finalize' ? 86 : Math.min(82, 10 + (i * 8))));
        AR.busy = ph + (j.bytes_done ? (' (' + mb(j.bytes_done) + ')') : '');
      } else {
        AR.prog = j.files_total ? Math.max(5, Math.round(j.files_done / j.files_total * 100)) : 10;
        AR.busy = 'رفع الملفات… ' + j.files_done + '/' + j.files_total;
      }
      redraw();
      if (j.status !== 'running' && j.status !== 'pending') {
        C.toast(j.status === 'done' ? '✔ اكتملت النسخة الاحتياطية' : '⚠️ لم تكتمل: ' + (j.error || ''));
        return j;
      }
    }
    return null;
  }
  async function downloadZip(driveFileId, fileName, fileSize) {
    AR.busy = 'تجهيز رابط تنزيل ZIP مؤقت…'; redraw();
    try {
      var res = await fn('download-token', { driveFileId: driveFileId, fileName: fileName || undefined, fileSize: fileSize ? Number(fileSize) : undefined });
      AR.lastDownloadUrl = res.downloadUrl;
      var a = document.createElement('a');
      a.href = res.downloadUrl;
      a.download = res.fileName || fileName || 'silio-backup.zip';
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { a.remove(); }, 1500);
      C.toast('✔ بدأ تنزيل: ' + (res.fileName || 'silio-backup.zip'));
    } catch (e) { C.toast('⚠️ ' + e.message); }
    AR.busy = ''; redraw();
  }
  async function loadExcelFromDrive(driveFileId, label) {
    if (!window.SILIO_XLSX) { C.toast('وحدة Excel غير محمّلة'); return; }
    AR.busy = 'قراءة جداول النسخة لتجهيز ملفات Excel…'; AR.xl.err = ''; redraw();
    try {
      var res = await fn('excel-data', { driveFileId: driveFileId, manifestId: driveFileId });
      var books = await window.SILIO_XLSX.buildAllWorkbooks(res.data, { scope: res.scope });
      var bundleBlob = await window.SILIO_XLSX.buildBundleZip(books);
      AR.xl = { sourceLabel: label || res.name || driveFileId, scope: res.scope, counts: res.counts, books: books, bundleBlob: bundleBlob, err: '' };
      C.toast('✔ تم تجهيز ملفات Excel الخمسة');
    } catch (e) { AR.xl.err = e.message; C.toast('⚠️ ' + e.message); }
    AR.busy = ''; redraw();
  }
  async function loadExcelFromLocalZip(file) {
    if (!file || !window.SILIO_XLSX) return;
    AR.busy = 'تحليل ملف ZIP المحلي بدون تعديله…'; AR.xl.err = ''; redraw();
    try {
      var buf = await file.arrayBuffer();
      var parsed = await window.SILIO_XLSX.readLocalBackupZip(buf, file.name);
      var books = await window.SILIO_XLSX.buildAllWorkbooks(parsed.tables, { scope: parsed.scope });
      var bundleBlob = await window.SILIO_XLSX.buildBundleZip(books);
      AR.xl = { sourceLabel: 'ملف محلي: ' + parsed.name, scope: parsed.scope, counts: parsed.counts, books: books, bundleBlob: bundleBlob, err: '' };
      C.toast('✔ جاهز لتصدير 5 ملفات Excel من الأرشيف المحلي');
    } catch (e) { AR.xl.err = e.message; C.toast('⚠️ ' + e.message); }
    AR.busy = ''; redraw();
  }
  /* ---------- الأحداث ---------- */
  var bound = false;
  function bindEvents() {
    if (bound) return; bound = true;
    document.addEventListener('click', async function (e) {
      var t = e.target.closest && e.target.closest('[data-ar]'); if (!t || !C) return;
      var a = t.dataset.ar, y = Number(t.dataset.y), adm = isAdm();
      try {
        if (a === 'sub') { AR.sub = t.dataset.v; if (AR.sub === 'drive' || AR.sub === 'restore') loadDrive(); redraw(); }
        else if (a === 'reload') { AR.rows = {}; AR.inited = false; load(true); }
        else if (a === 'open' || a === 'yr') { AR.year = y; AR.sub = 'year'; AR.f.limit = 200; redraw(); }
        else if (a === 'yn') { var ys = AR.years.map(function (z) { return z.year; }), i = ys.indexOf(AR.year) + Number(t.dataset.v); if (ys[i] != null) { AR.year = ys[i]; redraw(); } }
        else if (a === 'tbl') { AR.f.tbl = t.dataset.v; AR.f.limit = 200; redraw(); }
        else if (a === 'more') { AR.f.limit += 300; redraw(); }
        else if (a === 'cmpt') { var k = AR.cmp.indexOf(y); if (k >= 0) { if (AR.cmp.length > 2) AR.cmp.splice(k, 1); else C.toast('اختر سنتين على الأقل'); } else AR.cmp.push(y); redraw(); }
        else if (a === 'verify') doVerify(y);
        else if (!adm) return;
        else if (a === 'mk') doCreate(y || null);
        else if (a === 'del') doDelete(y);
        else if (a === 'snooze') setSugg(y, Date.now() + 7 * 864e5);
        else if (a === 'ignore') setSugg(y, 'ignore');
        else if (a === 'readall') { await sb().from('archive_notifications').update({ read: true }).eq('read', false); AR.notifs.forEach(function (n) { n.read = true; }); redraw(); }
        else if (a === 'rdrive') { AR.drive = null; AR.driveErr = ''; redraw(); loadDrive(); }
        else if (a === 'saveSch') { try { var g = function (id) { return document.getElementById(id).value; }; var r = await fn('save-schedule', { schedule: { mode: g('ar-sm'), hour: Number(g('ar-sh')), dow: Number(g('ar-sd')), dom: Number(g('ar-sg')), tz: (AR.drive && AR.drive.schedule && AR.drive.schedule.tz) || 'Africa/Cairo' } }); AR.drive.schedule = r.schedule; C.toast('✔ حُفظ جدول النسخ'); AR.tick || startTick(); redraw(); } catch (er) { C.toast('⚠️ ' + er.message); } }
        else if (a === 'bk') runBackup(y, t.dataset.s);
        else if (a === 'bknow') { var v = document.getElementById('ar-bs').value.split(':'); runBackup(Number(v[1]), v[0] === 'l' ? 'live' : 'archive'); }
        else if (a === 'zipopen') { AR.zb.open = true; AR.zb.summary = null; AR.zb.busyErr = ''; if (!AR.drive && !AR.driveErr) loadDrive(); redraw(); }
        else if (a === 'zipclose') { AR.zb.open = false; AR.zb.busyErr = ''; redraw(); }
        else if (a === 'zippause') { AR.zb.paused = true; }
        else if (a === 'zipcheck') {
          AR.zb.busyErr = '';
          try { AR.zb.summary = await fn('scope-summary', { scope: currentZipScope() }); } catch (er) { AR.zb.busyErr = er.message; C.toast('⚠️ ' + er.message); }
          redraw();
        }
        else if (a === 'zipgo') runZipBackup();
        else if (a === 'zipdl') downloadZip(t.dataset.id, t.dataset.nm, t.dataset.sz);
        else if (a === 'xlfromdrive') loadExcelFromDrive(t.dataset.id, t.dataset.nm);
        else if (a === 'xlbundle') { if (AR.xl.bundleBlob && window.SILIO_XLSX) window.SILIO_XLSX.downloadBlob(AR.xl.bundleBlob, 'silio-excel-bundle.zip'); }
        else if (a === 'xlsingle') {
          var bk = (AR.xl.books || []).filter(function (x) { return x.target === t.dataset.t; })[0];
          if (bk && window.SILIO_XLSX) window.SILIO_XLSX.downloadBlob(bk.blob, bk.fileName);
        }
        else if (a === 'retry') { if (AR.busy) return; AR.busy = 'إعادة المحاولة…'; AR.prog = 10; redraw(); try { var rr = await fn('backup-retry', { jobId: t.dataset.j }); var finR = (rr.job && rr.job.status !== 'running' && rr.job.status !== 'pending') ? rr.job : await drive(rr.jobId); if (finR && finR.status === 'done' && finR.meta && finR.meta.format === 'zip') AR.zipResult = { jobId: finR.id, driveFileId: finR.meta.driveFileId, fileName: finR.meta.fileName, size: finR.meta.size || finR.bytes_total, createdTime: finR.meta.createdTime, counts: finR.meta.counts }; } catch (er) { C.toast('⚠️ ' + er.message); } AR.busy = ''; await refreshJobs(); redraw(); }
        else if (a === 'resume') { AR.zb.paused = false; AR.busy = 'متابعة الرفع…'; redraw(); try { var finM = await drive(t.dataset.j); if (finM && finM.status === 'done' && finM.meta && finM.meta.format === 'zip') AR.zipResult = { jobId: finM.id, driveFileId: finM.meta.driveFileId, fileName: finM.meta.fileName, size: finM.meta.size || finM.bytes_total, createdTime: finM.meta.createdTime, counts: finM.meta.counts }; } catch (er) { C.toast('⚠️ ' + er.message); } AR.busy = ''; await refreshJobs(); redraw(); }
        else if (a === 'jf') { var f = await fn('job-files', { jobId: t.dataset.j }); document.getElementById('ar-jf').innerHTML = '<div class="ar-t" style="margin-top:8px"><table><tr><th>الملف</th><th>الحالة</th><th>الحجم</th><th>محاولات</th><th>الخطأ</th></tr>' + f.files.map(function (x) { return '<tr><td dir="ltr" style="text-align:left">' + esc(x.path) + '</td><td class="' + (x.status === 'done' ? 'ok' : x.status === 'failed' ? 'bd' : 'wn') + '">' + x.status + '</td><td>' + mb(x.size) + '</td><td>' + x.attempts + '</td><td style="white-space:normal">' + esc(x.error || '') + '</td></tr>'; }).join('') + '</table></div>'; }
        else if (a === 'rlist') {
          AR.busy = 'قراءة قائمة النسخ من التخزين…'; redraw();
          try {
            var lb = await fn('list-backups');
            var zs = (lb.zipBackups || []).map(function (z) { return Object.assign({}, z, { format: 'zip', manifestId: z.driveFileId }); });
            var leg = (lb.backups || []).map(function (b) { return Object.assign({}, b, { format: b.format || 'legacy' }); });
            AR.rs.list = zs.concat(leg);
          } catch (er) { C.toast('⚠️ ' + er.message); }
          AR.busy = ''; redraw();
        }
        else if (a === 'rins') {
          AR.busy = 'جارٍ فحص النسخة ومعاينة محتوياتها عبر Range…'; AR.rs.sel = t.dataset.m; AR.rs.selFmt = t.dataset.fmt || 'legacy';
          AR.rs.report = null; AR.rs.confirm = false; AR.rs.text = ''; AR.rs.prevTbl = '';
          if (AR.sub !== 'restore') AR.sub = 'restore';
          redraw();
          try {
            var insp = await fn('inspect-backup', { manifestId: AR.rs.sel, driveFileId: AR.rs.sel });
            AR.rs.insp = insp;
            var tblKeys = Object.keys(insp.live || {});
            AR.rs.tables = {};
            (tblKeys.length ? tblKeys : ['summary', 'models', 'log']).forEach(function (tk) { AR.rs.tables[tk] = 1; });
            var canArch = !!insp.year && (!insp.scope || insp.scope.mode === 'year');
            AR.rs.target = canArch ? 'archive' : 'live';
          } catch (er) { AR.rs.insp = null; C.toast('⚠️ ' + er.message); }
          AR.busy = ''; redraw();
        }
        else if (a === 'rsprev') { AR.rs.prevTbl = t.dataset.t; redraw(); }
        else if (a === 'rgo') restore();
      } catch (er) { console.error(er); C.toast('⚠️ ' + (er.message || er)); }
    });
    document.addEventListener('input', function (e) {
      var t = e.target; if (!C) return;
      if (t.dataset && t.dataset.arf) { AR.f[t.dataset.arf] = t.value; AR.f.limit = 200; var box = document.getElementById('ar-res'), rows = AR.rows[AR.year]; if (box && rows) box.innerHTML = resHtml(rows), hydrateImgs(); }
      else if (t.id === 'ar-rt') AR.rs.text = t.value;
      else if (t.id === 'ar-zbf') AR.zb.from = t.value;
      else if (t.id === 'ar-zbt') AR.zb.to = t.value;
    });
    document.addEventListener('change', function (e) {
      var t = e.target; if (!C || !t) return;
      if (t.dataset && t.dataset.arf === 'status') { AR.f.status = t.value; redraw(); }
      else if (t.name === 'ar-tg') { AR.rs.target = t.value; AR.rs.text = ''; AR.rs.confirm = false; redraw(); }
      else if (t.dataset && t.dataset.art) AR.rs.tables[t.dataset.art] = t.checked ? 1 : 0;
      else if (t.id === 'ar-ri') AR.rs.images = t.checked;
      else if (t.id === 'ar-rc') AR.rs.confirm = t.checked;
      else if (t.id === 'ar-zbm') { AR.zb.mode = t.value; AR.zb.summary = null; redraw(); }
      else if (t.id === 'ar-zby') { AR.zb.year = t.value; AR.zb.summary = null; }
      else if (t.id === 'ar-zbs') { AR.zb.source = t.value; AR.zb.summary = null; }
      else if (t.id === 'ar-zbse') { AR.zb.season = t.value; AR.zb.summary = null; }
      else if (t.id === 'ar-zbf') { AR.zb.from = t.value; AR.zb.summary = null; }
      else if (t.id === 'ar-zbt') { AR.zb.to = t.value; AR.zb.summary = null; }
      else if (t.id === 'ar-zbimg') { AR.zb.includeImages = t.checked; AR.zb.summary = null; }
      else if (t.id === 'ar-zbund') { AR.zb.incUndatedDaily = t.checked; AR.zb.summary = null; }
      else if (t.dataset && t.dataset.zbt) { AR.zb.tables[t.dataset.zbt] = t.checked ? 1 : 0; AR.zb.summary = null; }
      else if (t.id === 'ar-xlzip') { if (t.files && t.files[0]) loadExcelFromLocalZip(t.files[0]); }
    });
  }
  async function restore() {
    var rs = AR.rs, i = rs.insp; if (!i || !i.ok) return;
    if (!rs.confirm) { C.toast('فعّل خانة الموافقة أولاً'); return; }
    var body = {
      manifestId: rs.sel,
      driveFileId: rs.sel,
      confirm: true,
      images: rs.images,
      target: rs.target === 'archive' ? 'archive' : 'live',
      mode: rs.target === 'live-ow' ? 'overwrite' : 'missing',
      tables: Object.keys(rs.tables).filter(function (t) { return rs.tables[t]; })
    };
    if (rs.target === 'live-ow') body.confirmText = rs.text;
    if (rs.target === 'archive' && i.archiveExists) { body.replaceArchive = true; body.confirmText = rs.text; }
    if (body.target === 'live' && !body.tables.length) { C.toast('اختر جدولاً واحداً على الأقل'); return; }

    AR.busy = 'جارٍ الاستعادة…'; AR.prog = 10; redraw();
    try {
      if (i.format === 'zip' || rs.selFmt === 'zip') {
        var st = await fn('restore-start', body);
        var j = st.job;
        for (var step = 0; step < 5000; step++) {
          var sr = await fn('restore-step', { jobId: st.jobId });
          j = sr.job;
          AR.prog = j.files_total ? Math.max(10, Math.round(j.files_done / j.files_total * 100)) : 50;
          AR.busy = 'استعادة السجلات والصور من ZIP… ' + (j.files_done || 0) + '/' + (j.files_total || 0);
          redraw();
          if (j.status === 'done') {
            rs.report = (j.meta && j.meta.report) || {};
            break;
          }
          if (j.status === 'failed') throw new Error(j.error || 'فشلت الاستعادة');
        }
      } else {
        var r = await fn('restore-apply', body);
        rs.report = r.report;
      }
      rs.confirm = false; rs.text = ''; C.toast('✔ تمت الاستعادة'); AR.rows = {}; await load(true); await refreshJobs();
    } catch (e) { C.toast('⚠️ ' + e.message); }
    AR.busy = ''; AR.prog = ''; redraw();
  }
})();
