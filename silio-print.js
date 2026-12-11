/* =====================================================================
   silio-print.js — مولّد ورقة A4 واحدة لكل تصدير PDF
   كل تصدير في البرنامج (الباكينج، الملخص، أي تبويب) يمرّ من هنا:
   نفس الورقة، نفس الترويسة، نفس @page — فلا تختلف التصديرات عن بعضها.
   ===================================================================== */
(function () {
  'use strict';
  var W = window.SILIO_PRINT = window.SILIO_PRINT || {};
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  // مالك وحيد لقاعدة @page: أي تعديل على مقاس الورق يحدث هنا فقط
  W.setPage = function (orient) {
    var safe = orient === 'landscape' ? 'landscape' : 'portrait';
    var st = document.getElementById('packingPrintPageStyle');
    if (!st) {
      st = document.createElement('style');
      st.id = 'packingPrintPageStyle';
      document.head.appendChild(st);
    }
    st.textContent = '@page { size: A4 ' + safe + '; margin: 8mm; }';
    var r = document.getElementById('silioPrintRoot');
    if (r) {
      r.classList.toggle('is-portrait', safe === 'portrait');
      r.classList.toggle('is-landscape', safe === 'landscape');
    }
    return safe;
  };

  W.root = function () {
    var root = document.getElementById('silioPrintRoot');
    if (!root) {
      root = document.createElement('div');
      root.id = 'silioPrintRoot';
      document.body.appendChild(root);
    }
    return root;
  };

  // ورقة كاملة: ترويسة الباكينج نفسها + جسم المحتوى
  W.sheet = function (opt) {
    opt = opt || {};
    var title = opt.title || '', sub = opt.subtitle || '', body = opt.body || '', meta = opt.meta || '';
    return '<div class="silio-print-doc" dir="rtl">' +
      '<div class="print-header-bar">' +
        '<img src="./operations-assets/logo-ht.jpeg" alt="HT" class="print-logo" />' +
        '<div class="print-title-block">' +
          '<h1>' + esc(title) + '</h1>' +
          (sub ? '<div class="print-subtitle">' + esc(sub) + '</div>' : '') +
        '</div>' +
        '<img src="./operations-assets/logo-italiano.png" alt="ITALIANO" class="print-logo" />' +
      '</div>' +
      (meta ? '<div class="print-meta-line">' + meta + '</div>' : '') +
      body +
      '</div>';
  };

  // يبني الورقة ويطبعها من نفس الجذر المستخدم في الباكينج
  W.print = function (html, orient) {
    var root = W.root();
    root.innerHTML = html;
    W.setPage(orient || 'portrait');
    document.body.classList.add('silio-printing');
    var done = function () {
      document.body.classList.remove('silio-printing');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done, { once: true });
    var imgs = root.querySelectorAll('img');
    var i;
    for (i = 0; i < imgs.length; i++) imgs[i].loading = 'eager';
    setTimeout(function () { window.print(); }, 60);
  };
})();
