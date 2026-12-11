/* =====================================================================
   سيليو — النسخ الاحتياطي على جوجل درايف (نافذة مستقلة من الشاشة الرئيسية)
   • نسخة كاملة الآن (بيانات + صور) إلى فولدر مؤرخ في درايف المستخدم
   • عرض النسخ الموجودة على الدرايف والاستعادة منها (دمج: لا حذف ولا استبدال)
   • تصدير نطاق تاريخي إلى الدرايف بدون حذف
   • تصدير نطاق ثم حذفه من سوبابيز: تصدير ← تحقق ← تأكيد ← حذف في معاملة واحدة
   كل القراءة والكتابة على الدرايف وقاعدة البيانات تتم في دالة الخادم drive-backup
   ===================================================================== */
(function () {
  'use strict';

  var DR = window.SILIO_DRIVE = {};

  var STATE = {
    ctx: null, busy: false, status: null, folders: null, plan: null,
    err: '', note: '', progress: '', step: '', lastJobId: '', pruneResult: null, log: null,
    expFrom: '', expTo: '', expResult: null, restore: null, adv: false,
    models: null, modelSel: {}, modelPlan: null, modelResult: null,
    stats: {}, restoreFrom: '', restoreTo: '', restorePick: null, locked: false
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtInt(n) { var v = Number(n); return isFinite(v) ? v.toLocaleString('en-US') : '—'; }
  function fmtBytes(b) {
    var v = Number(b);
    if (!isFinite(v) || v <= 0) return '—';
    if (v >= 1048576) return (v / 1048576).toFixed(1) + ' م.ب';
    if (v >= 1024) return (v / 1024).toFixed(0) + ' ك.ب';
    return v + ' بايت';
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      var d = new Date(iso);
      return d.toLocaleString('ar-EG', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true });
    } catch (e) { return String(iso); }
  }
  var TABLE_LABELS = {
    log: 'سجل الترحيل اليومي',
    plog: 'سجل الصلاحيات',
    logins: 'سجل الدخول',
    operations_pulls: 'سحب السيستم',
    operations_batches: 'الترحيل (الدفعات)',
    operations_packing_cards: 'بطاقات الباكينج',
    vision_scan_logs: 'سجل الفحص البصري'
  };

  var DRIVE_SVG =
    '<svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="drvGrad" x1="14" y1="10" x2="66" y2="70" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#a7f3d0"/>' +
          '<stop offset="50%" stop-color="#34d399"/>' +
          '<stop offset="100%" stop-color="#0f766e"/>' +
        '</linearGradient>' +
        '<linearGradient id="drvCloud" x1="20" y1="22" x2="60" y2="50" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#e0f2fe"/>' +
          '<stop offset="100%" stop-color="#38bdf8"/>' +
        '</linearGradient>' +
      '</defs>' +
      '<path d="M40 12 L60 26 L40 40 L20 26 Z" fill="url(#drvGrad)" fill-opacity="0.95"/>' +
      '<path d="M20 26 L20 46 L40 60 L40 40 Z" fill="url(#drvGrad)" fill-opacity="0.55"/>' +
      '<path d="M60 26 L60 46 L40 60 L40 40 Z" fill="url(#drvGrad)" fill-opacity="0.75"/>' +
      '<path d="M27 55 q-6 0 -6 -6 q0 -5 5 -6 q1 -6 7 -6 q5 0 7 4 q6 0 6 6 q0 8 -8 8 z" fill="url(#drvCloud)" fill-opacity="0.9"/>' +
    '</svg>';
  DR.svg = DRIVE_SVG;

  function modalEl() { return document.getElementById('driveModal'); }

  function ensureModal() {
    var el = modalEl();
    if (el) return el;
    el = document.createElement('div');
    el.id = 'driveModal';
    el.className = 'drive-backdrop';
    el.setAttribute('hidden', '');
    el.innerHTML =
      '<div class="drive-modal" role="dialog" aria-modal="true" aria-labelledby="driveModalTitle">' +
        '<div class="drive-head">' +
          '<div class="drive-head-title">' +
            '<span class="drive-head-ico">' + DRIVE_SVG + '</span>' +
            '<div><h2 id="driveModalTitle">النسخ الاحتياطي — جوجل درايف</h2><p>نسخة كاملة من البرنامج على درايفك</p></div>' +
          '</div>' +
          '<button type="button" class="drive-x" data-drive="close" aria-label="إغلاق">✕</button>' +
        '</div>' +
        '<div class="drive-body" id="driveModalBody"></div>' +
      '</div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (ev) {
      if (ev.target === el) DR.close();
    });
    return el;
  }

  function endpoint() {
    var cfg = window.SILIO_CONFIG || {};
    var url = String(cfg.SUPABASE_URL || '').trim().replace(/\/$/, '');
    var anon = String(cfg.SUPABASE_ANON_KEY || '').trim();
    if (!url || !anon) return null;
    return { url: url + '/functions/v1/drive-backup', anon: anon };
  }

  function liveJwt() {
    return Promise.resolve().then(function () {
      var sb = window.sb;
      if (sb && sb.auth && typeof sb.auth.getSession === 'function') {
        return sb.auth.getSession().then(function (r) {
          return (r && r.data && r.data.session && r.data.session.access_token) || null;
        }, function () { return null; });
      }
      return null;
    });
  }

  // ===== حذف نطاق من داخل الموقع (بيانات عمل فقط — لا يُمس المستخدمون ولا سجل الدخول) =====
  var WORK_TABLES = [
    { t: 'operations_pulls', col: 'doc_date', label: 'سحب السيستم', slash: true },
    { t: 'operations_packing_cards', col: 'created_at', label: 'بطاقات الباكينج' },
    { t: 'operations_batches', col: 'posted_at', label: 'دفعات الترحيل' },
    { t: 'daily', col: 'data->o', label: 'الإنتاج اليومي', num: true },
    { t: 'summary', col: 'data->>d', label: 'الملخص الشهري', date: true },
    { t: 'log', col: 'data->>d', label: 'سجل الترحيل', date: true },
    { t: 'vision_scan_logs', col: 'created_at', label: 'سجل الفحص البصري' },
    { t: 'operations_audit_logs', col: 'created_at', label: 'سجل عمليات التشغيل' }
  ];
  // جداول محجوبة دائمًا: المستخدمون وسجل الدخول
  var NEVER_TABLES = ['logins', 'users', 'accounts', 'auth'];
  // جداول تُعرض في التقرير ولا تُحذف: سجل عمليات التشغيل (سجل لما تم، يبقى)
  var KEEP_TABLES = [
    { t: 'models', col: null, label: 'جداول الموديلات (بلا تاريخ)' },
    { t: 'plog', col: 'ts', label: 'سجل الحذف', num: true }
  ];

  function rangeBounds(from, to) {
    var f = String(from || '').slice(0, 10);
    var t = String(to || '').slice(0, 10);
    var lo = f + 'T00:00:00.000Z';
    var d = new Date(t + 'T00:00:00.000Z');
    d.setUTCDate(d.getUTCDate() + 1);
    var hi = d.toISOString().slice(0, 10) + 'T00:00:00.000Z';
    return { from: f, to: t, lo: lo, hi: hi, loMs: Date.parse(lo), hiMs: Date.parse(hi),
             loSlash: f.replace(/-/g, '/'), hiSlash: d.toISOString().slice(0, 10).replace(/-/g, '/') };
  }

  function rangeQuery(tbl, b) {
    var q = window.sb.from(tbl.t).select('id', { count: 'exact', head: true });
    if (!tbl.col) return q;
    if (tbl.num) return q.gte(tbl.col, b.loMs).lt(tbl.col, b.hiMs);
    if (tbl.slash) return q.gte(tbl.col, b.loSlash).lt(tbl.col, b.hiSlash);
    if (tbl.date) return q.gte(tbl.col, b.from).lt(tbl.col, b.hi.slice(0, 10));
    return q.gte(tbl.col, b.lo).lt(tbl.col, b.hi);
  }

  function countRange(b, tbl) {
    return rangeQuery(tbl, b)
      .then(function (r) { return { table: tbl.t, label: tbl.label, count: r.count || 0, error: r.error ? r.error.message : null }; },
            function (e) { return { table: tbl.t, label: tbl.label, count: 0, error: String(e) }; });
  }

  // الحارس: لا يُحذف جدول إلا إذا طابق عدد صفوفه في النطاق عدد ما صدّرته النسخة منه.
  // المرجع أعداد التصدير نفسها التي كُتبت في manifest النسخة، لا قائمة منفصلة.
  function planRange(from, to, exportCounts) {
    var b = rangeBounds(from, to);
    var counts = (exportCounts && typeof exportCounts === 'object') ? exportCounts : null;
    return Promise.all(WORK_TABLES.concat(KEEP_TABLES).map(function (tbl) { return countRange(b, tbl); })).then(function (rows) {
      var plan = {}, kept = {}, blocked = {}, exported = {}, total = 0, keptTotal = 0, errors = [];
      rows.forEach(function (r) {
        var isKept = KEEP_TABLES.some(function (k) { return k.t === r.table; });
        if (isKept) { kept[r.table] = r.count; keptTotal += r.count; }
        else if (!counts || !Object.prototype.hasOwnProperty.call(counts, r.table)) { blocked[r.table] = { toDelete: r.count, exported: null, why: 'not_in_export' }; }
        else if (Number(counts[r.table]) !== r.count) { blocked[r.table] = { toDelete: r.count, exported: Number(counts[r.table]), why: 'count_mismatch' }; }
        else { plan[r.table] = r.count; exported[r.table] = Number(counts[r.table]); total += r.count; }
        if (r.error) errors.push(r.label + ': ' + r.error);
      });
      return { from: b.from, to: b.to, lo: b.lo, hi: b.hi, loMs: b.loMs, hiMs: b.hiMs,
               loSlash: b.loSlash, hiSlash: b.hiSlash,
               total: total, plan: plan, kept: kept, keptTotal: keptTotal, exported: exported,
               blocked: blocked, exportTables: counts ? Object.keys(counts) : [], errors: errors };
    });
  }

  function writePruneLog(from, to, report, total) {
    try {
      var entry = { id: 'prune_' + Date.now(), ts: Date.now(), data: { type: 'range_delete', from: from, to: to, total: total, tables: report } };
      return window.sb.from('plog').insert(entry).then(function () { return true; }, function () { return false; });
    } catch (e) { return Promise.resolve(false); }
  }

  function execRange(b) {
    var out = [];
    function keptRows() {
      return Promise.all(KEEP_TABLES.map(function (tbl) {
        return countRange(b, tbl).then(function (r) {
          return { table: r.table, label: r.label, deleted: 0, kept: true, count: r.count, error: null };
        });
      }));
    }
    function step(i) {
      if (i >= WORK_TABLES.length) return keptRows().then(function (k) { return out.concat(k); });
      var tbl = WORK_TABLES[i];
      if (NEVER_TABLES.indexOf(tbl.t) !== -1) { out.push({ table: tbl.t, label: tbl.label, deleted: 0, error: 'محجوب' }); return step(i + 1); }
      if (Array.isArray(b.exportTables) && b.exportTables.indexOf(tbl.t) === -1) {
        out.push({ table: tbl.t, label: tbl.label, deleted: 0, blocked: true, error: 'غير مشمول بالنسخة — لم يُحذف' });
        return step(i + 1);
      }
      var del = window.sb.from(tbl.t).delete();
      del = tbl.num ? del.gte(tbl.col, b.loMs).lt(tbl.col, b.hiMs)
          : tbl.slash ? del.gte(tbl.col, b.loSlash).lt(tbl.col, b.hiSlash)
          : tbl.date ? del.gte(tbl.col, b.from).lt(tbl.col, b.hi.slice(0, 10))
          : del.gte(tbl.col, b.lo).lt(tbl.col, b.hi);
      return del.select('id').then(function (r) {
        out.push({ table: tbl.t, label: tbl.label, deleted: (r.data || []).length,
                   exported: (b.exported && Object.prototype.hasOwnProperty.call(b.exported, tbl.t)) ? Number(b.exported[tbl.t]) : null,
                   error: r.error ? r.error.message : null });
        return step(i + 1);
      }, function (e) {
        out.push({ table: tbl.t, label: tbl.label, deleted: 0, error: String(e) });
        return step(i + 1);
      });
    }
    return step(0);
  }

  // ===== حذف موديلات محددة: تصدير المحدد أولًا ثم حذفه (لا يُمس غير المحدد) =====
  function modelLabel(m) {
    var code = m.code ? ('كود ' + m.code) : 'بلا كود';
    var kind = m.type || m.kind || 'موديل';
    var season = m.season === 'winter' ? 'شتوي' : m.season === 'summer' ? 'صيفي' : (m.season || '');
    return code + ' — ' + kind + (season ? ' (' + season + ')' : '');
  }
  function loadModels() {
    return call('models-list').then(function (d) {
      STATE.models = (d && d.models) || [];
      return STATE.models;
    });
  }
  function selectedModelIds() {
    var out = [];
    (STATE.models || []).forEach(function (m) { if (STATE.modelSel[m.id]) out.push(m.id); });
    return out;
  }
  function modelsExport(ids) {
    return call('models-export', { ids: ids });
  }
  function modelsDelete(ids, folderId) {
    return call('models-delete', { ids: ids, folderId: folderId, confirm: 'DELETE' });
  }

  // نقطة تشخيص: تسمح بتشغيل نفس مسار الحذف من الكونسول للفحص
  window.SILIO_DRIVE_DEBUG = {
    runJob: runJob,
    planRange: planRange,
    execRange: execRange,
    writePruneLog: writePruneLog,
    rangeBounds: rangeBounds,
    workTables: WORK_TABLES,
    keepTables: KEEP_TABLES,
    modelsList: loadModels,
    modelsExport: modelsExport,
    modelsDelete: modelsDelete,
    modelLabel: modelLabel
  };

  function call(action, payload) {
    var ep = endpoint();
    if (!ep) return Promise.reject(new Error('إعدادات الاتصال بـ Supabase غير مكتملة.'));
    return liveJwt().then(function (jwt) {
      if (!jwt) throw new Error('انتهت جلسة الدخول — سجّل الدخول من جديد.');
      return fetch(ep.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: ep.anon, Authorization: 'Bearer ' + jwt },
        body: JSON.stringify(Object.assign({ action: action }, payload || {}))
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok || d.ok === false) {
            var msg = d.message || d.error || ('خطأ ' + r.status);
            var e = new Error(msg);
            e.code = d.error || String(r.status);
            e.data = d;
            throw e;
          }
          return d;
        });
      });
    });
  }

  function body() { return document.getElementById('driveModalBody'); }

  function statOf(f) {
    var s = (STATE.stats || {})[f && f.id] || {};
    return {
      tables: (f && f.tables != null) ? f.tables : s.tables,
      rows: s.rows,
      bytes: (f && f.bytes) ? f.bytes : s.bytes,
      objects: (f && f.objects != null) ? f.objects : null
    };
  }

  // أحدث نسخة موثّقة أُنشئت في التاريخ المختار أو قبله
  function doRestoreFolder(folderId) {
    if (!folderId) return;
    var typed = window.prompt(
      'الاستعادة تدمج بيانات النسخة مع بياناتك الحالية:\n' +
      '• لا يُحذف ولا يُستبدل أي شيء موجود الآن.\n' +
      '• تُضاف فقط الصفوف غير الموجودة.\n' +
      '• إذا كان الصف موجوداً في الاثنين، يبقى الصف الحالي كما هو.\n\n' +
      'اكتب كلمة: استعادة'
    );
    if (!typed || typed.trim() !== 'استعادة') return;
    STATE.restore = null;
    STATE.err = '';
    STATE.note = '';
    setBusy(true, 'جاري دمج النسخة…');
    call('restore', { folderId: folderId, confirm: 'RESTORE' }).then(function (d) {
      STATE.busy = false;
      STATE.step = '';
      STATE.restore = { ok: true, tables: d.report || {}, totals: d.totals || {} };
      render();
      if (STATE.ctx && STATE.ctx.toast) STATE.ctx.toast('تمت الاستعادة بالدمج: أُضيف ' + fmtInt((d.totals || {}).added || 0) + ' صف');
    }).catch(function (e) {
      STATE.busy = false;
      STATE.step = '';
      var bl = e && e.data && e.data.blocked;
      STATE.restore = {
        ok: false, message: e.message || String(e),
        table: bl && bl.table, reason: bl && bl.reason, tables: (bl && bl.report) || {}
      };
      render();
    });
  }

  function pickBackupInRange(fromStr, toStr) {
    var hi = new Date(String(toStr || '') + 'T23:59:59').getTime();
    if (isNaN(hi)) return null;
    var lo = fromStr ? new Date(String(fromStr) + 'T00:00:00').getTime() : -Infinity;
    if (isNaN(lo)) lo = -Infinity;
    var best = null, bestT = -1;
    (STATE.folders || []).forEach(function (f) {
      if (!f || !f.verified) return;
      var t = new Date(f.created).getTime();
      if (isNaN(t) || t > hi || t < lo) return;
      if (t > bestT) { bestT = t; best = f; }
    });
    return best;
  }

  function render() {
    var b = body();
    if (!b) return;
    if (STATE.locked) {
      b.innerHTML = '<div class="drive-note">🔒 النسخ الاحتياطي والاستعادة على جوجل درايف للمالك فقط. اطلب من المالك إن كنت تحتاج نسخة أو استعادة.</div>';
      return;
    }
    var st = STATE.status;
    var conn = st && st.connected;
    var cfg = (st && st.configured) || {};
    var configured = !!(cfg.client_id && cfg.client_secret && cfg.token_key);

    var html = '';

    if (STATE.err) html += '<div class="drive-err">' + esc(STATE.err) + '</div>';
    if (STATE.note) html += '<div class="drive-note">' + esc(STATE.note) + '</div>';

    /* ---------- ١) الحساب (هادئ) ---------- */
    html += '<section class="drive-sec drive-sec--account">';
    if (!configured) {
      html += '<p class="drive-hint">إعداد تطبيق جوجل على الخادم لم يكتمل بعد. بعد ضبطه تصبح هذه الشاشة جاهزة بضغطة واحدة.</p>';
    } else if (conn) {
      html += '<div class="drive-conn drive-conn--quiet"><span class="drive-dot drive-dot--ok"></span>' +
        '<div><strong dir="ltr">' + esc(conn.account_email || '—') + '</strong>' +
        '<span class="drive-sub">مرتبط بجوجل درايف</span></div></div>';
    } else {
      html += '<p class="drive-hint">حساب جوجل غير مرتبط بعد.</p>' +
        '<button type="button" class="drive-btn drive-btn--primary" data-drive="connect">ربط جوجل درايف</button>';
    }
    html += '</section>';

    /* ---------- ٢) الإجراء الوحيد في الشاشة ---------- */
    html += '<section class="drive-sec drive-sec--hero">' +
      '<button type="button" class="drive-btn drive-btn--hero" data-drive="run"' + (STATE.busy ? ' disabled' : '') + '>نسخة كاملة الآن</button>' +
      '<p class="drive-hero-note">بتاخد كل حاجة وترفعها على الدرايف. مش بتمسح أي حاجة.</p>' +
      (STATE.progress ? '<div class="drive-progress">' + esc(STATE.progress) + '</div>' : '') +
      (STATE.step ? '<p class="drive-sub">' + esc(STATE.step) + '</p>' : '') +
      '</section>';

    /* ---------- ٣) خيارات متقدمة (مطوية) ---------- */
    html += '<section class="drive-sec drive-sec--adv">' +
      '<button type="button" class="drive-adv-toggle" data-drive="adv-toggle" aria-expanded="' + (STATE.adv ? 'true' : 'false') + '">' +
        '<span>' + (STATE.adv ? 'إخفاء الخيارات المتقدمة' : 'خيارات متقدمة') + '</span>' +
        '<span class="drive-adv-chev">' + (STATE.adv ? '▲' : '▼') + '</span>' +
      '</button>';

    if (STATE.adv) {
      /* ٣-أ) تصدير نطاق تاريخي — بدون حذف */
      html += '<div class="drive-adv-block drive-adv-block--safe">' +
        '<h4>تصدير نطاق تاريخي — بدون حذف</h4>' +
        '<p class="drive-hint">يصدّر صفوف النطاق المختار إلى الدرايف فقط. <strong>لا يحذف شيئاً.</strong> البرنامج يبقى كما هو.</p>' +
        '<div class="drive-row">' +
          '<label class="drive-field">من <input type="date" id="driveExpFrom" value="' + esc(STATE.expFrom || '') + '"></label>' +
          '<label class="drive-field">إلى <input type="date" id="driveExpTo" value="' + esc(STATE.expTo || '') + '"></label>' +
          '<button type="button" class="drive-btn drive-btn--primary" data-drive="range-export"' + (STATE.busy ? ' disabled' : '') + '>تصدير بدون حذف</button>' +
        '</div>';
      if (STATE.expResult) {
        var er = STATE.expResult;
        html += '<div class="drive-ok">تم تصدير النطاق ' + esc(er.from) + ' إلى ' + esc(er.to) +
          ' في فولدر <span dir="ltr">' + esc(er.folder || '') + '</span>، وتم التحقق من كل ملف. لم يُحذف شيء من البرنامج.</div>';
        var eany = false;
        html += '<table class="drive-table"><thead><tr><th>الجدول</th><th>صفوف مُصدَّرة</th></tr></thead><tbody>';
        Object.keys(er.tables || {}).forEach(function (k) {
          var n = Number(er.tables[k] || 0);
          if (!n) return;
          eany = true;
          html += '<tr><td>' + esc(TABLE_LABELS[k] || k) + '</td><td>' + fmtInt(n) + '</td></tr>';
        });
        if (!eany) html += '<tr><td colspan="2">لا صفوف في هذا النطاق.</td></tr>';
        html += '</tbody></table>';
      }
      html += '</div>';

      /* ٣-ب) تصدير نطاق ثم حذفه */
      html += '<div class="drive-adv-block drive-adv-block--danger">' +
        '<h4>تصدير نطاق تاريخي ثم حذفه من البرنامج</h4>' +
        '<p class="drive-hint"><strong>هذا الزر يحذف.</strong> الترتيب ثابت: تصدير ← التحقق من الرفع بالبصمة ← عرض الأعداد ← تأكيد بالكتابة ← حذف في معاملة واحدة. ' +
        'لو التحقق فشل لا يُحذف أي صف.</p>' +
        '<div class="drive-row">' +
          '<label class="drive-field">من <input type="date" id="driveFrom" value="' + esc(STATE.from || '') + '"></label>' +
          '<label class="drive-field">إلى <input type="date" id="driveTo" value="' + esc(STATE.to || '') + '"></label>' +
          '<button type="button" class="drive-btn drive-btn--danger" data-drive="prune-start"' + (STATE.busy ? ' disabled' : '') + '>تصدير النطاق ثم حذفه</button>' +
        '</div>';
      if (STATE.plan) {
        var plan = STATE.plan;
        html += '<div class="drive-plan"><strong>سيُحذف من ' + esc(plan.from) + ' إلى ' + esc(plan.to) + ' — إجمالي ' + fmtInt(plan.total) + ' صف (مطابق لما صُدِّر)</strong>' +
          '<table class="drive-table"><thead><tr><th>الجدول</th><th>صُدِّر</th><th>سيُحذف</th></tr></thead><tbody>';
        Object.keys(plan.plan || {}).forEach(function (k) {
          var n = Number(plan.plan[k] || 0);
          if (!n) return;
          var exN = (plan.exported && plan.exported[k] != null) ? fmtInt(Number(plan.exported[k])) : '—';
          html += '<tr><td>' + esc(TABLE_LABELS[k] || k) + '</td><td>' + exN + '</td><td>' + fmtInt(n) + '</td></tr>';
        });
        Object.keys(plan.kept || {}).forEach(function (k) {
          var n = Number(plan.kept[k] || 0);
          if (!n) return;
          html += '<tr><td>' + esc(TABLE_LABELS[k] || k) + '</td><td>' + fmtInt(n) + ' — محفوظ، لا يُحذف</td></tr>';
        });
        Object.keys(plan.blocked || {}).forEach(function (k) {
          var bi = plan.blocked[k] || {};
          var why = bi.why === 'count_mismatch' ? ('محجوب — العدد لا يطابق النسخة (صُدِّر ' + fmtInt(Number(bi.exported || 0)) + ')')
                  : bi.why === 'not_in_export' ? 'محجوب — غير مشمول بالنسخة'
                  : 'محجوب — لا يوجد عدد مُصدَّر لهذا الجدول';
          html += '<tr><td>' + esc(TABLE_LABELS[k] || k) + '</td><td>' + (bi.exported != null ? fmtInt(Number(bi.exported)) : '—') +
                  '</td><td>' + fmtInt(Number(bi.toDelete || 0)) + ' — ' + esc(why) + '</td></tr>';
        });
        html += '</tbody></table>' +
          '<div class="drive-row">' +
            '<input type="text" id="driveConfirm" class="drive-input" placeholder="اكتب: احذف" autocomplete="off">' +
            '<button type="button" class="drive-btn drive-btn--danger" data-drive="prune-exec"' + (STATE.busy ? ' disabled' : '') + '>تأكيد الحذف</button>' +
          '</div>' +
          '<p class="drive-sub">النسخة الموثّقة: <span dir="ltr">' + esc(plan.folderName || plan.folderId || '') + '</span></p>' +
          '</div>';
      }
      if (STATE.pruneResult) {
        html += '<div class="drive-ok">تم الحذف: ' + fmtInt(STATE.pruneResult.total) + ' صف (بيانات عمل فقط — لم يُمس المستخدمون ولا سجل الدخول).</div>';
        if (STATE.pruneResult.report) {
          html += '<table class="drive-table"><thead><tr><th>الجدول</th><th>صُدِّر</th><th>حُذف</th><th>الحالة</th></tr></thead><tbody>';
          STATE.pruneResult.report.forEach(function (r) {
            var exN = (r.exported != null) ? fmtInt(Number(r.exported)) : '—';
            var st = r.kept ? 'محفوظ — لا يُحذف' : (r.blocked ? 'محجوب — غير مشمول بالنسخة' : (r.error ? esc(r.error) : 'تم'));
            html += '<tr><td>' + esc(r.label || r.table) + '</td><td>' + exN + '</td><td>' + fmtInt(r.deleted) + '</td><td>' + st + '</td></tr>';
          });
          html += '</tbody></table>';
        }
      }
      html += '</div>';

      /* ٣-ج) حذف موديلات محددة */
      html += '<div style="border-top:2px solid var(--drive-line,#e2e8f0);margin:16px 0 4px;"></div>' +
        '<div class="drive-adv-block drive-adv-block--danger">' +
        '<h4>حذف موديلات محددة</h4>' +
        '<p class="drive-hint"><strong>هذا الجزء يحذف.</strong> الموديلات غير المحددة لا تُمس. ' +
        'الترتيب: تصدير المحدد إلى الدرايف ← التحقق من العدد ← كتابة «احذف» ← الحذف. ' +
        'صور الموديلات تبقى في التخزين ولا تُحذف.</p>' +
        '<div class="drive-row">' +
          '<button type="button" class="drive-btn" data-drive="models-load"' + (STATE.busy ? ' disabled' : '') + '>' +
            (STATE.models ? 'تحديث قائمة الموديلات' : 'عرض الموديلات') + '</button>' +
        '</div>';
      if (STATE.models) {
        var selN = selectedModelIds().length;
        html += '<div class="drive-plan"><strong>الموديلات (' + fmtInt(STATE.models.length) + ') — المحدد: ' + fmtInt(selN) + '</strong>' +
          '<table class="drive-table"><thead><tr><th></th><th>الموديل</th><th>الحالة</th></tr></thead><tbody>';
        if (!STATE.models.length) html += '<tr><td colspan="3">لا موديلات.</td></tr>';
        STATE.models.forEach(function (m) {
          html += '<tr><td style="width:34px;text-align:center;">' +
            '<input type="checkbox" data-drive="model-toggle" data-id="' + esc(m.id) + '"' +
              (STATE.modelSel[m.id] ? ' checked' : '') + ' style="width:18px;height:18px;"></td>' +
            '<td>' + esc(modelLabel(m)) + '</td>' +
            '<td>' + (m.done ? 'مقفول' : 'مفتوح') + '</td></tr>';
        });
        html += '</tbody></table>' +
          '<div class="drive-row">' +
            '<button type="button" class="drive-btn drive-btn--danger" data-drive="models-start"' +
              ((STATE.busy || !selN) ? ' disabled' : '') + '>تصدير المحدد (' + fmtInt(selN) + ') ثم حذفه</button>' +
          '</div>' +
          '<p class="drive-sub">لن يُحذف أي موديل قبل نجاح تصديره ومطابقة عدده.</p></div>';
      }
      if (STATE.modelPlan) {
        var mp = STATE.modelPlan;
        html += '<div class="drive-plan"><strong>سيُحذف ' + fmtInt(mp.exported) + ' موديل — مطابق لما صُدِّر</strong>' +
          '<table class="drive-table"><thead><tr><th>الجدول</th><th>صُدِّر</th><th>سيُحذف</th></tr></thead><tbody>' +
          '<tr><td>الموديلات</td><td>' + fmtInt(mp.exported) + '</td><td>' + fmtInt(mp.exported) + '</td></tr>' +
          '</tbody></table>' +
          '<div class="drive-row">' +
            '<input type="text" id="driveModelsConfirm" class="drive-input" placeholder="اكتب: احذف" autocomplete="off">' +
            '<button type="button" class="drive-btn drive-btn--danger" data-drive="models-exec"' +
              (STATE.busy ? ' disabled' : '') + '>تأكيد حذف الموديلات</button>' +
          '</div>' +
          '<p class="drive-sub">النسخة الموثّقة: <span dir="ltr">' + esc(mp.folderName || mp.folderId) + '</span></p></div>';
      }
      if (STATE.modelResult) {
        var mr = STATE.modelResult;
        html += '<div class="' + (mr.ok ? 'drive-ok' : 'drive-err') + '">' +
          (mr.ok ? 'تم حذف ' : 'تحذير: ') + 'صُدِّر ' + fmtInt(mr.exported) + ' / حُذف ' + fmtInt(mr.deleted) +
          (mr.ok ? ' موديل. الموديلات غير المحددة لم تُمس.' : ' — المتبقي ' + fmtInt(mr.left)) + '</div>';
      }
      html += '</div>';

      /* ٣-د) استعادة بنطاق تاريخ — بلا قائمة نسخ ظاهرة */
      html += '<div class="drive-adv-block">' +
        '<h4>استعادة نطاق</h4>';
      var todayStr = new Date().toISOString().slice(0, 10);
      var rFrom = STATE.restoreFrom || '';
      var rTo = STATE.restoreTo || todayStr;
      var pick = STATE.restorePick || null;
      html += '<div style="margin-top:4px;padding:10px 12px;border:1px solid var(--drive-line,#e2e8f0);border-radius:10px;">' +
        '<div class="drive-row" style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;">' +
          '<label style="display:flex;flex-direction:column;gap:4px;">من' +
          '<input type="date" id="driveRestoreFrom" value="' + esc(rFrom) + '" style="padding:6px 8px;border-radius:8px;border:1px solid #cbd5e1;" /></label>' +
          '<label style="display:flex;flex-direction:column;gap:4px;">إلى' +
          '<input type="date" id="driveRestoreTo" value="' + esc(rTo) + '" style="padding:6px 8px;border-radius:8px;border:1px solid #cbd5e1;" /></label>' +
          '<button type="button" class="drive-btn" data-drive="restore-range"' + (STATE.busy ? ' disabled' : '') + '>استعادة</button>' +
        '</div>';
      if (pick && pick.none) {
        html += '<div class="drive-note" style="margin-top:8px;">لا توجد نسخة موثّقة في هذا النطاق.</div>';
      } else if (pick && pick.id) {
        var pst = statOf(pick);
        html += '<div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
          '<strong>' + esc(pick.name) + '</strong>' +
          '<span class="drive-sub">' + esc(fmtDate(pick.created)) +
            (pst.tables != null ? ' • ' + fmtInt(pst.tables) + ' جدول' : '') +
            (pst.rows != null ? ' • ' + fmtInt(pst.rows) + ' صف' : '') +
            (pst.bytes ? ' • ' + esc(fmtBytes(pst.bytes)) : '') + '</span>' +
          '<span class="drive-badge drive-badge--ok">موثّقة</span></div>';
      }
      html += '</div></div>';
      if (STATE.restore) {
        var rr = STATE.restore;
        var rt = rr.totals || {};
        if (rr.ok) {
          html += '<div class="drive-ok">تمت الاستعادة بالدمج: أُضيف ' + fmtInt(rt.added || 0) + ' صف، وتُخطّي ' +
            fmtInt(rt.skipped || 0) + ' صف موجود مسبقاً، وفشل ' + fmtInt(rt.failed || 0) + '. لم يُحذف أي صف من البرنامج.</div>';
        } else {
          html += '<div class="drive-err">' + esc(rr.message || 'تعذّرت الاستعادة') +
            (rr.table ? ('<br>الجدول: ' + esc(TABLE_LABELS[rr.table] || rr.table)) : '') +
            '<br><span class="drive-sub">لم يُطبَّق أي شيء: أُلغيت العملية كلها.</span></div>';
        }
        var rkeys = Object.keys(rr.tables || {});
        if (rkeys.length) {
          html += '<table class="drive-table"><thead><tr><th>الجدول</th><th>أُضيف</th><th>تُخطّي</th><th>فشل</th></tr></thead><tbody>';
          rkeys.forEach(function (k) {
            var v = rr.tables[k] || {};
            html += '<tr><td>' + esc(TABLE_LABELS[k] || k) + '</td><td>' + fmtInt(v.added || 0) + '</td><td>' +
              fmtInt(v.skipped || 0) + '</td><td>' + fmtInt(v.failed || 0) + '</td></tr>';
          });
          html += '</tbody></table>' +
            '<p class="drive-sub">قاعدة التعارض: إذا كان الصف موجوداً في النسخة وفي البرنامج، يبقى صف البرنامج كما هو.</p>';
        }
      }
      html += '</div>';

      /* ٣-هـ) فصل الربط */
      if (conn) {
        html += '<div class="drive-adv-block drive-adv-block--muted">' +
          '<button type="button" class="drive-btn drive-btn--ghost" data-drive="disconnect">فصل ربط جوجل</button></div>';
      }
    }
    html += '</section>';

    b.innerHTML = html;
  }

  function setBusy(on, step) {
    STATE.busy = !!on;
    if (step !== undefined) STATE.step = step || '';
    render();
  }

  function loadStatus() {
    return call('status').then(function (d) {
      STATE.status = d;
      STATE.err = '';
      return d;
    }).catch(function (e) {
      if (String(e.code || '') === 'forbidden') { STATE.locked = true; STATE.err = ''; return null; }
      STATE.err = 'تعذّر قراءة الحالة: ' + (e.message || e);
      return null;
    });
  }

  function loadFolders() {
    return call('list').then(function (d) {
      STATE.folders = d.folders || [];
      return STATE.folders;
    }).catch(function (e) {
      STATE.err = 'تعذّر قراءة النسخ من الدرايف: ' + (e.message || e);
      STATE.folders = [];
      return [];
    });
  }

  /* أعداد كل نسخة: تُقرأ من سجل العمليات (عدّ الصفوف لكل جدول وقت النسخ) */
  function loadJobStats() {
    var ep = endpoint();
    if (!ep) return Promise.resolve({});
    var base = ep.url.replace('/functions/v1/drive-backup', '');
    return liveJwt().then(function (jwt) {
      if (!jwt) return {};
      return fetch(base + '/rest/v1/drive_jobs?select=id,status,created_at,meta&kind=eq.backup&order=created_at.desc&limit=60', {
        headers: { apikey: ep.anon, Authorization: 'Bearer ' + jwt }
      }).then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) {
        var map = {};
        (Array.isArray(rows) ? rows : []).forEach(function (j) {
          var fid = j && j.meta && j.meta.folderId;
          if (!fid || j.status !== 'done' || map[fid]) return;
          var c = (j.meta.cursor && j.meta.cursor.counts) || {};
          var keys = Object.keys(c);
          var rowsN = keys.reduce(function (a, k) { return a + Number(c[k] || 0); }, 0);
          map[fid] = {
            tables: keys.length,
            rows: rowsN,
            bytes: (j.meta.cursor && j.meta.cursor.bytes) || null,
            at: j.created_at
          };
        });
        STATE.stats = map;
        return map;
      });
    }).catch(function () { return {}; });
  }

  /* تشغيل عملية ومتابعتها حتى تنتهي (الخادم يعمل على خطوات محدودة زمنياً) */
  function runSnapshot() { return runJob('run', {}); }
  function runJob(startAction, payload) {
    STATE.err = '';
    STATE.progress = 'جاري بدء العملية…';
    setBusy(true, 'بدأ التنفيذ');
    var jobId = '';
    function tick() {
      var p = jobId ? call('tick', { jobId: jobId }) : call(startAction, payload || {});
      return p.then(function (d) {
        jobId = d.jobId || jobId;
        if (d.done) {
          var s = d.summary || {};
          if (s.ok === false) {
            STATE.progress = '';
            STATE.err = 'النسخة رُفعت لكن التحقق فشل — لم يُعتبر أي شيء صالحاً للحذف. ' +
              ((s.verified && s.verified.mismatch_count) ? ('ملفات غير مطابقة: ' + s.verified.mismatch_count) : '');
            return s;
          }
          STATE.progress = 'اكتملت النسخة: ' + fmtInt((s.files_uploaded || 0)) + ' ملف، ' + fmtBytes(s.bytes) + '، وتم التحقق منها في الدرايف.';
          STATE.step = 'تم';
          return s;
        }
        STATE.progress = 'جاري الرفع… ' + fmtInt(d.uploaded || 0) + ' ملف';
        return tick();
      });
    }
    return tick().then(function (s) {
      STATE.busy = false;
      return loadStatus().then(function () { return loadFolders(); }).then(function () { render(); return s; });
    }).catch(function (e) {
      STATE.busy = false;
      STATE.progress = '';
      STATE.err = 'تعذّر إكمال النسخة: ' + (e.message || e);
      render();
      return null;
    });
  }

  DR.open = function (ctx) {
    if (ctx) STATE.ctx = ctx;
    var el = ensureModal();
    el.removeAttribute('hidden');
    document.body.classList.add('drive-open');
    STATE.err = '';
    STATE.note = '';
    STATE.locked = false;
    render();
    loadStatus().then(function () {
      render();
      if (STATE.status && STATE.status.connected) Promise.all([loadFolders(), loadJobStats()]).then(render);
    });
    return true;
  };

  DR.close = function () {
    var el = modalEl();
    if (el) el.setAttribute('hidden', '');
    document.body.classList.remove('drive-open');
  };

  /* ---------- الأحداث ---------- */
  document.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-drive]');
    if (!t) return;
    var act = t.dataset.drive;

    if (act === 'close') { DR.close(); return; }

    if (act === 'adv-toggle') {
      STATE.adv = !STATE.adv;
      render();
      return;
    }

    if (act === 'connect') {
      setBusy(true, 'فتح صفحة موافقة جوجل…');
      call('auth-url').then(function (d) {
        STATE.busy = false;
        STATE.step = '';
        render();
        if (d && d.url) window.open(d.url, '_blank', 'noopener');
      }).catch(function (e) {
        STATE.busy = false;
        STATE.err = e.message || String(e);
        render();
      });
      return;
    }

    if (act === 'disconnect') {
      if (!window.confirm('فصل الربط يوقف النسخ التلقائي حتى تعيد الربط. متابعة؟')) return;
      setBusy(true, 'فصل الربط…');
      call('disconnect').then(function () {
        STATE.folders = null;
        return loadStatus();
      }).then(function () { setBusy(false, ''); }).catch(function (e) {
        STATE.busy = false; STATE.err = e.message || String(e); render();
      });
      return;
    }

    if (act === 'run') { runSnapshot(); return; }

    if (act === 'refresh') {
      setBusy(true, 'قراءة النسخ…');
      Promise.all([loadFolders(), loadJobStats()]).then(function () { setBusy(false, ''); render(); });
      return;
    }

    if (act === 'restore-range') {
      var rf = (document.getElementById('driveRestoreFrom') || {}).value || '';
      var rt2 = (document.getElementById('driveRestoreTo') || {}).value || '';
      if (!rt2) { STATE.err = 'اختر تاريخ النهاية.'; render(); return; }
      if (rf && rt2 < rf) { STATE.err = 'تاريخ النهاية قبل البداية.'; render(); return; }
      STATE.restoreFrom = rf; STATE.restoreTo = rt2;
      var bestPick = pickBackupInRange(rf, rt2);
      STATE.restorePick = bestPick ? bestPick : { none: true };
      render();
      if (!bestPick) return;
      doRestoreFolder(bestPick.id);
      return;
    }

    if (act === 'range-export') {
      var efrom = (document.getElementById('driveExpFrom') || {}).value || '';
      var eto = (document.getElementById('driveExpTo') || {}).value || '';
      if (!efrom || !eto) { STATE.err = 'اختر تاريخ البداية والنهاية.'; render(); return; }
      if (eto < efrom) { STATE.err = 'نهاية النطاق قبل بدايته.'; render(); return; }
      STATE.expFrom = efrom;
      STATE.expTo = eto;
      STATE.expResult = null;
      STATE.err = '';
      STATE.note = '';
      setBusy(true, 'تصدير النطاق (بدون حذف)…');
      runJob('range-export', { from: efrom, to: eto }).then(function (s) {
        STATE.busy = false;
        if (!s || s.ok === false) { render(); return; }
        STATE.step = 'تم';
        STATE.expResult = {
          from: efrom, to: eto,
          folder: s.folder_name || s.folder_id || '',
          tables: s.tables || {}
        };
        render();
        if (STATE.ctx && STATE.ctx.toast) STATE.ctx.toast('تم تصدير النطاق — لم يُحذف شيء');
      }).catch(function (e) {
        STATE.busy = false;
        STATE.err = 'تعذّر تصدير النطاق: ' + (e.message || e);
        render();
      });
      return;
    }

    if (act === 'prune-start') {
      var from = (document.getElementById('driveFrom') || {}).value || '';
      var to = (document.getElementById('driveTo') || {}).value || '';
      if (!from || !to) { STATE.err = 'اختر تاريخ البداية والنهاية.'; render(); return; }
      STATE.from = from; STATE.to = to;
      STATE.plan = null; STATE.pruneResult = null; STATE.err = '';
      setBusy(true, '١) تصدير النطاق…');
      runJob('range-export', { from: from, to: to }).then(function (s) {
        if (!s || s.ok === false) {
          STATE.busy = false;
          render();
          return null;
        }
        var folderId = (s && (s.folder_id || (s.folder && s.folder.id))) || '';
        var folderName = (s && (s.folder_name || (s.folder && s.folder.name))) || '';
        if (!folderId) {
          STATE.busy = false;
          STATE.err = 'لم يُنشأ ملف نسخة على درايف، لذلك لن يُحذف شيء.';
          render();
          return null;
        }
        STATE.step = '٢) النسخة على درايف جاهزة — قراءة ما سيُحذف';
        render();
        return planRange(from, to, (s && s.tables) || {}).then(function (d) {
          STATE.busy = false;
          STATE.step = '٣) راجع الأعداد واكتب «احذف» للتأكيد';
          STATE.plan = {
            from: d.from, to: d.to, total: d.total, plan: d.plan,
            kept: d.kept, keptTotal: d.keptTotal,
            blocked: d.blocked, exportTables: d.exportTables, exported: d.exported,
            folderId: folderId, folderName: folderName,
            lo: d.lo, hi: d.hi, loMs: d.loMs, hiMs: d.hiMs, loSlash: d.loSlash, hiSlash: d.hiSlash, errors: d.errors
          };
          render();
          return d;
        });
      }).catch(function (e) {
        STATE.busy = false;
        STATE.err = 'تعذّر بدء العملية: ' + (e.message || e);
        render();
      });
      return;
    }

    if (act === 'prune-exec') {
      var val = (document.getElementById('driveConfirm') || {}).value || '';
      if (val.trim() !== 'احذف') { STATE.err = 'اكتب كلمة «احذف» للتأكيد.'; render(); return; }
      if (!STATE.plan) return;
      setBusy(true, '٤) الحذف جدولًا بجدول…');
      var plan = STATE.plan;
      execRange({ from: plan.from, lo: plan.lo, hi: plan.hi, loMs: plan.loMs, hiMs: plan.hiMs, loSlash: plan.loSlash, hiSlash: plan.hiSlash, exportTables: plan.exportTables, exported: plan.exported }).then(function (report) {
        STATE.busy = false;
        var total = 0, failed = [];
        report.forEach(function (r) { total += r.deleted; if (r.error) failed.push(r.label + ': ' + r.error); });
        STATE.pruneResult = { total: total, deleted: total, report: report, failed: failed };
        STATE.plan = null;
        STATE.step = '';
        if (failed.length) STATE.err = 'حُذف ' + fmtInt(total) + ' صف، لكن فشل في: ' + failed.join(' | ');
        render();
        if (STATE.ctx && STATE.ctx.toast) STATE.ctx.toast('تم الحذف: ' + fmtInt(total) + ' صف');
        return loadStatus().then(render);
      }, function (e) {
        STATE.busy = false;
        STATE.err = 'لم يُحذف أي شيء: ' + (e && e.message ? e.message : e);
        render();
      });
      return;
    }

    if (act === 'models-load') {
      setBusy(true, 'قراءة الموديلات…');
      loadModels().then(function () {
        STATE.busy = false;
        STATE.modelPlan = null;
        STATE.modelResult = null;
        render();
      }, function (e) {
        STATE.busy = false;
        STATE.err = 'تعذّر قراءة الموديلات: ' + (e.message || e);
        render();
      });
      return;
    }

    if (act === 'model-toggle') {
      var mid = t.dataset.id || '';
      if (!mid) return;
      STATE.modelSel[mid] = !STATE.modelSel[mid];
      STATE.modelPlan = null;
      STATE.modelResult = null;
      render();
      return;
    }

    if (act === 'models-start') {
      var mids = selectedModelIds();
      if (!mids.length) { STATE.err = 'حدّد موديلاً واحداً على الأقل.'; render(); return; }
      STATE.modelPlan = null;
      STATE.modelResult = null;
      STATE.err = '';
      STATE.note = '';
      setBusy(true, '١) تصدير الموديلات المحددة…');
      runJob('models-export', { ids: mids }).then(function (s) {
        STATE.busy = false;
        if (!s || s.ok === false) { render(); return; }
        var folderId = (s && (s.folder_id || (s.folder && s.folder.id))) || '';
        var folderName = (s && (s.folder_name || (s.folder && s.folder.name))) || '';
        if (!folderId) {
          STATE.err = 'لم يُنشأ ملف نسخة على درايف، لذلك لن يُحذف شيء.';
          render();
          return;
        }
        var exported = Number((s.tables && s.tables.models) || 0);
        if (exported !== mids.length) {
          STATE.err = 'العدد المُصدَّر (' + fmtInt(exported) + ') لا يطابق المحدد (' + fmtInt(mids.length) + ') — لن يُحذف شيء.';
          render();
          return;
        }
        STATE.modelPlan = { ids: mids, exported: exported, folderId: folderId, folderName: folderName };
        STATE.step = '٢) النسخة على درايف جاهزة — اكتب «احذف» للتأكيد';
        render();
      }).catch(function (e) {
        STATE.busy = false;
        STATE.err = 'تعذّر تصدير الموديلات: ' + (e.message || e);
        render();
      });
      return;
    }

    if (act === 'models-exec') {
      var mval = (document.getElementById('driveModelsConfirm') || {}).value || '';
      if (mval.trim() !== 'احذف') { STATE.err = 'اكتب كلمة «احذف» للتأكيد.'; render(); return; }
      if (!STATE.modelPlan) return;
      var mp2 = STATE.modelPlan;
      setBusy(true, '٣) الحذف…');
      call('models-delete', { ids: mp2.ids, folderId: mp2.folderId, confirm: 'DELETE' }).then(function (d) {
        STATE.busy = false;
        STATE.modelResult = {
          ok: !!d.ok, deleted: Number(d.deleted || 0), exported: Number(d.exported || 0),
          left: Number(d.left || 0), folderName: mp2.folderName
        };
        STATE.modelPlan = null;
        STATE.modelSel = {};
        STATE.step = '';
        if (!d.ok) STATE.err = 'صُدِّر ' + fmtInt(d.exported) + ' وحُذف ' + fmtInt(d.deleted) + ' — راجع التقرير.';
        render();
        if (STATE.ctx && STATE.ctx.toast) STATE.ctx.toast('تم حذف ' + fmtInt(d.deleted) + ' موديل');
        loadModels().then(render, function () {});
      }, function (e) {
        STATE.busy = false;
        STATE.err = 'لم يُحذف شيء: ' + (e.message || e);
        render();
      });
      return;
    }
  });
})();
