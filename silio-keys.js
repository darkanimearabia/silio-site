/* ==========================================================================
   SILIO V7 — طبقة لوحة المفاتيح الموحّدة (CUT / OPERATIONS / VISION)
   1) Enter داخل أي خانة نص = سطر جديد، ولا يرسل النموذج أبدًا.
   2) الأسهم لأعلى/لأسفل تتحرّك سطرًا بسطر داخل الخانات متعددة الأسطر.
   3) التنقّل بالتاب بين كل الخانات من غير ماوس، مع إطار واضح للخانة النشِطة.
   ========================================================================== */
(function () {
  'use strict';

  var SKIP_TYPES = { number: 1, date: 1, time: 1, month: 1, week: 1, datetime_local: 1, checkbox: 1, radio: 1, file: 1, range: 1, color: 1, submit: 1, button: 1, reset: 1, hidden: 1 };

  function isTextField(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    var t = (el.type || 'text').toLowerCase();
    return !SKIP_TYPES[t];
  }

  function autoGrow(ta) {
    if (!ta || ta.tagName !== 'TEXTAREA') return;
    ta.style.height = 'auto';
    ta.style.height = Math.max(ta.scrollHeight, 36) + 'px';
  }

  // تحويل خانة نص مفردة إلى محرّر متعدد الأسطر: نفس الاسم والقيمة والخصائص.
  // الخانات التي لها id تُترك كما هي حتى لا ينكسر أي كود يبحث عنها بالمعرّف.
  function upgrade(el) {
    if (!el || el.tagName !== 'INPUT') return el;
    if (el.dataset && el.dataset.silioMultiline === '1') return el;
    if (!isTextField(el)) return el;
    if (el.id) return el;
    if (el.readOnly || el.disabled) return el;
    var ta = document.createElement('textarea');
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i];
      if (a.name === 'type' || a.name === 'value' || a.name === 'size') continue;
      try { ta.setAttribute(a.name, a.value); } catch (e) {}
    }
    ta.value = el.value || '';
    ta.rows = 1;
    ta.classList.add('silio-multiline');
    ta.dataset.silioMultiline = '1';
    if (el.style && el.style.cssText) ta.style.cssText = el.style.cssText;
    ta.addEventListener('input', function () { autoGrow(ta); });
    if (el.parentNode) el.parentNode.replaceChild(ta, el);
    autoGrow(ta);
    return ta;
  }

  function upgradeAll(root) {
    var scope = root || document;
    var list = scope.querySelectorAll ? scope.querySelectorAll('input') : [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.form && isTextField(el)) upgrade(el);
    }
  }

  // Enter: سطر جديد داخل أي خانة نص، ومنع إرسال النموذج
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Enter' || ev.isComposing) return;
    var t = ev.target;
    if (!t) return;
    if (t.tagName === 'TEXTAREA' || t.isContentEditable) return; // السطر الجديد طبيعي
    if (!isTextField(t)) return;
    if (t.tagName !== 'INPUT') return;

    // داخل النماذج: سطر جديد. خارج النماذج (فلاتر وبحث): Enter لا يرسل ولا يضيف سطرًا.
    if (!t.form) { ev.preventDefault(); ev.stopPropagation(); return; }
    var pos = (typeof t.selectionStart === 'number') ? t.selectionStart : (t.value || '').length;
    var val = t.value || '';
    ev.preventDefault();
    ev.stopPropagation();
    var multi = upgrade(t);
    if (multi && multi.tagName === 'TEXTAREA') {
      multi.value = val.slice(0, pos) + '\n' + val.slice(pos);
      multi.focus();
      try { multi.setSelectionRange(pos + 1, pos + 1); } catch (e) {}
      autoGrow(multi);
      multi.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, true);

  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t && t.tagName === 'TEXTAREA' && t.classList && t.classList.contains('silio-multiline')) autoGrow(t);
  }, true);


  // ---------- التنقّل بالأسهم بين الأزرار والحقول (شاشات القص: الإنتاج اليومي والملخص الشهري) ----------
  var NAV_ROOT = '#view';
  var FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

  function visible(el) {
    if (!el || el.disabled) return false;
    if (el.type === 'hidden') return false;
    var r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    var st = window.getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none';
  }

  function focusables(root) {
    var list = root.querySelectorAll(FOCUSABLE);
    var out = [];
    for (var i = 0; i < list.length; i++) if (visible(list[i])) out.push(list[i]);
    return out;
  }

  function caretAtEnd(el) {
    try {
      if (typeof el.selectionStart !== 'number') return true;
      return el.selectionStart === el.selectionEnd && el.selectionStart >= (el.value || '').length;
    } catch (e) { return true; }
  }
  function caretAtStart(el) {
    try {
      if (typeof el.selectionStart !== 'number') return true;
      return el.selectionStart === el.selectionEnd && el.selectionStart === 0;
    } catch (e) { return true; }
  }

  function move(root, from, dir) {
    var list = focusables(root);
    if (!list.length) return false;
    var i = list.indexOf(from);
    if (i === -1) { list[0].focus(); return true; }
    var n = i + dir;
    if (n < 0 || n >= list.length) return false;
    list[n].focus();
    try { list[n].scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
    return true;
  }

  document.addEventListener('keydown', function (ev) {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    var root = document.querySelector(NAV_ROOT);
    if (!root) return;
    var t = ev.target;
    if (!t || !root.contains(t)) return;
    var isText = t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !SKIP_TYPES[(t.type || 'text').toLowerCase()]);
    var multiline = t.tagName === 'TEXTAREA' && (t.value || '').indexOf('\n') !== -1;

    if (ev.key === 'ArrowDown') {
      if (multiline && !caretAtEnd(t)) return;      // تحرّك سطرًا داخل المحرّر
      if (move(root, t, 1)) ev.preventDefault();
      return;
    }
    if (ev.key === 'ArrowUp') {
      if (multiline && !caretAtStart(t)) return;
      if (move(root, t, -1)) ev.preventDefault();
      return;
    }
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
      if (isText) return;                            // داخل الحقول: تحرّك المؤشر عادي
      if (move(root, t, ev.key === 'ArrowRight' ? -1 : 1)) ev.preventDefault();
      return;
    }
  }, false);

  // أي نموذج يُفتح لاحقًا (مودال) تُرقّى خاناته تلقائيًا
  var mo = new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var added = muts[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        var n = added[j];
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'INPUT') { if (n.form && isTextField(n)) upgrade(n); }
        else upgradeAll(n);
      }
    }
  });

  function boot() {
    upgradeAll(document);
    try { mo.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.SILIO_KEYS = { upgrade: upgrade, upgradeAll: upgradeAll, autoGrow: autoGrow, isTextField: isTextField };
})();
