/* سيليو — تثبيت التطبيق (PWA): تسجيل الـ Service Worker + زر «تثبيت التطبيق» + إرشاد iPhone. لا يغيّر أي وظيفة أو بيانات. */
(function () {
  'use strict';
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
  var standalone = function () { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; };
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var deferred = null, btn = null;
  function refresh() { if (btn) btn.style.display = (!standalone() && (deferred || ios)) ? '' : 'none'; }
  function make() {
    var hd = document.querySelector('header'); if (!hd || btn) return;
    btn = document.createElement('button'); btn.type = 'button'; btn.id = 'pwa-install'; btn.className = 'b y';
    btn.textContent = '📲 تثبيت التطبيق'; btn.title = 'تثبيت سيليو على جهازك'; btn.style.display = 'none';
    var out = document.getElementById('logout'); out ? hd.insertBefore(btn, out) : hd.appendChild(btn);
    btn.addEventListener('click', function () {
      if (deferred) { var p = deferred; deferred = null; refresh(); p.prompt(); if (p.userChoice) p.userChoice.catch(function () {}); }
      else if (ios) help();
    });
    refresh();
  }
  function help() {
    var o = document.createElement('div');
    o.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:16px';
    o.innerHTML = '<div dir="rtl" style="background:#fff;color:#1d2433;border-radius:12px;max-width:380px;width:100%;padding:18px;font:15px/1.8 sans-serif">' +
      '<h3 style="margin:0 0 8px;color:#1f3864">تثبيت سيليو على iPhone</h3>' +
      '<ol style="margin:0;padding-inline-start:20px"><li>افتح الموقع في متصفح <b>Safari</b>.</li><li>اضغط زر المشاركة <b>⬆️</b> (مربع وسهم لأعلى).</li><li>مرّر واختر <b>«إضافة إلى الشاشة الرئيسية»</b>.</li><li>اضغط <b>«إضافة»</b>، وسيظهر «سيليو» كتطبيق على شاشتك.</li></ol>' +
      '<button type="button" style="margin-top:12px;width:100%;padding:9px;border:0;border-radius:8px;background:#1f3864;color:#fff;font:inherit;cursor:pointer">حسناً</button></div>';
    o.addEventListener('click', function (e) { if (e.target === o || e.target.tagName === 'BUTTON') o.remove(); });
    document.body.appendChild(o);
  }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; refresh(); });
  window.addEventListener('appinstalled', function () { deferred = null; refresh(); });
  // زر «تثبيت التطبيق» الوحيد موجود في index.html؛ هنا تسجيل الـ Service Worker فقط.
})();
