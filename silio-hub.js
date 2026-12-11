/* =====================================================================
   سيليو — بوابة الأنظمة (الشاشة الرئيسية) + التنقل المعزول لـ VISION SCAN
   • يعمل كوحدة مستقلة مربوطة عبر SILIO_HUB.bind(...) دون تعديل وظائف CUT SILIO.
   • يتحقق من صلاحية vision.access عند كل محاولة فتح وعند أي تحديث فوري للصلاحيات.
   ===================================================================== */
(function () {
  'use strict';

  var C = null;
  var H = window.SILIO_HUB = {};

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  /* شعار SVG احترافي لـ CUT SILIO: مقص صناعي + طبقات قماش + خط قص ذهبي */
  var CUT_SVG =
    '<svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="csGold" x1="10" y1="8" x2="72" y2="72" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#f8e3a3"/>' +
          '<stop offset="50%" stop-color="#d4af37"/>' +
          '<stop offset="100%" stop-color="#a8811c"/>' +
        '</linearGradient>' +
        '<linearGradient id="csSilver" x1="16" y1="14" x2="68" y2="62" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#ffffff"/>' +
          '<stop offset="55%" stop-color="#cbd5e1"/>' +
          '<stop offset="100%" stop-color="#94a3b8"/>' +
        '</linearGradient>' +
        '<linearGradient id="csFabric" x1="12" y1="42" x2="68" y2="72" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#3b6cb7" stop-opacity="0.75"/>' +
          '<stop offset="100%" stop-color="#17325e" stop-opacity="0.95"/>' +
        '</linearGradient>' +
      '</defs>' +
      /* طبقات القماش السفلية */
      '<path d="M12 56C22 50 38 50 48 56C56 60 63 59 69 55V64C63 68 56 69 48 65C38 59 22 59 12 65V56Z" fill="url(#csFabric)" stroke="#94a3b8" stroke-opacity="0.45" stroke-width="1.2"/>' +
      '<path d="M14 47C24 41 39 41 49 47C56 51 62 50 68 46V53C62 57 56 58 49 54C39 48 24 48 14 54V47Z" fill="#23457c" fill-opacity="0.88" stroke="url(#csGold)" stroke-opacity="0.55" stroke-width="1.2"/>' +
      /* خط دليل القص الذهبي المتقطع */
      '<path d="M16 40H65" stroke="url(#csGold)" stroke-width="1.6" stroke-dasharray="4 3.5" stroke-linecap="round"/>' +
      /* شفرتا المقص الصناعي المعدنيتان */
      '<path d="M29 38L62 15C64 13.8 66.5 15.8 65.2 17.8L41 41L29 38Z" fill="url(#csSilver)"/>' +
      '<path d="M29 34L62 53C64.2 54.2 66.2 51.8 64.5 50L41 32L29 34Z" fill="#dbe4f0" fill-opacity="0.92"/>' +
      /* محور المقص الذهبي */
      '<circle cx="38.5" cy="36.5" r="3.4" fill="url(#csGold)" stroke="#0d1f3d" stroke-width="1.3"/>' +
      /* حلقتا مقبض المقص الذهبيتان */
      '<circle cx="21" cy="26" r="7.5" stroke="url(#csGold)" stroke-width="3.2" fill="#0d1f3d" fill-opacity="0.55"/>' +
      '<circle cx="21" cy="46.5" r="7.5" stroke="url(#csGold)" stroke-width="3.2" fill="#0d1f3d" fill-opacity="0.55"/>' +
      '<path d="M27.8 29L35.5 34.5M27.8 43.5L35.5 38.5" stroke="url(#csGold)" stroke-width="2.6" stroke-linecap="round"/>' +
    '</svg>';

  /* شعار SVG احترافي لـ OPERATIONS (تشغيل الإسبانية): ترس صناعي + مصنع ملابس + لوحة تشغيل + علامة ترحيل */
  var OPERATIONS_SVG =
    '<svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="opsGrad" x1="10" y1="10" x2="70" y2="70" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#38bdf8"/>' +
          '<stop offset="50%" stop-color="#0284c7"/>' +
          '<stop offset="100%" stop-color="#0369a1"/>' +
        '</linearGradient>' +
        '<linearGradient id="opsTeal" x1="20" y1="20" x2="60" y2="60" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#2dd4bf"/>' +
          '<stop offset="100%" stop-color="#0f766e"/>' +
        '</linearGradient>' +
      '</defs>' +
      '<path d="M40 18C27.85 18 18 27.85 18 40C18 52.15 27.85 62 40 62C52.15 62 62 52.15 62 40C62 27.85 52.15 18 40 18ZM40 56C31.16 56 24 48.84 24 40C24 31.16 31.16 24 40 24C48.84 24 56 31.16 56 40C56 48.84 48.84 56 40 56Z" fill="url(#opsGrad)" fill-opacity="0.25"/>' +
      '<path d="M37 12H43V18H37V12ZM37 62H43V68H37V62ZM62 37H68V43H62V37ZM12 37H18V43H12V37ZM55.5 20.3L59.7 24.5L55.5 28.7L51.3 24.5L55.5 20.3ZM20.3 55.5L24.5 59.7L20.3 63.9L16.1 59.7L20.3 55.5ZM55.5 59.7L51.3 55.5L55.5 51.3L59.7 55.5L55.5 59.7ZM24.5 20.3L20.3 24.5L16.1 20.3L20.3 16.1L24.5 20.3Z" fill="url(#opsGrad)"/>' +
      '<rect x="29" y="27" width="22" height="26" rx="4" fill="#0f172a" stroke="url(#opsTeal)" stroke-width="2"/>' +
      '<line x1="34" y1="34" x2="46" y2="34" stroke="#38bdf8" stroke-width="2" stroke-linecap="round"/>' +
      '<line x1="34" y1="40" x2="46" y2="40" stroke="#94a3b8" stroke-width="1.8" stroke-linecap="round"/>' +
      '<line x1="34" y1="46" x2="41" y2="46" stroke="#94a3b8" stroke-width="1.8" stroke-linecap="round"/>' +
      '<circle cx="48" cy="46" r="4.5" fill="#10b981"/>' +
      '<path d="M46 46L47.5 47.5L50.5 44.5" stroke="#fff" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  /* شعار SVG احترافي لـ VISION SCAN: عدسة مسح ذكية + إطار تعرف بصري + قطعة ملابس + شعاع مسح */
  var VISION_SVG =
    '<svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="vsEm" x1="10" y1="10" x2="70" y2="70" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#34d399"/>' +
          '<stop offset="55%" stop-color="#10b981"/>' +
          '<stop offset="100%" stop-color="#06b6d4"/>' +
        '</linearGradient>' +
        '<linearGradient id="vsBeam" x1="16" y1="40" x2="64" y2="40" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#22d3ee" stop-opacity="0"/>' +
          '<stop offset="50%" stop-color="#5eead4" stop-opacity="1"/>' +
          '<stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/>' +
        '</linearGradient>' +
      '</defs>' +
      /* زوايا إطار المسح البصري */
      '<path d="M13 25V16C13 14.3 14.3 13 16 13H25" stroke="url(#vsEm)" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M55 13H64C65.7 13 67 14.3 67 16V25" stroke="url(#vsEm)" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M13 55V64C13 65.7 14.3 67 16 67H25" stroke="url(#vsEm)" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M55 67H64C65.7 67 67 65.7 67 64V55" stroke="url(#vsEm)" stroke-width="3" stroke-linecap="round"/>' +
      /* حلقة العدسة البصرية */
      '<circle cx="40" cy="40" r="21" stroke="#22d3ee" stroke-opacity="0.38" stroke-width="1.5" stroke-dasharray="5 3.5"/>' +
      '<circle cx="40" cy="40" r="16.5" fill="#06252c" fill-opacity="0.65" stroke="url(#vsEm)" stroke-opacity="0.55" stroke-width="1.2"/>' +
      /* مجسم قطعة الملابس (تيشيرت/موديل) داخل العدسة */
      '<path d="M33.5 28.5L26.5 32.5L29.5 38L32.5 36.2V51.5H47.5V36.2L50.5 38L53.5 32.5L46.5 28.5C45 31 42.8 32.2 40 32.2C37.2 32.2 35 31 33.5 28.5Z" fill="#10b981" fill-opacity="0.28" stroke="#a7f3d0" stroke-width="1.8" stroke-linejoin="round"/>' +
      /* شعاع المسح الذكي المتحرك بهدوء */
      '<g class="vs-beam">' +
        '<rect x="17" y="38.8" width="46" height="2.4" rx="1.2" fill="url(#vsBeam)"/>' +
        '<circle cx="40" cy="40" r="2.2" fill="#ecfeff"/>' +
      '</g>' +
    '</svg>';

  // زر «الرئيسية» العائم أُلغي: التنقّل من زر الهيدر فقط. هذه الدالة تنظّف أي أثر قديم.
  function ensureHomeButton() {
    var old = document.getElementById('hub-home-btn');
    if (old) old.remove();
    var fab = document.getElementById('hub-home-fab');
    if (fab) fab.remove();
  }

  function spaceSvg() { return (window.SILIO_SPACE && window.SILIO_SPACE.svg) || ''; }
  function driveSvg() { return (window.SILIO_DRIVE && window.SILIO_DRIVE.svg) || ''; }
  function chatSvg() { return (window.SILIO_CHAT && window.SILIO_CHAT.svg) || ''; }

  function hubEl() { return document.getElementById('hub'); }
  /* حالة أيقونة في البوابة لكل مستخدم: v يفتح · l ظاهر ومقفول · n مخفي */
  function hubState(k) {
    try { return (C && C.hubLvl) ? C.hubLvl(k) : 'v'; } catch (e) { return 'v'; }
  }
  function hubName(k) {
    return ({ chat: 'الشات', cut: 'CUT SILIO', operations: 'OPERATIONS', vision: 'VISION SCAN', space: 'المساحة', drive: 'جوجل درايف' })[k] || k;
  }
  function hubRefuse(k) {
    if (C && C.toast) C.toast('🔒 «' + hubName(k) + '» مقفول لك — اطلب الصلاحية من المدير');
  }
  var HUB_OF_ACT = {
    'open-chat': 'chat', 'open-cut': 'cut', 'open-operations': 'operations',
    'open-vision': 'vision', 'open-space': 'space', 'open-drive': 'drive'
  };
  function applyHubStates(el) {
    if (!el) return;
    Array.prototype.forEach.call(el.querySelectorAll('[data-hub]'), function (btn) {
      var k = HUB_OF_ACT[btn.dataset.hub];
      if (!k) return;
      var st = hubState(k);
      if (st === 'n') { btn.remove(); return; }
      if (st === 'l') {
        btn.classList.add('hub-card--lk');
        btn.setAttribute('aria-disabled', 'true');
        btn.setAttribute('data-hub-lk', '1');
        var pill = btn.querySelector('.hub-pill');
        var cta = btn.querySelector('.hub-cta');
        if (pill) { pill.className = 'hub-pill hub-pill--lock'; pill.textContent = '🔒 مقفول'; }
        if (cta) { cta.textContent = '🔒 مقفول — مش مسموح لك بالدخول'; cta.classList.add('hub-cta--lk'); }
      }
    });
  }
  function visionEl() { return document.getElementById('vision-root'); }
  function operationsEl() { return document.getElementById('operations-root'); }

  function renderPreviewBanner() {
    if (!C || !C.S || !C.S.prev) return '';
    return '<div class="hub-pvbar">' +
      '<span>👁 وضع المعاينة: أنت ترى البوابة والأنظمة الآن كما يراها <b dir="ltr">' + esc(C.S.pvName || '') + '</b></span>' +
      '<button type="button" class="b" data-hub="end-prev">إنهاء المعاينة والعودة للمالك</button>' +
    '</div>';
  }

  function renderHub() {
    var el = hubEl();
    if (!el || !C) return;
    var S = C.S;
    var waiting = !!(S.tplWait && !C.isAdmin());
    var allowed = !waiting && !!C.canVision();
    var opsAllowed = !waiting && (!C.canOps || C.canOps());
    var opsCan = opsAllowed && hubState('operations') === 'v';
    var visCan = allowed && hubState('vision') === 'v';
    var seasonLbl = C.seasonName ? C.seasonName() : '';
    var seasonKey = C.seasonKey ? C.seasonKey() : 'summer';
    var roleText = (C.roleTxt && C.roleTxt[S.role]) || S.role || '';
    var modelsCount = Array.isArray(S.models) ? S.models.length : 0;

    var visPill = waiting
      ? '<span class="hub-pill hub-pill--wait">⏳ جاري التحقق…</span>'
      : visCan
        ? '<span class="hub-pill hub-pill--ok">✔ مفعّل</span>'
        : '<span class="hub-pill hub-pill--lock" data-vision-locked="1">' + (hubState('vision') === 'l' ? '🔒 مقفول' : '🔒 غير مصرّح') + '</span>';

    var visCta = waiting
      ? '<span class="hub-cta">جاري تحميل الصلاحيات…</span>'
      : visCan
        ? '<span class="hub-cta">فتح النظام ←</span>'
        : '<span class="hub-cta">' + (hubState('vision') === 'l' ? '🔒 مقفول — مش مسموح لك بالدخول' : 'غير مصرّح — اطلب الصلاحية من المدير') + '</span>';

    var opsPill = waiting
      ? '<span class="hub-pill hub-pill--wait">⏳ جاري التحقق…</span>'
      : opsCan
        ? '<span class="hub-pill hub-pill--ops">✔ متكامل داخلياً</span>'
        : '<span class="hub-pill hub-pill--lock">' + (hubState('operations') === 'l' ? '🔒 مقفول' : '🔒 غير مصرّح') + '</span>';

    var opsCta = waiting
      ? '<span class="hub-cta">جاري تحميل الصلاحيات…</span>'
      : opsCan
        ? '<span class="hub-cta">فتح القسم ←</span>'
        : '<span class="hub-cta">' + (hubState('operations') === 'l' ? '🔒 مقفول — مش مسموح لك بالدخول' : 'غير مصرّح — اطلب الصلاحية من المدير') + '</span>';

    el.innerHTML =
      '<div class="hub-top">' +
        '<div class="hub-brand">' +
          '<div class="hub-monogram" aria-hidden="true">س</div>' +
          '<div class="hub-brand-text">' +
            '<strong>منظومة سيليو المتكاملة</strong>' +
            '<span>SILIO PLATFORM</span>' +
          '</div>' +
        '</div>' +
        '<div class="hub-actions">' +
          '<span class="hub-user-chip"><span class="hub-email" dir="ltr">' + esc(S.who || '') + '</span>' +
            '<span class="badge ' + esc(S.role || 'v') + '">' + esc(roleText) + '</span></span>' +
          (seasonLbl ? '<span class="hub-user-chip">' + (seasonKey === 'winter' ? '❄️ ' : '☀️ ') + 'الموسم ' + esc(seasonLbl) + '</span>' : '') +
          '<button type="button" class="hub-btn" data-hub="theme" title="تبديل الوضع الليلي والنهاري">◐ المظهر</button>' +
          '<button type="button" class="hub-btn hub-btn--out" data-hub="logout">تسجيل الخروج</button>' +
        '</div>' +
      '</div>' +
      renderPreviewBanner() +
      '<div class="hub-main">' +
        '<div class="hub-hero">' +
          '<div class="hub-eyebrow">✦ بوابة الدخول الموحدة</div>' +
          '<h2>اختر النظام أو القسم الذي تريد العمل عليه</h2>' +
          '<p>تنقّل بسلاسة بين نظام إنتاج القص، وقسم تشغيل الإسبانية، ونظام الفحص البصري دون إعادة تسجيل الدخول ودون فقدان حالة عملك.</p>' +
        '</div>' +
        '<div class="hub-grid">' +
          '<button type="button" class="hub-card hub-card--chat" data-hub="open-chat" aria-label="فتح الشات">' +
            '<div class="hub-card-head">' +
              '<div class="hub-emblem">' + chatSvg() + '</div>' +
              '<span class="hub-pill hub-pill--chat" id="chatUnreadPill" hidden></span>' +
            '</div>' +
            '<div class="hub-card-body">' +
              '<h3 class="hub-card-title">الشات</h3>' +
              '<p class="hub-card-sub">غرفة جماعية + محادثات خاصة</p>' +
              '<p class="hub-card-desc">كلام مباشر بين كل الأعضاء في غرفة واحدة، ومحادثة خاصة مع أي عضو، مع الصور والملفات والبحث.</p>' +
            '</div>' +
            '<div class="hub-card-foot">' +
              '<span class="hub-meta">رسائل فورية + عدّاد غير المقروء</span>' +
              '<span class="hub-cta">فتح الشات ←</span>' +
            '</div>' +
          '</button>' +

          '<button type="button" class="hub-card hub-card--cut" data-hub="open-cut" aria-label="فتح نظام CUT SILIO">' +
            '<div class="hub-card-head">' +
              '<div class="hub-emblem">' + CUT_SVG + '</div>' +
              '<span class="hub-pill hub-pill--cut">' + (seasonKey === 'winter' ? '❄️ ' : '☀️ ') + esc(seasonLbl || 'الصيفي') + '</span>' +
            '</div>' +
            '<div class="hub-card-body">' +
              '<h3 class="hub-card-title">CUT SILIO</h3>' +
              '<p class="hub-card-sub">إدارة إنتاج القص — سيليو</p>' +
              '<p class="hub-card-desc">البرنامج الرئيسي لمتابعة الإنتاج اليومي، الملخص الشهري، نواقص الموديلات، الصور وأذون القص، التحليلات، والأرشيف.</p>' +
            '</div>' +
            '<div class="hub-card-foot">' +
              '<span class="hub-meta">' + (S.loaded && S.loaded.models ? ('الموديلات في الموسم: ' + modelsCount) : 'البرنامج الرئيسي') + '</span>' +
              '<span class="hub-cta">فتح النظام ←</span>' +
            '</div>' +
          '</button>' +

          '<button type="button" class="hub-card hub-card--ops' + (opsCan ? '' : ' hub-card--locked') + '" data-hub="open-operations" aria-disabled="' + (opsCan ? 'false' : 'true') + '" aria-label="فتح قسم تشغيل الإسبانية (OPERATIONS)">' +
            '<div class="hub-card-head">' +
              '<div class="hub-emblem">' + OPERATIONS_SVG + '</div>' +
              opsPill +
            '</div>' +
            '<div class="hub-card-body">' +
              '<h3 class="hub-card-title">OPERATIONS</h3>' +
              '<p class="hub-card-sub">تشغيل الإسبانية — القسم الداخلي المتكامل</p>' +
              '<p class="hub-card-desc">سحب السيستم اليومي، إنتاج التشغيل، بطاقات الباكينج، ترحيل القطع والتراجع، الكفاءة، وطباعة Print Layout V2 مربوطة بنواقص الموديلات.</p>' +
            '</div>' +
            '<div class="hub-card-foot">' +
              '<span class="hub-meta">مزامنة تلقائية مع نواقص الموديلات</span>' +
              opsCta +
            '</div>' +
          '</button>' +

          '<button type="button" class="hub-card hub-card--vision' + (visCan ? '' : ' hub-card--locked') + '" data-hub="open-vision" aria-disabled="' + (visCan ? 'false' : 'true') + '" aria-label="فتح نظام VISION SCAN">' +
            '<div class="hub-card-head">' +
              '<div class="hub-emblem">' + VISION_SVG + '</div>' +
              visPill +
            '</div>' +
            '<div class="hub-card-body">' +
              '<h3 class="hub-card-title">VISION SCAN</h3>' +
              '<p class="hub-card-sub">فحص والتعرف على الموديلات</p>' +
              '<p class="hub-card-desc">نظام ذكي مستقل للفحص البصري والتعرف على الموديلات وأذون القص بالاعتماد المباشر على بيانات وصور سيليو في جميع المواسم.</p>' +
            '</div>' +
            '<div class="hub-card-foot">' +
              '<span class="hub-meta">صلاحية مستقلة (vision.access)</span>' +
              visCta +
            '</div>' +
          '</button>' +

          '<button type="button" class="hub-card hub-card--space" data-hub="open-space" aria-label="فتح مؤشر المساحة">' +
            '<div class="hub-card-head">' +
              '<div class="hub-emblem">' + spaceSvg() + '</div>' +
              '<span class="hub-pill hub-pill--space">قراءة فقط</span>' +
            '</div>' +
            '<div class="hub-card-body">' +
              '<h3 class="hub-card-title">المساحة</h3>' +
              '<p class="hub-card-sub">مؤشر مساحة قاعدة البيانات والصور</p>' +
              '<p class="hub-card-desc">حجم قاعدة البيانات مقابل 500 م.ب، عدد السجلات في كل جدول، وحجم صور الموديلات — قراءة مباشرة دون أي تعديل على البيانات.</p>' +
            '</div>' +
            '<div class="hub-card-foot">' +
              '<span class="hub-meta">تحديث عند كل فتح</span>' +
              '<span class="hub-cta">فتح المؤشر ←</span>' +
            '</div>' +
          '</button>' +

          '<button type="button" class="hub-card hub-card--drive" data-hub="open-drive" aria-label="فتح النسخ الاحتياطي على جوجل درايف">' +
            '<div class="hub-card-head">' +
              '<div class="hub-emblem">' + driveSvg() + '</div>' +
              '<span class="hub-pill hub-pill--drive">نسخ احتياطي</span>' +
            '</div>' +
            '<div class="hub-card-body">' +
              '<h3 class="hub-card-title">جوجل درايف</h3>' +
              '<p class="hub-card-sub">نسخة كاملة من البرنامج على درايفك</p>' +
              '<p class="hub-card-desc">بتاخد كل حاجة وترفعها على الدرايف مع التحقق من كل ملف. مش بتمسح أي حاجة.</p>' +
            '</div>' +
            '<div class="hub-card-foot">' +
              '<span class="hub-meta">تلقائي كل ٦ شهور</span>' +
              '<span class="hub-cta">فتح النسخ ←</span>' +
            '</div>' +
          '</button>' +
        '</div>' +
      '</div>';
    applyHubStates(el);
  }

  function renderVisionShell() {
    var el = visionEl();
    if (!el || !C) return;
    if (!C.canVision()) {
      if (window.SILIO_VISION && SILIO_VISION.unmount) SILIO_VISION.unmount();
      el.innerHTML = '';
      return;
    }
    if (window.SILIO_VISION && typeof SILIO_VISION.mount === 'function') {
      SILIO_VISION.mount(el, C);
      return;
    }
    var S = C.S;
    var roleText = (C.roleTxt && C.roleTxt[S.role]) || S.role || '';
    el.innerHTML =
      '<div class="vs-top">' +
        '<div class="vs-brand">' +
          '<div class="vs-brand-ico">' + VISION_SVG + '</div>' +
          '<div class="vs-brand-title">' +
            '<strong>VISION SCAN</strong>' +
            '<span>فحص والتعرف على الموديلات</span>' +
          '</div>' +
        '</div>' +
        '<div class="vs-actions">' +
          '<span class="hub-user-chip" style="background:rgba(16,185,129,0.14);color:#d1fae5"><span class="hub-email" dir="ltr">' + esc(S.who || '') + '</span>' +
            '<span class="badge ' + esc(S.role || 'v') + '">' + esc(roleText) + '</span></span>' +
          '<button type="button" class="vs-btn" data-hub="home">⌂ الرئيسية</button>' +
          '<button type="button" class="vs-btn vs-btn--out" data-hub="logout">تسجيل الخروج</button>' +
        '</div>' +
      '</div>';
  }

  function leaveVisionIfActive() {
    if (window.SILIO_VISION && typeof SILIO_VISION.unmount === 'function') {
      SILIO_VISION.unmount();
    }
    var v = visionEl();
    if (v) v.innerHTML = '';
  }

  function leaveOperationsIfActive() {
    if (window.SILIO_OPS && typeof SILIO_OPS.unmount === 'function') {
      SILIO_OPS.unmount();
    }
  }

  function applyMode(mod) {
    if (!C) return;
    if (mod !== 'hub' && hubState(mod) !== 'v') { hubRefuse(mod); mod = 'hub'; }
    var prevMod = C.S.mod;
    C.S.mod = mod;
    document.body.dataset.mod = mod;
    if (mod === 'hub') {
      leaveVisionIfActive();
      leaveOperationsIfActive();
      renderHub();
      window.scrollTo(0, 0);
    } else if (mod === 'vision') {
      leaveOperationsIfActive();
      if (prevMod === 'vision' && window.SILIO_VISION && SILIO_VISION.getState && SILIO_VISION.getState().mounted) {
        if (SILIO_VISION.onPermsChanged) SILIO_VISION.onPermsChanged();
      } else {
        renderVisionShell();
      }
      window.scrollTo(0, 0);
    } else if (mod === 'operations') {
      leaveVisionIfActive();
      if (window.SILIO_OPS && typeof SILIO_OPS.mount === 'function') {
        SILIO_OPS.mount(operationsEl(), C);
      }
      window.scrollTo(0, 0);
    } else if (mod === 'cut') {
      leaveVisionIfActive();
      leaveOperationsIfActive();
      if (C.onEnterCut) C.onEnterCut();
    }
  }

  var domBound = false;
  function bindDomEvents() {
    if (domBound) return;
    domBound = true;
    document.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest && ev.target.closest('[data-hub]');
      if (!btn || !C) return;
      var act = btn.dataset.hub;
      var hk = HUB_OF_ACT[act];
      if (hk && hubState(hk) !== 'v') { hubRefuse(hk); return; }
      if (act === 'open-chat') {
        if (window.SILIO_CHAT && typeof SILIO_CHAT.open === 'function') SILIO_CHAT.open(C);
      } else if (act === 'open-cut') {
        H.open('cut');
      } else if (act === 'open-operations') {
        H.open('operations');
      } else if (act === 'open-vision') {
        H.open('vision');
      } else if (act === 'open-space') {
        if (window.SILIO_SPACE && typeof SILIO_SPACE.open === 'function') SILIO_SPACE.open(C);
      } else if (act === 'open-drive') {
        if (window.SILIO_DRIVE && typeof SILIO_DRIVE.open === 'function') SILIO_DRIVE.open(C);
      } else if (act === 'home') {
        H.open('hub');
      } else if (act === 'logout') {
        if (window.SILIO_VISION && typeof SILIO_VISION.unmount === 'function') SILIO_VISION.unmount();
        leaveOperationsIfActive();
        if (C.signOut) C.signOut();
      } else if (act === 'theme') {
        var r = document.documentElement;
        r.dataset.theme = r.dataset.theme === 'dark' ? 'light' : 'dark';
      } else if (act === 'end-prev') {
        if (C.endPreview) C.endPreview();
      }
    });
  }

  H.bind = function (ctx) {
    C = ctx;
    ensureHomeButton();
    bindDomEvents();
  };

  H.ready = function () { return !!C; };

  H.getMode = function () { return (C && C.S && C.S.mod) || 'hub'; };

  H.open = function (mod) {
    if (!C || !C.S || !C.S.uid) return false;
    if (mod !== 'hub' && hubState(mod) !== 'v') {
      hubRefuse(mod);
      if (C.S.mod === mod) applyMode('hub');
      return false;
    }
    if (mod === 'operations') {
      if (C.S.tplWait && !C.isAdmin()) {
        C.toast('جاري تحميل الصلاحيات… حاول بعد لحظة');
        return false;
      }
      if (C.canOps && !C.canOps()) {
        C.toast('ليست لديك صلاحية الدخول إلى قسم تشغيل الإسبانية — تواصل مع مدير النظام');
        if (C.S.mod === 'operations') applyMode('hub');
        return false;
      }
      applyMode('operations');
      return true;
    }
    if (mod === 'vision') {
      if (C.S.tplWait && !C.isAdmin()) {
        C.toast('جاري تحميل الصلاحيات… حاول بعد لحظة');
        return false;
      }
      if (!C.canVision()) {
        C.toast('ليست لديك صلاحية الدخول إلى VISION SCAN — تواصل مع مدير النظام');
        if (C.S.mod === 'vision') applyMode('hub');
        return false;
      }
      applyMode('vision');
      return true;
    }
    if (mod === 'cut') {
      applyMode('cut');
      return true;
    }
    applyMode('hub');
    return true;
  };

  H.onLogin = function () {
    if (!C) return;
    ensureHomeButton();
    applyMode('hub');
    if (window.SILIO_CHAT && typeof SILIO_CHAT.start === 'function' && hubState('chat') === 'v') {
      SILIO_CHAT.start(C).then(function (ok) {
        if (ok && SILIO_CHAT.paintBadge) SILIO_CHAT.paintBadge();
      }, function () {});
    }
  };

  H.onLogout = function () {
    if (window.SILIO_CHAT && typeof SILIO_CHAT.stop === 'function') {
      SILIO_CHAT.stop();
    }
    if (window.SILIO_VISION && typeof SILIO_VISION.onLogout === 'function') {
      SILIO_VISION.onLogout();
    }
    if (window.SILIO_OPS && typeof SILIO_OPS.onLogout === 'function') {
      SILIO_OPS.onLogout();
    }
    if (C && C.S) C.S.mod = 'hub';
    delete document.body.dataset.mod;
    var h = hubEl(), v = visionEl(), o = operationsEl();
    if (h) h.innerHTML = '';
    if (v) v.innerHTML = '';
    if (o) o.innerHTML = '';
  };

  H.onPermsChanged = function () {
    if (!C || !C.S || !C.S.uid) return;
    var cur = C.S.mod;
    if (cur && cur !== 'hub' && hubState(cur) !== 'v') {
      applyMode('hub');
      C.toast('🔒 تم إقفال «' + hubName(cur) + '» — تم إعادتك إلى الشاشة الرئيسية');
      return;
    }
    if (C.S.mod === 'vision' && !(C.S.tplWait && !C.isAdmin()) && !C.canVision()) {
      applyMode('hub');
      C.toast('تم سحب صلاحية الدخول إلى VISION SCAN — تم إعادتك إلى الشاشة الرئيسية');
      return;
    }
    if (C.S.mod === 'hub') {
      renderHub();
    } else if (C.S.mod === 'vision') {
      if (window.SILIO_VISION && SILIO_VISION.getState && SILIO_VISION.getState().mounted) {
        if (SILIO_VISION.onPermsChanged) SILIO_VISION.onPermsChanged();
      } else {
        renderVisionShell();
      }
    }
  };

  H.refresh = function () {
    if (!C || !C.S || !C.S.uid) return;
    if (C.S.mod === 'hub') {
      renderHub();
    } else if (C.S.mod === 'vision') {
      if (window.SILIO_VISION && SILIO_VISION.getState && SILIO_VISION.getState().mounted) {
        if (SILIO_VISION.onPermsChanged) SILIO_VISION.onPermsChanged();
      } else {
        renderVisionShell();
      }
    }
  };
})();
