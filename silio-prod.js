/* =====================================================================
   silio-prod.js — لوحة متابعة الإنتاج + متابعة الموديلات المتأخرة
   إضافة مستقلة: لا تغيّر أي جدول ولا أي حقل قائم. تقرأ من الملخص الشهري والموديلات الحالية،
   وتحفظ المستهدفات ومدد التأخير داخل مفتاح جديد «prod» في سجل إعدادات الموسم (settings/main) فقط.
   لا يوجد هنا أي تقرير أو ترتيب أو إحصاء لإنتاج العمّال.
   ===================================================================== */
(function () {
  'use strict';
  var C = null, P = window.SILIO_PROD = {};
  var DEF = { targets: { d: 0, w: 0, m: 0 }, late: { idle: 3, max: 14, byKind: {}, skipFri: false } };
  var KIND = { set: 'ترنج', shirt: 'تيشرت', pants: 'بنطلون', other: 'أخرى' };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmt = function (n) { return (Math.round(Number(n) || 0)).toLocaleString('en-US'); };
  var p2 = function (n) { return String(n).padStart(2, '0'); };
  var iso = function (d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  var dn = function (s) { var a = String(s).slice(0, 10).split('-'); return Math.round(Date.UTC(+a[0], +a[1] - 1, +a[2]) / 864e5); };
  var fromDn = function (n) { var d = new Date(n * 864e5); return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate()); };
  var DAYN = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  var X = function () { return window.SILIO_EXT; };

  var perPick = 'month', showAll = false, draftT = null, draftL = null, toasted = false;

  P.bind = function (ctx) { C = ctx; bindEvents(); };
  P.ready = function () { return !!C && !!X() && X().ready(); };

  /* ---------- الإعدادات (مدمجة مع الافتراضي) ---------- */
  function saved() {
    var p = (C.S.settings && C.S.settings.prod) || {};
    var t = Object.assign({}, DEF.targets, p.targets || {});
    var l = Object.assign({}, DEF.late, p.late || {});
    l.byKind = Object.assign({}, (p.late && p.late.byKind) || {});
    return { targets: t, late: l };
  }
  function cfg() { var s = saved(); return { targets: draftT || s.targets, late: draftL || s.late }; }
  var num = function (v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.round(n) : 0; };

  /* ---------- الإنتاج من الملخص الشهري ---------- */
  function data() {
    var ix = X()._ix(), tot = {}, mod = {};
    ix.all.forEach(function (r) { tot[r.d] = (tot[r.d] || 0) + r.q; (mod[r.code] || (mod[r.code] = {}))[r.d] = (mod[r.code][r.d] || 0) + r.q; });
    var disp = {};                                   // الأكواد مُطبَّعة داخلياً (أحرف صغيرة): نعرض الاسم كما كُتب
    C.S.summary.forEach(function (r) { var k = C.Core.nm(r.m); if (k && !disp[k]) disp[k] = String(r.m).trim(); });
    C.S.models.forEach(function (m) { var k = C.Core.nm(m.code); if (k) disp[k] = String(m.code).trim(); });
    return { ix: ix, tot: tot, mod: mod, disp: disp };
  }
  function sumRange(tot, a, b) { var s = 0; for (var d = dn(a); d <= dn(b); d++) s += tot[fromDn(d)] || 0; return s; }
  function periods() {
    var now = new Date(), t = iso(now), td = dn(t);
    var ws = fromDn(td - ((now.getDay() + 1) % 7));              // الأسبوع يبدأ السبت
    var ms = t.slice(0, 8) + '01';
    var me = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    var we = fromDn(dn(ws) + 6), mEnd = t.slice(0, 8) + p2(me);
    return { t: t, ws: ws, we: we, ms: ms, me: mEnd, wLeft: dn(we) - td, mLeft: dn(mEnd) - td };
  }

  /* ---------- مكوّنات الرسم ---------- */
  var CSS = '<style>.px-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin-bottom:12px}' +
    '.px-c{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}.px-c h3{margin:0 0 6px;font-size:14px;color:var(--nav)}' +
    '.px-big{font-size:28px;font-weight:800;line-height:1.2}.px-s{font-size:12px;color:var(--mut)}' +
    '.px-tr{height:14px;background:var(--hd);border-radius:8px;overflow:hidden;margin:8px 0 4px}.px-tr i{display:block;height:100%;border-radius:8px}' +
    '.px-ok{background:var(--ok)}.px-mid{background:var(--gold)}.px-lo{background:var(--bad)}' +
    '.px-cols{display:flex;align-items:flex-end;gap:4px;height:170px;padding:4px 0;direction:ltr}.px-col{flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;min-width:0}' +
    '.px-col b{font-size:10px;color:var(--ink)}.px-col i{display:block;width:100%;border-radius:4px 4px 0 0;background:var(--blue);min-height:2px}.px-col.now i{background:var(--teal)}.px-col span{font-size:10px;color:var(--mut);margin-top:2px;white-space:nowrap}' +
    '.px-row{display:grid;grid-template-columns:minmax(80px,150px) 1fr 90px;gap:8px;align-items:center;margin:4px 0;font-size:13px}.px-row .px-tr{margin:0;height:12px}' +
    '.px-set{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}.px-set label{display:flex;flex-direction:column;font-size:12px;color:var(--mut);gap:2px}.px-set input{width:110px;padding:5px;border:1px solid var(--line);border-radius:6px;font:inherit;background:var(--inp);color:var(--ink)}' +
    '.px-al{border-radius:8px;padding:10px 14px;margin-bottom:10px;font-weight:700;border:2px solid var(--bad);background:var(--badbg);color:var(--bad)}.px-al.w{border-color:var(--warn);background:var(--warnbg);color:var(--warn)}.px-al.k{border-color:var(--ok);background:var(--okbg);color:var(--ok)}' +
    '.px-bd{display:inline-block;min-width:18px;padding:0 5px;margin-inline-start:5px;border-radius:9px;background:var(--bad);color:#fff;font-size:11px;font-weight:800;text-align:center}' +
    '.px-sv{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;font-weight:700}.px-sv.r{background:var(--badbg);color:var(--bad)}.px-sv.o{background:var(--warnbg);color:var(--warn)}' +
    '@media(max-width:560px){.px-row{grid-template-columns:90px 1fr 70px}.px-big{font-size:24px}}</style>';

  function prog(done, target) {
    if (!target) return '<div class="px-s">لم يُحدَّد مستهدف — أدخله من «إعدادات المستهدف» أدناه</div>';
    var pc = done / target * 100, cls = pc >= 100 ? 'px-ok' : pc >= 70 ? 'px-mid' : 'px-lo';
    return '<div class="px-tr"><i class="' + cls + '" style="width:' + Math.min(100, pc).toFixed(1) + '%"></i></div>' +
      '<div class="px-s">المستهدف <b>' + fmt(target) + '</b> · نسبة التحقيق <b>' + pc.toFixed(1) + '%</b> · ' +
      (done >= target ? 'تجاوز المستهدف بـ <b>' + fmt(done - target) + '</b>' : 'المتبقي <b>' + fmt(target - done) + '</b>') + '</div>';
  }
  function card(title, done, target, extra) {
    return '<div class="px-c"><h3>' + title + '</h3><div class="px-big">' + fmt(done) + '</div>' + prog(done, target) + (extra ? '<div class="px-s">' + extra + '</div>' : '') + '</div>';
  }
  function perDay(target, done, left) { return target && left > 0 && target > done ? 'المطلوب يومياً للأيام المتبقية (' + left + '): <b>' + fmt((target - done) / left) + '</b>' : ''; }

  /* ---------- لوحة متابعة الإنتاج ---------- */
  P.vProd = function () {
    var D = data(), pr = periods(), c = cfg(), can = C.can('prod.set');
    var dayQ = D.tot[pr.t] || 0, weekQ = sumRange(D.tot, pr.ws, pr.t), monQ = sumRange(D.tot, pr.ms, pr.t);
    var h = CSS + '<h2>لوحة متابعة الإنتاج — ' + esc(C.seasonName ? C.seasonName() : '') + '</h2>';
    var late = lateList();
    if (late.items.length) h += '<div class="px-al' + (late.items.some(function (x) { return x.sev === 'r'; }) ? '' : ' w') + '">⚠️ ' + late.items.length + ' موديل متأخر ويحتاج متابعة <button class="b g" data-px="go">فتح متابعة الموديلات المتأخرة</button></div>';
    var unx = C.S.daily.reduce(function (s, r) { return s + (Number(r.q) || 0); }, 0);
    h += '<div class="px-g">' +
      card('إنتاج اليوم · ' + DAYN[new Date().getDay()] + ' ' + pr.t, dayQ, num(c.targets.d), unx ? 'غير مُرحَّل بعد من «الإنتاج اليومي»: <b>' + fmt(unx) + '</b> (لا يُحسب هنا حتى يُرحَّل)' : '') +
      card('إنتاج الأسبوع (' + pr.ws + ' ← ' + pr.we + ')', weekQ, num(c.targets.w), perDay(num(c.targets.w), weekQ, pr.wLeft)) +
      card('إنتاج الشهر (' + pr.t.slice(0, 7) + ')', monQ, num(c.targets.m), perDay(num(c.targets.m), monQ, pr.mLeft)) + '</div>';

    /* مقارنة اليوم بالأيام السابقة */
    var days = [], i;
    for (i = 13; i >= 0; i--) { var d = fromDn(dn(pr.t) - i); days.push({ d: d, q: D.tot[d] || 0, wd: new Date(d + 'T00:00:00').getDay() }); }
    var prev = days.slice(0, 13).filter(function (x) { return x.q > 0; }).slice(-7);
    var avg = prev.length ? prev.reduce(function (s, x) { return s + x.q; }, 0) / prev.length : 0, yq = days[12].q;
    var mx = Math.max.apply(null, days.map(function (x) { return x.q; }).concat([num(c.targets.d), 1]));
    var diff = function (a, b, lbl) { if (!b) return '<div class="px-s">' + lbl + ': لا توجد بيانات كافية</div>'; var v = (a - b) / b * 100; return '<div>' + lbl + ': <b>' + fmt(b) + '</b> — اليوم ' + (v >= 0 ? '▲ أعلى بنسبة ' : '▼ أقل بنسبة ') + '<b style="color:var(--' + (v >= 0 ? 'ok' : 'bad') + ')">' + Math.abs(v).toFixed(1) + '%</b></div>'; };
    h += '<div class="px-c" style="margin-bottom:12px"><h3>مقارنة اليوم بآخر 14 يوماً</h3>' + diff(dayQ, yq, 'أمس') + diff(dayQ, avg, 'متوسط آخر ' + prev.length + ' أيام عمل سابقة') +
      '<div class="px-cols">' + days.map(function (x, k) {
        return '<div class="px-col' + (k === 13 ? ' now' : '') + '" title="' + x.d + ' · ' + DAYN[x.wd] + '"><b>' + (x.q ? fmt(x.q) : '') + '</b><i style="height:' + Math.max(1, x.q / mx * 125).toFixed(0) + 'px"></i><span>' + x.d.slice(8) + '/' + x.d.slice(5, 7) + '</span></div>';
      }).join('') + '</div>' + (num(c.targets.d) ? '<div class="px-s">المستهدف اليومي: ' + fmt(num(c.targets.d)) + '</div>' : '') + '</div>';

    /* إجمالي كل موديل */
    var from = { today: pr.t, week: pr.ws, month: pr.ms, all: '0000-00-00' }[perPick] || pr.ms;
    var rows = Object.keys(D.mod).map(function (code) { var s = 0; Object.keys(D.mod[code]).forEach(function (d) { if (d >= from && d <= pr.t) s += D.mod[code][d]; }); return [D.disp[code] || code, s]; })
      .filter(function (x) { return x[1] > 0; }).sort(function (a, b) { return b[1] - a[1]; });
    var tot = rows.reduce(function (s, x) { return s + x[1]; }, 0), mm = rows.length ? rows[0][1] : 1, lim = showAll ? rows.length : 15;
    var seg = [['today', 'اليوم'], ['week', 'الأسبوع'], ['month', 'الشهر'], ['all', 'كل الموسم']].map(function (x) { return '<button class="' + (perPick === x[0] ? 'on' : '') + '" data-px="per" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('');
    h += '<div class="px-c" style="margin-bottom:12px"><h3>إجمالي إنتاج كل موديل</h3><div class="seg" style="margin-bottom:8px"><span class="segl">الفترة</span>' + seg + '</div>' +
      (rows.length ? rows.slice(0, lim).map(function (x) { return '<div class="px-row"><span>' + esc(x[0]) + '</span><div class="px-tr"><i style="background:var(--blue);width:' + Math.max(1, x[1] / mm * 100).toFixed(1) + '%"></i></div><span><b>' + fmt(x[1]) + '</b> · ' + (x[1] / tot * 100).toFixed(1) + '%</span></div>'; }).join('') +
        (rows.length > 15 ? '<button class="b g" data-px="all" style="margin-top:6px">' + (showAll ? 'عرض الأعلى 15 فقط' : 'عرض كل الموديلات (' + rows.length + ')') + '</button>' : '') +
        '<div class="px-s" style="margin-top:6px">الإجمالي: <b>' + fmt(tot) + '</b> قطعة في ' + rows.length + ' موديل</div>' : '<p class="mut">لا يوجد إنتاج في هذه الفترة.</p>') + '</div>';

    /* إعدادات المستهدف */
    h += '<div class="px-c"><h3>⚙️ إعدادات المستهدف (قطع) — خاصة بهذا الموسم</h3><div class="px-set">' +
      [['d', 'اليومي'], ['w', 'الأسبوعي'], ['m', 'الشهري']].map(function (x) { return '<label>' + x[1] + '<input type="number" min="0" inputmode="numeric" data-pxin="t" data-k="' + x[0] + '" value="' + (num(c.targets[x[0]]) || '') + '"' + (can ? '' : ' disabled') + '></label>'; }).join('') +
      '<button class="b" data-px="savet"' + (can ? '' : ' disabled') + '>حفظ المستهدفات</button></div><div class="px-s" style="margin-top:6px">اتركه فارغاً أو 0 لعدم تحديد مستهدف. الأسبوع يبدأ السبت.</div></div>';
    return h;
  };

  /* ---------- الموديلات المتأخرة ---------- */
  function lateList() {
    var D = data(), pr = periods(), L = cfg().late, td = dn(pr.t), items = [], notStarted = 0, E = X();
    var fri = function (a, b) { var n = 0; for (var d = a + 1; d <= b; d++) if (new Date(d * 864e5).getUTCDay() === 5) n++; return n; };
    C.S.models.forEach(function (m) {
      if (m.done) return;
      var code = C.Core.nm(m.code), dates = (D.mod[code] || {}), ds = Object.keys(dates).sort(), last = ds.length ? ds[ds.length - 1] : null;
      var cs = E.cyclesOf(m), oc = null; for (var i = cs.length - 1; i >= 0; i--) { if (!cs[i].end) { oc = cs[i]; break; } }
      var st = oc ? E.cycleStats(m, oc) : null;
      if (!last && !st) { notStarted++; return; }
      var kind = D.ix.kinds[code] || m.kind || 'other', why = [], delay = 0;
      var idleLim = num(L.idle), maxLim = num((L.byKind && L.byKind[kind]) || L.max);
      var idle = last ? (td - dn(last)) - (L.skipFri ? fri(dn(last), td) : 0) : null;
      if (idleLim && idle != null && idle >= idleLim) { why.push('بلا إنتاج منذ ' + idle + ' يوم (الحد ' + idleLim + ')'); delay = Math.max(delay, idle - idleLim + 1); }
      if (maxLim && st && st.days >= maxLim) { why.push('مدته ' + st.days + ' يوم وتجاوز المستهدف (' + maxLim + ')'); delay = Math.max(delay, st.days - maxLim + 1); }
      if (!why.length) return;
      var ratio = Math.max(idleLim && idle != null ? idle / idleLim : 0, maxLim && st ? st.days / maxLim : 0);
      items.push({ m: m, code: m.code, kind: kind, last: last, idle: idle, days: st ? st.days : null, qty: st ? st.qty : null, why: why, delay: delay, sev: ratio >= 2 ? 'r' : 'o' });
    });
    items.sort(function (a, b) { return b.delay - a.delay || (b.idle || 0) - (a.idle || 0); });
    return { items: items, notStarted: notStarted };
  }

  P.vLate = function () {
    if (!P.ready()) return '';
    var R = lateList(), c = cfg(), L = c.late, can = C.can('late.set'), it = R.items;
    var h = CSS + '<h2>متابعة الموديلات المتأخرة</h2>';
    h += it.length ? '<div class="px-al' + (it.some(function (x) { return x.sev === 'r'; }) ? '' : ' w') + '">⚠️ تنبيه: ' + it.length + ' موديل متأخر — الأكثر تأخراً: ' + esc(it[0].code) + '</div>' : '<div class="px-al k">✔ لا توجد موديلات متأخرة حسب الحدود الحالية.</div>';
    if (it.length) {
      h += '<div class="grid"><table><thead><tr><th>#</th><th>الموديل</th><th>النوع</th><th>آخر إنتاج</th><th>أيام بلا إنتاج</th><th>مدة الدورة الحالية</th><th>الكمية</th><th>سبب التنبيه</th><th>التأخير</th></tr></thead><tbody>' +
        it.map(function (x, i) {
          return '<tr><td class="rn">' + (i + 1) + '</td><td><b>' + esc(x.code) + '</b></td><td>' + esc(KIND[x.kind] || 'أخرى') + '</td><td>' + (x.last || '—') + '</td><td>' + (x.idle == null ? '—' : x.idle) + '</td><td>' + (x.days == null ? '—' : x.days + ' يوم') + '</td><td>' + (x.qty == null ? '—' : fmt(x.qty)) + '</td><td>' + x.why.map(esc).join('<br>') + '</td><td><span class="px-sv ' + x.sev + '">' + (x.sev === 'r' ? 'حرج · ' : '') + x.delay + ' يوم</span></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (R.notStarted) h += '<div class="px-s" style="margin:6px 0">' + R.notStarted + ' موديل في النواقص لم يبدأ إنتاجه بعد (غير محسوب كمتأخر).</div>';
    var kinds = [['shirt', 'تيشرت'], ['pants', 'بنطلون'], ['set', 'ترنج']];
    h += '<div class="px-c" style="margin-top:12px"><h3>⚙️ إعدادات مدة التأخير</h3><div class="px-set">' +
      '<label>تنبيه عند بقاء الموديل بلا إنتاج (أيام)<input type="number" min="0" data-pxin="l" data-k="idle" value="' + (num(L.idle) || '') + '"' + (can ? '' : ' disabled') + '></label>' +
      '<label>المدة المستهدفة لإكمال الموديل (أيام)<input type="number" min="0" data-pxin="l" data-k="max" value="' + (num(L.max) || '') + '"' + (can ? '' : ' disabled') + '></label></div>' +
      '<div class="px-s" style="margin:8px 0 4px">مدة مستهدفة خاصة بنوع معيّن (اختياري — تغلب المدة العامة):</div><div class="px-set">' +
      kinds.map(function (k) { return '<label>' + k[1] + '<input type="number" min="0" data-pxin="lk" data-k="' + k[0] + '" value="' + (num(L.byKind && L.byKind[k[0]]) || '') + '"' + (can ? '' : ' disabled') + '></label>'; }).join('') + '</div>' +
      '<label style="display:flex;gap:6px;align-items:center;margin:10px 0"><input type="checkbox" data-pxin="lf"' + (L.skipFri ? ' checked' : '') + (can ? '' : ' disabled') + '> عدم احتساب يوم الجمعة ضمن أيام «بلا إنتاج»</label>' +
      '<button class="b" data-px="savel"' + (can ? '' : ' disabled') + '>حفظ الإعدادات</button>' +
      '<div class="px-s" style="margin-top:6px">0 أو فارغ = إيقاف ذلك التنبيه. «آخر إنتاج» من الملخص الشهري، و«مدة الدورة» من دورة القص المفتوحة للموديل.</div></div>';
    return h;
  };

  /* ---------- بعد كل رسم: شارة عدد المتأخر + تنبيه مرة واحدة ---------- */
  P.afterRender = function () {
    if (!P.ready()) return;
    var btn = document.querySelector('#tabs button[data-t="late"]'); if (!btn) return;
    var n = 0; try { n = lateList().items.length; } catch (e) { return; }
    var old = btn.querySelector('.px-bd'); if (old) old.remove();
    if (n) { var s = document.createElement('span'); s.className = 'px-bd'; s.textContent = n; btn.appendChild(s); }
    if (n && !toasted && C.S.loaded && C.S.loaded.models && C.S.loaded.summary) { toasted = true; C.toast('⚠️ ' + n + ' موديل متأخر — افتح «متابعة الموديلات المتأخرة»'); }
  };

  /* ---------- الأحداث (تفويض على المستند حتى لا نلمس معالج التطبيق) ---------- */
  var bound = false;
  function bindEvents() {
    if (bound) return; bound = true;
    document.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-px]'); if (!t || !C) return;
      var a = t.dataset.px;
      if (a === 'per') { perPick = t.dataset.v; C.render(); }
      else if (a === 'all') { showAll = !showAll; C.render(); }
      else if (a === 'go') { C.S.tab = 'late'; C.render(); }
      else if (a === 'savet') save('prod.set', function (s) { var t2 = Object.assign({}, s.targets, draftT || {}); return { targets: { d: num(t2.d), w: num(t2.w), m: num(t2.m) } }; }, function () { draftT = null; });
      else if (a === 'savel') save('late.set', function (s) { var l = Object.assign({}, s.late, draftL || {}); l.byKind = Object.assign({}, s.late.byKind, (draftL && draftL.byKind) || {}); var bk = {}; Object.keys(l.byKind).forEach(function (k) { if (num(l.byKind[k])) bk[k] = num(l.byKind[k]); }); return { late: { idle: num(l.idle), max: num(l.max), byKind: bk, skipFri: !!l.skipFri } }; }, function () { draftL = null; });
    });
    document.addEventListener('input', function (e) {
      var t = e.target; if (!t.dataset || !t.dataset.pxin || !C) return;
      var g = t.dataset.pxin, k = t.dataset.k;
      if (g === 't') { draftT = draftT || Object.assign({}, saved().targets); draftT[k] = t.value; }
      else { draftL = draftL || (function () { var l = saved().late; return { idle: l.idle, max: l.max, byKind: Object.assign({}, l.byKind), skipFri: l.skipFri }; })(); if (g === 'l') draftL[k] = t.value; else if (g === 'lk') draftL.byKind[k] = t.value; else if (g === 'lf') draftL.skipFri = t.checked; }
    });
  }
  function save(need, build, done) {
    var s = saved(), patch = build(s), cur = (C.S.settings && C.S.settings.prod) || {};
    var next = Object.assign({}, cur, patch);
    C.guard(async function () { await C.col('settings').doc('main').update({ prod: next }); done(); C.toast('✔ تم حفظ الإعدادات'); }, need);
  }
})();
