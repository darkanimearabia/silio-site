/* =====================================================================
   سيليو — مؤشر المساحة (نافذة مستقلة تُفتح من الشاشة الرئيسية)
   • قراءة فقط: عدد السجلات + حجم قاعدة البيانات الحقيقي عبر دالة ops_db_usage
   • لا تعدّل أي بيانات ولا تحتاج أي صلاحية إضافية عن جلسة المستخدم الحالية
   ===================================================================== */
(function () {
  'use strict';

  var SP = window.SILIO_SPACE = {};

  var DB_QUOTA = 500 * 1024 * 1024;          // 500 م.ب
  var STORAGE_QUOTA = 1024 * 1024 * 1024;    // 1 جيجا
  var EST_BYTES = {
    operations_pulls: 1000,
    operations_batches: 8000,
    operations_audit_logs: 1000,
    operations_packing_cards: 20000
  };
  var TABLE_LABELS = {
    operations_pulls: 'سحب السيستم',
    operations_batches: 'الترحيل (الدفعات)',
    operations_audit_logs: 'سجل العمليات والتدقيق',
    operations_packing_cards: 'بطاقات الباكينج'
  };

  var STATE = { ctx: null, busy: false, data: null, error: '' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtInt(n) {
    var v = Number(n);
    if (!isFinite(v)) return '—';
    return v.toLocaleString('en-US');
  }
  function fmtMB(b) {
    var v = Number(b);
    if (!isFinite(v)) return '—';
    if (v >= 1048576) return (v / 1048576).toFixed(v >= 10485760 ? 0 : 1) + ' م.ب';
    return (v / 1024).toFixed(0) + ' ك.ب';
  }
  function level(pct) { return pct >= 90 ? 'danger' : (pct >= 70 ? 'warn' : 'ok'); }
  function levelColor(l) { return l === 'danger' ? '#dc2626' : l === 'warn' ? '#d97706' : '#16a34a'; }
  function levelText(l) { return l === 'danger' ? 'خطر — اقتربت من الحد' : l === 'warn' ? 'تحت المراقبة' : 'آمن'; }

  function barHtml(pct, lvl) {
    return '<span class="space-bar"><span class="space-bar-fill" style="width:' + Math.min(100, pct).toFixed(1) + '%;background:' + levelColor(lvl) + ';"></span></span>';
  }

  /* شعار المؤشر: قرص تخزين + مؤشر امتلاء */
  var SPACE_SVG =
    '<svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="spGrad" x1="14" y1="12" x2="66" y2="68" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#fde68a"/>' +
          '<stop offset="55%" stop-color="#f59e0b"/>' +
          '<stop offset="100%" stop-color="#b45309"/>' +
        '</linearGradient>' +
        '<linearGradient id="spTeal" x1="20" y1="20" x2="60" y2="60" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#a5f3fc"/>' +
          '<stop offset="100%" stop-color="#0891b2"/>' +
        '</linearGradient>' +
      '</defs>' +
      '<rect x="16" y="20" width="48" height="16" rx="8" fill="#0f172a" stroke="url(#spGrad)" stroke-width="2"/>' +
      '<rect x="16" y="44" width="48" height="16" rx="8" fill="#0f172a" stroke="url(#spGrad)" stroke-width="2"/>' +
      '<circle cx="26" cy="28" r="3" fill="#22d3ee"/>' +
      '<circle cx="26" cy="52" r="3" fill="#fbbf24"/>' +
      '<rect x="38" y="26" width="18" height="4" rx="2" fill="url(#spTeal)" fill-opacity="0.85"/>' +
      '<rect x="38" y="50" width="10" height="4" rx="2" fill="url(#spGrad)" fill-opacity="0.9"/>' +
    '</svg>';
  SP.svg = SPACE_SVG;

  function modalEl() { return document.getElementById('spaceModal'); }

  function ensureModal() {
    var el = modalEl();
    if (el) return el;
    el = document.createElement('div');
    el.id = 'spaceModal';
    el.className = 'space-backdrop';
    el.setAttribute('hidden', '');
    el.innerHTML =
      '<div class="space-modal" role="dialog" aria-modal="true" aria-labelledby="spaceModalTitle">' +
        '<div class="space-head">' +
          '<div class="space-head-title">' +
            '<span class="space-head-ico">' + SPACE_SVG + '</span>' +
            '<div><h2 id="spaceModalTitle">مؤشر المساحة</h2><p>حجم قاعدة البيانات والسجلات والصور — قراءة فقط</p></div>' +
          '</div>' +
          '<div class="space-head-actions">' +
            '<button type="button" class="space-btn" data-space-act="refresh">🔄 تحديث</button>' +
            '<button type="button" class="space-btn space-btn--out" data-space-act="close" aria-label="إغلاق">✕ إغلاق</button>' +
          '</div>' +
        '</div>' +
        '<div id="spaceModalBody" class="space-body"></div>' +
      '</div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t === el) { SP.close(); return; }
      var btn = t && t.closest ? t.closest('[data-space-act]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-space-act');
      if (act === 'close') SP.close();
      else if (act === 'refresh') SP.load(STATE.ctx, true);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && modalEl() && !modalEl().hasAttribute('hidden')) SP.close();
    });
    return el;
  }

  function renderBody() {
    var body = document.getElementById('spaceModalBody');
    if (!body) return;
    if (STATE.busy && !STATE.data) {
      body.innerHTML = '<div class="space-loading">جارٍ قراءة حجم قاعدة البيانات…</div>';
      return;
    }
    var d = STATE.data;
    if (!d) {
      body.innerHTML = '<div class="space-error">' + esc(STATE.error || 'تعذّر قراءة بيانات المساحة الآن.') +
        '<div class="space-hint">تأكد من الاتصال ثم اضغط «تحديث».</div></div>';
      return;
    }
    var pct = Math.min(100, d.dbBytes / DB_QUOTA * 100);
    var lvl = level(pct);
    var rowsHtml = Object.keys(EST_BYTES).map(function (t) {
      var c = d.counts[t];
      var est = (c == null ? 0 : c * EST_BYTES[t]);
      return '<tr><td>' + esc(TABLE_LABELS[t] || t) + '</td>' +
        '<td class="space-num">' + (c == null ? '—' : fmtInt(c)) + '</td>' +
        '<td class="space-num">' + fmtMB(est) + '</td></tr>';
    }).join('');
    var storageHtml;
    if (d.storageBytes != null) {
      var spct = Math.min(100, d.storageBytes / STORAGE_QUOTA * 100);
      var slvl = level(spct);
      storageHtml =
        '<div class="space-row"><span>حجم صور الموديلات (مخزن model-images)</span>' +
        '<strong>' + fmtMB(d.storageBytes) + ' من 1 جيجا (' + spct.toFixed(1) + '%)</strong></div>' +
        '<div class="space-row">' + barHtml(spct, slvl) + '<span class="space-tag space-tag--' + slvl + '">' + levelText(slvl) + '</span></div>';
    } else {
      storageHtml =
        '<div class="space-row"><span>حجم صور الموديلات</span><strong>الحجم غير متاح</strong></div>' +
        '<div class="space-hint">لا تُرجع دالة القراءة حجم الصور حاليًا.</div>';
    }
    body.innerHTML =
      '<div class="space-summary space-summary--' + lvl + '">' +
        '<div class="space-summary-top">' +
          '<div class="space-summary-num">' + pct.toFixed(1) + '%</div>' +
          '<div class="space-summary-meta">' +
            '<strong>مساحة قاعدة البيانات' + (d.exact ? '' : ' (تقديرية)') + '</strong>' +
            '<span>' + fmtMB(d.dbBytes) + ' من 500 م.ب</span>' +
          '</div>' +
          '<span class="space-tag space-tag--' + lvl + '">' + levelText(lvl) + '</span>' +
        '</div>' +
        barHtml(pct, lvl) +
        (d.exact
          ? '<div class="space-hint">الحجم الحقيقي مقروء من قاعدة البيانات عبر دالة القراءة فقط.</div>'
          : '<div class="space-hint">الحجم تقديري محسوب من عدد السجلات. يتحول إلى رقم حقيقي بعد تفعيل دالة القراءة.</div>') +
      '</div>' +

      '<div class="space-card">' +
        '<h3>السجلات لكل جدول</h3>' +
        '<table class="space-table"><thead><tr><th>الجدول</th><th>عدد السجلات</th><th>الحجم التقريبي</th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody></table>' +
        '<div class="space-hint">الحجم التقريبي للجدول محسوب بمتوسط بايت لكل سجل، والمجموع قد يختلف عن الحجم الحقيقي.</div>' +
      '</div>' +

      '<div class="space-card">' +
        '<h3>الصور</h3>' +
        storageHtml +
      '</div>' +

      '<div class="space-foot">آخر قراءة: ' + esc(d.at || '') + '</div>';
  }

  SP.load = function (ctx, force) {
    if (ctx) STATE.ctx = ctx;
    var c = STATE.ctx;
    var sb = (c && c.BE && c.BE.sb) || window.sb || null;
    var body = document.getElementById('spaceModalBody');
    if (!sb) {
      STATE.data = null;
      STATE.error = 'لا توجد جلسة قاعدة بيانات متاحة الآن.';
      renderBody();
      return Promise.resolve(null);
    }
    if (STATE.busy && !force) return Promise.resolve(STATE.data);
    STATE.busy = true;
    STATE.error = '';
    if (body && !STATE.data) renderBody();
    var tables = Object.keys(EST_BYTES);
    function countOf(t) {
      return Promise.resolve(sb.from(t).select('id', { count: 'exact', head: true })).then(function (r) {
        return (r && !r.error && typeof r.count === 'number') ? r.count : null;
      }, function () { return null; });
    }
    var rpcP = (typeof sb.rpc === 'function')
      ? Promise.resolve(sb.rpc('ops_db_usage')).then(function (r) { return (r && !r.error && r.data) ? r.data : null; }, function () { return null; })
      : Promise.resolve(null);
    return Promise.all([rpcP].concat(tables.map(countOf))).then(function (res) {
      var counts = {}, est = 0, anyCount = false;
      tables.forEach(function (t, i) {
        var n = res[i + 1];
        if (n != null) anyCount = true;
        counts[t] = n;
        est += (n == null ? 0 : n * EST_BYTES[t]);
      });
      var rpc = res[0];
      var now = new Date();
      if (!anyCount && !rpc) {
        STATE.data = null;
        STATE.error = 'تعذّر الوصول إلى قاعدة البيانات.';
      } else {
        STATE.data = {
          counts: counts,
          exact: !!(rpc && rpc.db_bytes),
          dbBytes: rpc && rpc.db_bytes ? Number(rpc.db_bytes) : est,
          storageBytes: rpc && rpc.storage_bytes != null ? Number(rpc.storage_bytes) : null,
          at: now.toLocaleString('ar-EG', { hour12: true })
        };
      }
      STATE.busy = false;
      renderBody();
      return STATE.data;
    }).catch(function (e) {
      STATE.busy = false;
      STATE.error = 'تعذّر قراءة بيانات المساحة: ' + ((e && e.message) || e);
      renderBody();
      return null;
    });
  };

  SP.open = function (ctx) {
    var el = ensureModal();
    el.removeAttribute('hidden');
    document.body.classList.add('space-open');
    STATE.data = null;
    STATE.error = '';
    renderBody();
    SP.load(ctx, true);
    return true;
  };

  SP.close = function () {
    var el = modalEl();
    if (el) el.setAttribute('hidden', '');
    document.body.classList.remove('space-open');
  };
})();
