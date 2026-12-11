(function (global) {
  'use strict';

  var E = window.SpanishOpsEngine;
  var DEMO = window.SpanishOpsDemoData;
  var STORAGE_KEY = 'spanish_ops_proto_v1';
  var THEME_STORAGE_KEY = 'spanish_ops_theme_v1';
  var THEMES = {
    daylight: 'الوضع النهاري',
    night: 'الوضع الليلي'
  };
  var VALID_TABS = ['pulls', 'ops', 'packing', 'closed', 'pending'];
  var ctx = null;
  var boundCtx = null;
  var eventsAttached = false;
  var seasonHookBound = false;
  var opsRootEl = null;
  var opsRealtimeChannel = null;
  var opsRealtimeSeason = null;
  var opsLoadingFromDb = false;
  var opsRealtimeTimer = null;
  var SHELL_HTML = "<header class=\"app-header\">\n    <div class=\"header-main\">\n      <div class=\"brand-wrap\">\n        <img src=\"./operations-assets/logo-ht.jpeg\" alt=\"HT\" class=\"brand-logo\" />\n        <div class=\"brand-text\">\n          <h1>مشروع «تشغيل الإسبانية» <span class=\"badge badge-proto\">منظومة سيليو V7</span></h1>\n          <p class=\"subtitle\">سحب السيستم اليومي، إنتاج التشغيل، بطاقات الباكينج، الترحيل والتراجع والكفاءة — محفوظة سحابيًا</p>\n        </div>\n        <img src=\"./operations-assets/logo-italiano.png\" alt=\"ITALIANO\" class=\"brand-logo brand-logo-wide\" />\n      </div>\n\n      <div class=\"session-controls\"><button type=\"button\" id=\"opsBackToHubBtn\" class=\"ops-silio-nav-btn ops-silio-nav-btn--hub\">⌂ الرئيسية</button><button type=\"button\" id=\"opsManualSyncBtn\" class=\"ops-silio-nav-btn ops-silio-nav-btn--sync\" title=\"تحديث ومزامنة البيانات من قاعدة البيانات\">🔄 تحديث ومزامنة</button>\n        <div class=\"control-group\" title=\"الموسم النشط في سيليو\"><label>الموسم:</label><span id=\"opsSeasonPill\" class=\"badge badge-open\">الصيفي</span></div>\n        <div class=\"control-group\">\n          <label for=\"userNameInput\">المستخدم:</label>\n          <input id=\"userNameInput\" type=\"text\" value=\"محمد أشرف\" maxlength=\"40\" />\n        </div>\n        <div class=\"control-group\">\n          <label for=\"userRoleSelect\">الصلاحية:</label>\n          <select id=\"userRoleSelect\">\n            <option value=\"admin\">مدير (Admin)</option>\n            <option value=\"data_entry\">داتا إنتري (Data Entry)</option>\n            <option value=\"viewer\">متابع (Viewer)</option>\n          </select>\n        </div>\n        <div class=\"theme-picker-wrap\">\n          <button type=\"button\" id=\"themePickerBtn\" class=\"theme-picker-btn\" aria-haspopup=\"listbox\" aria-expanded=\"false\" title=\"تغيير مظهر التطبيق\">\n            <svg class=\"ui-icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M12 3a9 9 0 0 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.3A4.7 4.7 0 0 0 22 9.7C22 6 17.5 3 12 3zm-4.5 9A1.5 1.5 0 1 1 9 10.5 1.5 1.5 0 0 1 7.5 12zm3-4A1.5 1.5 0 1 1 12 6.5 1.5 1.5 0 0 1 10.5 8zm4 0A1.5 1.5 0 1 1 16 6.5 1.5 1.5 0 0 1 14.5 8zm3 4a1.5 1.5 0 1 1 1.5-1.5 1.5 1.5 0 0 1-1.5 1.5z\"/></svg>\n            <span>المظهر: <strong id=\"currentThemeLabel\">الوضع النهاري</strong></span>\n            <span class=\"theme-chevron\">▾</span>\n          </button>\n          <div id=\"themePickerMenu\" class=\"theme-picker-menu\" role=\"listbox\" aria-label=\"اختيار نظام المظهر\" hidden>\n            <div class=\"theme-menu-header\">اختر نظام المظهر</div>\n            <button type=\"button\" class=\"theme-option\" role=\"option\" data-select-theme=\"daylight\">\n              <span class=\"theme-swatches\"><i style=\"background:#f8f8f8\"></i><i style=\"background:#1c1c1c\"></i><i style=\"background:#4f4f4f\"></i></span>\n              <span class=\"theme-option-text\"><strong>الوضع النهاري</strong><small>سطوع متوازن ووضوح عالٍ للعمل اليومي</small></span>\n            </button>\n            <button type=\"button\" class=\"theme-option\" role=\"option\" data-select-theme=\"night\">\n              <span class=\"theme-swatches\"><i style=\"background:#161616\"></i><i style=\"background:#252525\"></i><i style=\"background:#989898\"></i></span>\n              <span class=\"theme-option-text\"><strong>الوضع الليلي</strong><small>خلفية داكنة عالية التباين للإضاءة المنخفضة</small></span>\n            </button>\n          </div>\n        </div>\n        <button type=\"button\" id=\"openWipeAllModalBtn\" class=\"btn btn-danger btn-sm\" title=\"مسح جميع بيانات البرنامج التشغيلية والاختبارية دون المساس بملف Excel الأصلي\">مسح جميع بيانات البرنامج</button>\n      </div>\n    </div>\n\n    <div id=\"datasetBanner\" class=\"dataset-banner\" hidden></div>\n\n    <nav class=\"main-tabs\" role=\"tablist\" aria-label=\"أقسام النظام\">\n      <button type=\"button\" class=\"tab-btn active\" data-tab=\"pulls\">\n        <svg class=\"ui-icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 5h16v3H4V5zm0 5.5h16v3H4v-3zM4 16h16v3H4v-3z\"/></svg>\n        <span>1. شيت «سحب السيستم»</span>\n      </button>\n      <button type=\"button\" class=\"tab-btn\" data-tab=\"ops\">\n        <svg class=\"ui-icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M3 13h4v8H3v-8zm7-6h4v14h-4V7zm7-4h4v18h-4V3z\"/></svg>\n        <span>2. شيت «إنتاج التشغيل»</span>\n      </button>\n      <button type=\"button\" class=\"tab-btn\" data-tab=\"packing\">\n        <svg class=\"ui-icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M21 7.5 12 3 3 7.5v9L12 21l9-4.5v-9zM12 5.2l6.4 3.2-2.7 1.35L9.3 6.55 12 5.2zm-7 4.4 6 3v6.1l-6-3v-6.1zm8 9.1v-6.1l6-3v6.1l-6 3z\"/></svg>\n        <span>3. الباكينج (ترنج / تيشرت / بنطلون / الكفاءة)</span>\n      </button>\n      <button type=\"button\" class=\"tab-btn\" data-tab=\"closed\">\n        <svg class=\"ui-icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M17 9h-1V7a4 4 0 0 0-8 0v2H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2zm-7-2a2 2 0 1 1 4 0v2h-4V7z\"/></svg>\n        <span>4. الموديلات المغلقة <span id=\"closedTabCount\" class=\"badge badge-closed\">0</span></span>\n      </button>\n      <button type=\"button\" class=\"tab-btn\" data-tab=\"pending\">\n        <svg class=\"ui-icon\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 5v5.6l4.2 2.5-.8 1.3-5.4-3.2V7h2z\"/></svg>\n        <span>5. الموديلات المعلقة <span id=\"pendingTabCount\" class=\"badge badge-open\">0</span></span>\n      </button>\n      \n    </nav>\n  </header>\n\n  <main class=\"app-main\">\n    <!-- PERSISTENT CLOSED PACKING ALERT BAR -->\n    <div id=\"closedPackingAlertsBar\" class=\"closed-alerts-bar\" hidden></div>\n\n    <!-- TAB 1: SYSTEM PULLS -->\n    <section id=\"tab-pulls\" class=\"tab-panel active\"></section>\n\n    <!-- TAB 2: DAILY OPERATIONS PRODUCTION -->\n    <section id=\"tab-ops\" class=\"tab-panel\"></section>\n\n    <!-- TAB 3: PACKING LISTS -->\n    <section id=\"tab-packing\" class=\"tab-panel\"></section>\n\n    <!-- TAB 4: CLOSED MODELS PAGE -->\n    <section id=\"tab-closed\" class=\"tab-panel\"></section>\n    <!-- TAB 5: PENDING MODELS PAGE -->\n    <section id=\"tab-pending\" class=\"tab-panel\"></section>\n    \n  </main>\n\n  <!-- MODAL FOR IMPORTING / ADDING PULL RECORD -->\n  <div id=\"addPullModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-wide\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"addPullTitle\">\n      <h3 id=\"addPullTitle\">إضافة حركة جديدة إلى «سحب السيستم»</h3>\n      <form id=\"addPullForm\" class=\"form-grid\">\n        <label>رقم المستند\n          <input type=\"text\" name=\"docNo\" required value=\"99100\" />\n        </label>\n        <label>تاريخ المستند\n          <input type=\"text\" name=\"docDate\" required value=\"2026/11/12\" />\n        </label>\n        <label>من المخزن\n          <select name=\"warehouseRaw\">\n            <option value=\"انتاج ايطاليانو 4 (اسبانية صالة 1)\">انتاج ايطاليانو 4 (اسبانية صالة 1)</option>\n            <option value=\"انتاج ايطاليانو 4 (اسبانية صالة 2)\" selected>انتاج ايطاليانو 4 (اسبانية صالة 2)</option>\n          </select>\n        </label>\n        <label>صرف ل\n          <select name=\"issuedToRaw\">\n            <option value=\"مكتبHT\">مكتبHT</option>\n            <option value=\"مخزن فاركو درجة صيفى\">مخزن فاركو درجة صيفى</option>\n          </select>\n        </label>\n        <label>الرقم المختصر (الموديل)\n          <input type=\"text\" name=\"shortCode\" required value=\"9001\" />\n        </label>\n        <label>رقم الصنف\n          <input type=\"text\" name=\"itemCodeRaw\" required value=\"990209001\" />\n        </label>\n        <label>اسم الصنف\n          <input type=\"text\" name=\"itemNameRaw\" required value=\"ثرى ترنج كابتشو مقفول /اسود/اسود/4 قطع\" />\n        </label>\n        <label>نوع القطعة / القسم\n          <select name=\"departmentRaw\">\n            <option value=\"ترنج شتوى رجالى\">ترنج شتوى رجالى (ترنج كامل)</option>\n            <option value=\"تيشيرت شتوى رجالى\">تيشيرت شتوى رجالى</option>\n            <option value=\"بنطلون شتوى رجالى\">بنطلون شتوى رجالى</option>\n          </select>\n        </label>\n        <label>المجموعة\n          <input type=\"text\" name=\"groupRaw\" required value=\"ترنج كابيتشو مقفول\" />\n        </label>\n        <label>ملاحظات (التصنيف)\n          <select name=\"notesRaw\">\n            <option value=\"ثري شتوي م : (9001)\">ثري شتوي (ثري)</option>\n            <option value=\"مكسر شتوي\">مكسر شتوي</option>\n            <option value=\"درجة شتوي\">درجة شتوي</option>\n            <option value=\"كفاءة شتوي\">كفاءة شتوي</option>\n            <option value=\"ديفوهات مكسر شتوي\">ديفوهات مكسر شتوي (مستبعد من الباكينج)</option>\n            <option value=\"ديفوهات درجة شتوي\">ديفوهات درجة شتوي (مستبعد من الباكينج)</option>\n            <option value=\"عينات عدد اكياس المستند = 1\">عينات (مستبعد من الباكينج)</option>\n          </select>\n        </label>\n        <label>اللون\n          <input type=\"text\" name=\"colorRaw\" required value=\"أسود / أسود\" />\n        </label>\n        <label>المقاس\n          <input type=\"text\" name=\"sizeRaw\" required value=\"12/14/16/18\" />\n        </label>\n        <label>الكمية\n          <input type=\"number\" name=\"qty\" min=\"1\" step=\"1\" required value=\"2\" />\n        </label>\n        <label>عدد القطع بالثري (اتركه فارغًا لغير الثري)\n          <input type=\"number\" name=\"piecesPerTheri\" min=\"1\" step=\"1\" value=\"4\" />\n        </label>\n        <div class=\"modal-actions full-row\">\n          <button type=\"button\" id=\"cancelAddPullBtn\" class=\"btn btn-secondary\">إلغاء</button>\n          <button type=\"submit\" class=\"btn btn-primary\">إضافة إلى سحب السيستم</button>\n        </div>\n      </form>\n\n      <hr class=\"divider\" />\n      <div class=\"csv-import-box\">\n        <h4>أو استيراد ملف سحب اليوم (CSV / TSV / XLSX) أو لصق النص:</h4>\n        <textarea id=\"csvPasteArea\" rows=\"4\" placeholder=\"الصق سطور CSV/TSV هنا (بما في ذلك صف العناوين)...\"></textarea>\n        <div class=\"inline-actions\">\n          <input type=\"file\" id=\"csvFileInput\" accept=\".csv,.txt,.tsv,.xlsx\" />\n          <button type=\"button\" id=\"importCsvBtn\" class=\"btn btn-outline\">استيراد إلى قائمة سحب اليوم</button>\n        </div>\n      </div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR FULL MANUAL PACKING EDITING (ADD ITEM / EDIT ITEM / EDIT ROW) -->\n  <div id=\"manualPackingModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-wide\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"manualModalTitle\">\n      <h3 id=\"manualModalTitle\">تعديل يدوي لمحتويات الباكينج</h3>\n      <div id=\"manualModalBody\"></div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR POSTING REVIEW («ترحيل الشغل») -->\n  <div id=\"postReviewModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-wide\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"postReviewTitle\">\n      <h3 id=\"postReviewTitle\">مراجعة ما سيتم ترحيله قبل التأكيد («ترحيل الشغل»)</h3>\n      <div id=\"postReviewBody\"></div>\n      <div class=\"modal-actions\">\n        <button type=\"button\" id=\"cancelPostBtn\" class=\"btn btn-secondary\">إلغاء</button>\n        <button type=\"button\" id=\"confirmPostBtn\" class=\"btn btn-primary\">تأكيد الترحيل</button>\n      </div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR CREATING MANUAL PACKING CARD FOR NEW/TRANSFERRED MODEL -->\n  <div id=\"createNewModelPackingModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-wide\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"createNewModelTitle\">\n      <h3 id=\"createNewModelTitle\">إنشاء باكينج لموديل جديد (محوّل من مصنع آخر أو غير مسجل)</h3>\n      <div class=\"alert alert-info\" style=\"font-size:0.82rem;\">\n        يمكنك إنشاء بطاقة باكينج مستقلة لأي موديل جديد أو محوّل من مصنع آخر دون اشتراط وجوده في «نواقص الموديلات» أو «موديلات مكتملة»، ودون التأثير على الكفاءة المستقلة أو الكفاءة التابعة أو سحب السيستم.\n      </div>\n      <form id=\"createNewModelPackingForm\" class=\"form-grid\">\n        <label>رقم الموديل المختصر *\n          <input type=\"text\" name=\"shortCode\" required placeholder=\"مثال: 8801\" />\n        </label>\n        <label>اسم الموديل *\n          <input type=\"text\" name=\"modelName\" required placeholder=\"مثال: سويت شيرت محوّل من مصنع آخر\" />\n        </label>\n        <label>نوع الباكينج *\n          <select name=\"templateType\" required>\n            <option value=\"tranj\">باكينج ترنج (×2)</option>\n            <option value=\"tshirt\" selected>باكينج تيشيرت (×1)</option>\n            <option value=\"pants\">باكينج بنطلون (×1)</option>\n          </select>\n        </label>\n        <label>المصنع / جهة التحويل\n          <input type=\"text\" name=\"factory\" value=\"محوّل من مصنع آخر\" />\n        </label>\n        <label>البراند\n          <input type=\"text\" name=\"brand\" value=\"ITALIANO\" />\n        </label>\n        <label>رقم التشغيلة\n          <input type=\"text\" name=\"runNumber\" placeholder=\"مثال: EXT-101\" />\n        </label>\n        <label>المقاس العام\n          <input type=\"text\" name=\"sizeRange\" value=\"M>3XL\" />\n        </label>\n        <label>الرشيو\n          <input type=\"number\" name=\"ratio\" min=\"1\" step=\"1\" value=\"5\" />\n        </label>\n        <label>الخامة\n          <input type=\"text\" name=\"fabric\" placeholder=\"أدخل الخامة\" />\n        </label>\n        <label>الموسم\n          <input type=\"text\" name=\"season\" value=\"شتوي\" />\n        </label>\n        <label class=\"full-row\">ملاحظات / تفاصيل إضافية\n          <input type=\"text\" name=\"notes\" placeholder=\"ملاحظات التحويل أو التشغيل\" />\n        </label>\n        <div id=\"createNewModelError\" class=\"alert alert-danger full-row\" hidden></div>\n        <div class=\"modal-actions full-row\">\n          <button type=\"button\" id=\"cancelNewModelPackingBtn\" class=\"btn btn-secondary\">إلغاء</button>\n          <button type=\"submit\" id=\"saveNewModelPackingBtn\" class=\"btn btn-primary\">حفظ وإنشاء بطاقة الباكينج</button>\n        </div>\n      </form>\n    </div>\n  </div>\n\n  <!-- HIDDEN FILE INPUT FOR PACKING & MODEL IMAGES -->\n  <input type=\"file\" id=\"packingImageFileInput\" accept=\"image/jpeg,image/png,image/webp\" hidden />\n\n  <!-- MODAL FOR MANAGING SHORTAGE & COMPLETED MODEL CARD IMAGES -->\n  <div id=\"modelRegistryModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-wide\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"modelRegistryModalTitle\">\n      <div class=\"lightbox-head\">\n        <h3 id=\"modelRegistryModalTitle\" style=\"margin:0;\">إدارة صور بطاقات الموديلات (نواقص الموديلات / موديلات مكتملة)</h3>\n        <button type=\"button\" id=\"closeModelRegistryModalBtn\" class=\"btn btn-secondary btn-sm\">إغلاق</button>\n      </div>\n      <div class=\"alert alert-info\" style=\"font-size:0.82rem;margin-top:10px;\">\n        أي تحديث لصورة «إذن القص» أو «صورة الموديل» في بطاقة الموديل ينعكس تلقائيًا على جميع الباكينجات المرتبطة التي ترث الصورة، بينما تحتفظ الباكينجات التي لديها صور مخصصة بصورها دون استبدال تلقائي.\n      </div>\n      <div id=\"modelRegistryModalBody\"></div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR LIVE CAMERA CAPTURE -->\n  <div id=\"cameraCaptureModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-wide\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"cameraCaptureTitle\">\n      <h3 id=\"cameraCaptureTitle\">التصوير بالكاميرا</h3>\n      <div id=\"cameraTargetMeta\" class=\"alert alert-info\" style=\"font-size:0.82rem;\"></div>\n      <div id=\"cameraErrorBox\" class=\"alert alert-danger\" hidden></div>\n      <div class=\"camera-stage\" id=\"cameraStageBox\">\n        <video id=\"cameraVideoEl\" autoplay playsinline muted></video>\n      </div>\n      <div id=\"cameraFallbackBox\" class=\"alert alert-warn\" hidden style=\"font-size:0.82rem;\">\n        <span>تعذر تشغيل البث المباشر للكاميرا على هذا المتصفح. يمكنك التصوير عبر كاميرا الجهاز/الملفات:</span>\n        <div class=\"inline-actions\">\n          <label class=\"btn btn-primary btn-sm upload-inline-label\">\n            فتح كاميرا الجهاز / اختيار لقطة\n            <input type=\"file\" id=\"cameraCaptureFileFallback\" accept=\"image/jpeg,image/png,image/webp\" capture=\"environment\" hidden />\n          </label>\n        </div>\n      </div>\n      <div class=\"modal-actions\">\n        <button type=\"button\" id=\"cancelCameraModalBtn\" class=\"btn btn-secondary\">إغلاق</button>\n        <button type=\"button\" id=\"captureCameraFrameBtn\" class=\"btn btn-primary\">التقاط الصورة ومعاينتها</button>\n      </div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR IMAGE PREVIEW & VALIDATION BEFORE APPROVAL -->\n  <div id=\"imagePreviewApproveModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-wide\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"imagePreviewTitle\">\n      <h3 id=\"imagePreviewTitle\">معاينة الصورة قبل الاعتماد</h3>\n      <div id=\"imagePreviewTargetMeta\" class=\"alert alert-info\" style=\"font-size:0.82rem;\"></div>\n      <div id=\"imagePreviewError\" class=\"alert alert-danger\" hidden></div>\n      <div class=\"image-preview-stage\">\n        <img id=\"imagePreviewImg\" alt=\"معاينة الصورة قبل الحفظ\" />\n      </div>\n      <div id=\"imagePreviewFileMeta\" class=\"image-meta-strip\"></div>\n      <div class=\"modal-actions\">\n        <button type=\"button\" id=\"cancelPreviewImageBtn\" class=\"btn btn-secondary\">إلغاء</button>\n        <button type=\"button\" id=\"chooseAnotherImageBtn\" class=\"btn btn-outline\">اختيار صورة أخرى</button>\n        <button type=\"button\" id=\"approvePreviewImageBtn\" class=\"btn btn-primary\">اعتماد وحفظ الصورة</button>\n      </div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR IMAGE ZOOM / LIGHTBOX -->\n  <div id=\"imageLightboxModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-lightbox\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"lightboxTitle\">\n      <div class=\"lightbox-head\">\n        <h3 id=\"lightboxTitle\" style=\"margin:0;\">تكبير الصورة</h3>\n        <button type=\"button\" id=\"closeLightboxBtn\" class=\"btn btn-secondary btn-sm\">إغلاق</button>\n      </div>\n      <div id=\"lightboxMeta\" class=\"image-meta-strip\"></div>\n      <div class=\"lightbox-stage\">\n        <img id=\"lightboxImageEl\" alt=\"عرض الصورة بالحجم الكامل\" />\n      </div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR DANGER WIPE ALL PROGRAM DATA -->\n  <div id=\"wipeAllModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box modal-box-wide\" role=\"alertdialog\" aria-modal=\"true\" aria-labelledby=\"wipeAllTitle\">\n      <h3 id=\"wipeAllTitle\" style=\"color:var(--danger);\">تحذير خطير: مسح جميع بيانات البرنامج نهائيًا</h3>\n      <div class=\"alert alert-danger\" style=\"font-size:0.86rem;\">\n        <strong>انتبه:</strong> سيؤدي هذا الإجراء إلى مسح <strong>جميع البيانات التشغيلية والاختبارية داخل البرنامج نهائيًا</strong>، وتشمل:\n        <ul style=\"margin:6px 0 6px 18px;padding:0;\">\n          <li>البيانات الأساسية المستوردة من Excel داخل البرنامج (لن يُعاد تحميلها تلقائيًا عند التحديث أو إعادة التشغيل، ولن تعود إلا إذا استوردت ملف Excel يدويًا من جديد).</li>\n          <li>جميع سجلات «سحب السيستم» (المُرحّلة وغير المُرحّلة) وسجلات «إنتاج التشغيل».</li>\n          <li>جميع بطاقات الباكينج (الترنج / التيشرت / البنطلون / الكفاءة)، وبنودها وتعديلاتها اليدوية.</li>\n          <li>قوائم الموديلات («نواقص الموديلات» و«موديلات مكتملة» و«الموديلات المغلقة»).</li>\n          <li>جميع الصور والمرفقات المحفوظة، وسجلات الترحيل والتراجع، وسجلات الفتح والإغلاق، والإنذارات.</li>\n        </ul>\n        <strong>حماية الملف الأصلي:</strong> ملف Excel الأصلي الخارجي على جهازك يظل محميًا وسليمًا ولن يُحذف أو يتعدل محتواه أبدًا.\n      </div>\n      <label class=\"wipe-confirm-field\">\n        <span>لتفعيل الحذف الشامل النهائي، اكتب كلمة <strong>مسح الكل</strong> بالضبط في الخانة التالية:</span>\n        <input id=\"wipeAllConfirmInput\" type=\"text\" autocomplete=\"off\" placeholder=\"اكتب: مسح الكل\" />\n      </label>\n      <div class=\"modal-actions\">\n        <button type=\"button\" id=\"cancelWipeAllBtn\" class=\"btn btn-secondary\">إلغاء وتراجع</button>\n        <button type=\"button\" id=\"confirmWipeAllBtn\" class=\"btn btn-danger\" disabled>تأكيد مسح جميع بيانات البرنامج نهائيًا</button>\n      </div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR PACKING PRINT PREVIEW (READ-ONLY) -->\n  <div id=\"packingPrintPreviewModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box print-preview-modal-box\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"printPreviewTitle\">\n      <div class=\"print-preview-toolbar\">\n        <div>\n          <h3 id=\"printPreviewTitle\" style=\"margin:0;\">معاينة طباعة الباكينج (Packing List)</h3>\n          <small style=\"color:var(--muted);\">اختر صورة واحدة للطباعة — لا تعدّل الطباعة أي بيانات أو صور محفوظة بالباكينج</small>\n        </div>\n        <div class=\"inline-actions\" style=\"margin-top:0;\">\n          <div class=\"print-photo-selector\" id=\"printPhotoSelector\" role=\"radiogroup\" aria-label=\"اختيار صورة الطباعة\">\n            <span class=\"print-photo-sel-lbl\">صورة الطباعة:</span>\n            <label class=\"print-photo-opt\">\n              <input type=\"radio\" name=\"printPhotoChoice\" value=\"modelPhoto\" checked />\n              <span>صورة الموديل</span>\n            </label>\n            <label class=\"print-photo-opt\">\n              <input type=\"radio\" name=\"printPhotoChoice\" value=\"cuttingOrder\" />\n              <span>صورة إذن القص</span>\n            </label>\n          </div>\n          <label class=\"print-orient-label\">\n            <span>اتجاه الصفحة:</span>\n            <select id=\"printOrientationSelect\">\n              <option value=\"portrait\" selected>عمودي (A4 Portrait — الافتراضي)</option>\n              <option value=\"landscape\">أفقي (A4 Landscape)</option>\n            </select>\n          </label>\n          <button type=\"button\" id=\"confirmPrintPackingBtn\" class=\"btn btn-primary\">تنفيذ الطباعة</button>\n          <button type=\"button\" id=\"closePrintPreviewBtn\" class=\"btn btn-secondary\">إغلاق المعاينة</button>\n        </div>\n      </div>\n      <div id=\"packingPrintPreviewBody\" class=\"print-preview-stage\"></div>\n    </div>\n  </div>\n\n  <!-- MODAL FOR CONFIRMATIONS (ALWAYS TOPMOST) -->\n  <div id=\"confirmModal\" class=\"modal-backdrop\" hidden>\n    <div class=\"modal-box\" role=\"alertdialog\" aria-modal=\"true\" aria-labelledby=\"confirmTitle\">\n      <h3 id=\"confirmTitle\">تأكيد الإجراء</h3>\n      <p id=\"confirmMessage\"></p>\n      <div class=\"modal-actions\">\n        <button type=\"button\" id=\"confirmCancelBtn\" class=\"btn btn-secondary\">إلغاء</button>\n        <button type=\"button\" id=\"confirmOkBtn\" class=\"btn btn-danger\">تأكيد</button>\n      </div>\n    </div>\n  </div>\n\n  <!-- DEDICATED PRINT-ONLY ROOT (VISIBLE ONLY IN @media print) -->\n  <div id=\"packingPrintRoot\" class=\"packing-print-root is-portrait\" aria-hidden=\"true\"></div>\n  <style id=\"packingPrintPageStyle\">@page { size: A4 portrait; margin: 8mm; }</style>";

  var STATE = {
    excelMeta: null,
    excelTemplates: [],
    rawExcelPulls: [],
    activeWorkspace: 'summer', // 'summer' | 'winter'
    activeTab: 'pulls',
    theme: 'daylight',
    user: {
      name: 'محمد أشرف',
      role: 'admin' // 'admin' | 'data_entry' | 'viewer'
    },
    workspaces: {
      summer: {
        pulls: [],
        packingCards: [],
        shortageModels: [],
        completedModels: [],
        postingBatches: [],
        postingAuditLog: [],
        opsDeletedRecordIds: [],
        seenClosedAlerts: {},
        retainedPackingOpenLogs: [],
        activeCardId: null
      },
      winter: {
        pulls: [],
        packingCards: [],
        shortageModels: [],
        completedModels: [],
        postingBatches: [],
        postingAuditLog: [],
        opsDeletedRecordIds: [],
        seenClosedAlerts: {},
        retainedPackingOpenLogs: [],
        activeCardId: null
      }
    },
    wipedClean: false,
    lastClosedNoticeCardId: null,
    pendingFullCardId: null,
    showHiddenClosedAlerts: false,
    dailyNotice: null,
    opsNotice: null,
    packingDeleteNotice: null,
    packingSearchOpen: false,
    packingSearchQuery: '',
    opsDeletePanelOpen: false,
    opsDeleteDate: '',
    pendingImageTarget: null,
    pendingImageDraft: null,
    activeCameraStream: null,
    pendingPostTargetIds: null,
    postedArchiveManageOpen: false,
    selections: {
      pendingPulls: [],
      postedPulls: [],
      postingLogs: [],
      opsRows: [],
      packingCards: [],
      packingColors: [],
      packingManualItems: [],
      packingLockLogs: [],
      retainedOpenLogs: [],
      closedCards: [],
      registryEntries: []
    },
    filters: {
      pullsSearch: '',
      pullsPostedSearch: '',
      pullsDoc: '',
      pullsWarehouse: '',
      pullsIssuedTo: '',
      pullsCategory: '',
      pullsDuplicatesOnly: false,
      pullsShowRawCompare: true,
      opsDate: '',
      opsWarehouse: '',
      opsModel: '',
      opsModelSearch: '',
      opsModelType: '',
      opsCategory: '',
      opsColorQuery: '',
      closedModelsSearch: ''
    },
    confirmCallback: null
  };

  function getSelArr(group) {
    if (!STATE.selections) STATE.selections = {};
    if (!Array.isArray(STATE.selections[group])) STATE.selections[group] = [];
    return STATE.selections[group];
  }

  function isSelItem(group, key) {
    return getSelArr(group).indexOf(String(key)) !== -1;
  }

  function setSelItem(group, key, checked) {
    var k = String(key);
    var arr = getSelArr(group);
    var idx = arr.indexOf(k);
    if (checked && idx === -1) arr.push(k);
    else if (!checked && idx !== -1) arr.splice(idx, 1);
  }

  function setSelBulk(group, keys, checked) {
    var arr = getSelArr(group);
    (keys || []).forEach(function (raw) {
      var k = String(raw);
      var idx = arr.indexOf(k);
      if (checked && idx === -1) arr.push(k);
      else if (!checked && idx !== -1) arr.splice(idx, 1);
    });
  }

  function clearSelGroup(group) {
    if (!STATE.selections) STATE.selections = {};
    STATE.selections[group] = [];
  }

  function pruneSelGroup(group, validKeys) {
    var validSet = Object.create(null);
    (validKeys || []).forEach(function (k) { validSet[String(k)] = true; });
    STATE.selections[group] = getSelArr(group).filter(function (k) { return !!validSet[k]; });
  }

  function resetAllSelections() {
    Object.keys(STATE.selections || {}).forEach(function (g) {
      STATE.selections[g] = [];
    });
    STATE.pendingPostTargetIds = null;
    STATE.postedArchiveManageOpen = false;
  }

  function normalizeThemeKey(themeKey) {
    return Object.prototype.hasOwnProperty.call(THEMES, themeKey) ? themeKey : 'daylight';
  }

  function applyTheme(themeKey, persist, animate) {
    var safeKey = normalizeThemeKey(themeKey);
    STATE.theme = safeKey;
    var root = opsRootEl || document.getElementById('operations-root') || document.documentElement;
    if (animate) {
      root.classList.add('theme-transitioning');
      clearTimeout(applyTheme._t);
      applyTheme._t = setTimeout(function () {
        root.classList.remove('theme-transitioning');
      }, 320);
    }
    root.setAttribute('data-ops-theme', safeKey);
    if (persist) {
      try { localStorage.setItem(THEME_STORAGE_KEY, safeKey); } catch (_) {}
    }
    syncThemePickerUi();
  }

  function loadSavedTheme() {
    var t = 'daylight';
    try {
      t = localStorage.getItem(THEME_STORAGE_KEY) || 'daylight';
    } catch (_) {
      t = 'daylight';
    }
    applyTheme(t, false, false);
  }

  function syncThemePickerUi() {
    var lbl = document.getElementById('currentThemeLabel');
    if (lbl) lbl.textContent = THEMES[STATE.theme] || THEMES.daylight;
    var opts = document.querySelectorAll('[data-select-theme]');
    for (var i = 0; i < opts.length; i++) {
      var opt = opts[i];
      var active = opt.getAttribute('data-select-theme') === STATE.theme;
      opt.classList.toggle('is-active', active);
      opt.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtInt(n) {
    var num = Number(n);
    if (!Number.isFinite(num)) return '0';
    return num.toLocaleString('en-US', { maximumFractionDigits: 0 });
  }

  function fmtPct(v) {
    if (v == null || v === '') return '—';
    var num = Number(v);
    if (!Number.isFinite(num)) return '—';
    return (num * 100).toFixed(2) + '%';
  }

  function diffClass(v) {
    var num = Number(v);
    if (v == null || !Number.isFinite(num) || num === 0) return '';
    return num < 0 ? 'neg' : 'pos';
  }

  function fmtSignedDiff(v) {
    if (v == null || v === '') return '—';
    var n = Number(v);
    if (!Number.isFinite(n)) return '—';
    if (n === 0) return '<span class="diff-num">0</span>';
    var sign = n > 0 ? '+' : '-';
    return '<span class="diff-num">' + sign + fmtInt(Math.abs(n)) + '</span>';
  }

  function fmtDateTimeLocal(iso) {
    if (!iso) return '—';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return esc(iso);
      return d.toLocaleString('en-GB', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit'
      });
    } catch (_) {
      return esc(iso);
    }
  }

  function roleLabelAr(role) {
    if (role === 'admin') return 'مدير';
    if (role === 'data_entry') return 'داتا إنتري';
    return 'متابع';
  }

  function cloneJson(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function buildInitialPackingCardsFromExcel(enrichedExcelPulls) {
    // اقتراح بطاقة مبدئية مفتوحة لأحد أشهر الموديلات الفعلية (700 و 934 و 648 و 5033) كأمثلة جاهزة دون افتراض العدد المطلوب
    var models = E.discoverModelsFromPulls(enrichedExcelPulls);
    var preferred = ['934', '700', '1031', '648', '5033'];
    var cards = [];
    for (var i = 0; i < models.length; i++) {
      var m = models[i];
      if (preferred.indexOf(m.shortCode) === -1) continue;
      cards.push({
        cardId: 'xl-pack-' + m.shortCode,
        shortCode: m.shortCode,
        templateType: m.templateType,
        runNumber: '',
        factory: 'اسبانية',
        brand: 'ITALIANO',
        modelName: m.primaryModelName || m.shortCode,
        sizeRange: m.defaultRatio === 5 ? 'M>3XL' : '18>12',
        ratio: m.defaultRatio,
        fabric: '',
        season: 'شتوي',
        status: 'open',
        colorTargets: {},
        committedBuckets: {},
        committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
        committedAuditNotes: [],
        consumedRecordIds: [],
        closedPendingIds: [],
        ignoredClosedRecordIds: [],
        lockLog: []
      });
    }
    return cards;
  }

  function saveState() {
    try {
      var payload = {
        activeWorkspace: STATE.activeWorkspace,
        activeTab: STATE.activeTab,
        wipedClean: !!STATE.wipedClean,
        user: STATE.user,
        workspaces: STATE.workspaces
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch (_) {
      return false;
    }
  }

  function buildRegistryForWorkspace(ws) {
    return {
      shortageModels: (ws && ws.shortageModels) || [],
      completedModels: (ws && ws.completedModels) || [],
      packingCards: (ws && ws.packingCards) || []
    };
  }

  function tagBaselineRecordsPosted(list) {
    return (list || []).map(function (r) {
      if (r.postingStatus) return r;
      return Object.assign({}, r, { postingStatus: 'posted', postingBatchId: 'baseline' });
    });
  }

  function ensureWorkspaceDefaults(ws, key, skipSeed) {
    if (!ws) return;
    if (!Array.isArray(ws.pulls)) ws.pulls = [];
    if (!Array.isArray(ws.packingCards)) ws.packingCards = [];
    if (!Array.isArray(ws.postingBatches)) ws.postingBatches = [];
    if (!Array.isArray(ws.postingAuditLog)) ws.postingAuditLog = [];
    if (!Array.isArray(ws.opsDeletedRecordIds)) ws.opsDeletedRecordIds = [];
    if (!Array.isArray(ws.pullsHiddenIds)) ws.pullsHiddenIds = [];
    if (!ws.dupSnoozed || typeof ws.dupSnoozed !== 'object') ws.dupSnoozed = {};
    if (!ws.seenClosedAlerts || typeof ws.seenClosedAlerts !== 'object') ws.seenClosedAlerts = {};
    if (!Array.isArray(ws.retainedPackingOpenLogs)) ws.retainedPackingOpenLogs = [];
    if (!Array.isArray(ws.shortageModels)) {
      if (skipSeed) {
        ws.shortageModels = [];
      } else if (key === 'demo') {
        ws.shortageModels = cloneJson(DEMO.shortageModels || []);
      } else {
        var models = E.discoverModelsFromPulls(E.enrichPullRecords(E.getPostedPulls(ws.pulls || [])));
        ws.shortageModels = models.map(function (m) {
          return { shortCode: m.shortCode, modelName: m.primaryModelName, note: 'نواقص/مفتوح من بيانات Excel' };
        });
      }
    }
    if (!Array.isArray(ws.completedModels)) {
      ws.completedModels = (!skipSeed && key === 'demo') ? cloneJson(DEMO.completedModels || []) : [];
    }
  }

  function loadSavedOrInit(excelJson) {
    var saved = null;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (_) {
      saved = null;
    }

    if (saved && saved.wipedClean === true) {
      STATE.wipedClean = true;
      STATE.excelMeta = (excelJson && excelJson.meta) ? excelJson.meta : null;
      STATE.excelTemplates = [];
      STATE.rawExcelPulls = [];
      STATE.activeWorkspace = saved.activeWorkspace === 'excel' ? 'excel' : 'demo';
      STATE.activeTab = VALID_TABS.indexOf(saved.activeTab) !== -1 ? saved.activeTab : 'pulls';
      if (saved.user && saved.user.name) STATE.user = saved.user;
      STATE.workspaces = (saved.workspaces && saved.workspaces.demo && saved.workspaces.excel)
        ? saved.workspaces
        : { demo: E.createEmptyWorkspaceState(), excel: E.createEmptyWorkspaceState() };
      ensureWorkspaceDefaults(STATE.workspaces.demo, 'demo', true);
      ensureWorkspaceDefaults(STATE.workspaces.excel, 'excel', true);
      loadSavedTheme();
      return;
    }

    STATE.wipedClean = false;
    STATE.excelMeta = excelJson.meta;
    STATE.excelTemplates = excelJson.originalPackingTemplates || [];
    STATE.rawExcelPulls = excelJson.pullRecords || [];

    if (saved && saved.workspaces && saved.workspaces.demo && saved.workspaces.excel) {
      STATE.activeWorkspace = saved.activeWorkspace === 'excel' ? 'excel' : 'demo';
      STATE.activeTab = VALID_TABS.indexOf(saved.activeTab) !== -1 ? saved.activeTab : 'pulls';
      if (saved.user && saved.user.name) STATE.user = saved.user;
      STATE.workspaces = saved.workspaces;
      ensureWorkspaceDefaults(STATE.workspaces.demo, 'demo', false);
      ensureWorkspaceDefaults(STATE.workspaces.excel, 'excel', false);
    } else {
      resetDemoWorkspace(false);
      resetExcelWorkspace(false);
    }
    loadSavedTheme();
  }

  function resetDemoWorkspace(doRender) {
    STATE.wipedClean = false;
    STATE.workspaces.demo = {
      pulls: tagBaselineRecordsPosted(cloneJson(DEMO.pullRecords)),
      packingCards: cloneJson(DEMO.defaultPackingCards),
      shortageModels: cloneJson(DEMO.shortageModels || []),
      completedModels: cloneJson(DEMO.completedModels || []),
      postingBatches: [],
      postingAuditLog: [],
      opsDeletedRecordIds: [],
      seenClosedAlerts: {},
      retainedPackingOpenLogs: [],
      activeCardId: DEMO.defaultPackingCards[0].cardId
    };
    STATE.lastClosedNoticeCardId = null;
    STATE.showHiddenClosedAlerts = false;
    STATE.dailyNotice = null;
    STATE.opsNotice = null;
    STATE.packingDeleteNotice = null;
    STATE.packingSearchQuery = '';
    STATE.filters.closedModelsSearch = '';
    resetAllSelections();
    saveState();
    if (doRender) renderAll();
  }

  function resetExcelWorkspace(doRender) {
    STATE.wipedClean = false;
    var pullsCopy = tagBaselineRecordsPosted(cloneJson(STATE.rawExcelPulls));
    var enriched = E.enrichPullRecords(pullsCopy);
    var cards = buildInitialPackingCardsFromExcel(enriched);
    var discovered = E.discoverModelsFromPulls(enriched);
    STATE.workspaces.excel = {
      pulls: pullsCopy,
      packingCards: cards,
      shortageModels: discovered.map(function (m) {
        return { shortCode: m.shortCode, modelName: m.primaryModelName, note: 'موديل أساسي في سحب Excel' };
      }),
      completedModels: [],
      postingBatches: [],
      postingAuditLog: [],
      opsDeletedRecordIds: [],
      seenClosedAlerts: {},
      retainedPackingOpenLogs: [],
      activeCardId: cards[0] ? cards[0].cardId : null
    };
    STATE.lastClosedNoticeCardId = null;
    STATE.showHiddenClosedAlerts = false;
    STATE.dailyNotice = null;
    STATE.opsNotice = null;
    STATE.packingDeleteNotice = null;
    STATE.packingSearchQuery = '';
    STATE.filters.closedModelsSearch = '';
    resetAllSelections();
    saveState();
    if (doRender) renderAll();
  }

  function getActiveSeasonKey() {
    var s = (ctx && typeof ctx.seasonKey === 'function') ? ctx.seasonKey() : STATE.activeWorkspace;
    return (s === 'winter' || s === 'summer') ? s : 'summer';
  }
  function createEmptySeasonWs() {
    return {
      pulls: [],
      packingCards: [],
      shortageModels: [],
      completedModels: [],
      postingBatches: [],
      postingAuditLog: [],
      opsDeletedRecordIds: [],
      seenClosedAlerts: {},
      retainedPackingOpenLogs: [],
      activeCardId: null
    };
  }
  function getCurrentWs() {
    var sk = getActiveSeasonKey();
    STATE.activeWorkspace = sk;
    if (!STATE.workspaces[sk]) STATE.workspaces[sk] = createEmptySeasonWs();
    return STATE.workspaces[sk];
  }

  // القراءة الخام (كل السجلات كما هي) تُستخدم في شيت السحب وشيت إنتاج التشغيل
  function getRawEnrichedPulls() {
    return E.enrichPullRecords(E.getPostedPulls(getCurrentWs().pulls));
  }

  // قراءة الباكينج: كل سجل سحب يُحسب مرة واحدة فقط. السجلات المتطابقة تمامًا (مستند + تاريخ + موديل + لون + مقاس + كمية ...) تُحتسب مرة،
  // ولا يُحذف أي سجل من قاعدة البيانات، وتُعرض التكرارات للمستخدم في تنبيه أعلى الباكينج.
  function getEnrichedPulls() { STATE.packingDuplicateGroups = []; return getRawEnrichedPulls(); }
  function getPackingOpsPulls() { STATE.packingDuplicatesGroups = []; return getEnrichedOpsPulls(); }
  function dedupeEnrichedForPacking(raw) {
    var seen = Object.create(null);
    var dups = Object.create(null);
    var out = [];
    raw.forEach(function (r) {
      var k = r.exactDuplicateKey;
      if (!seen[k]) { seen[k] = r; out.push(r); return; }
      if (!dups[k]) dups[k] = { sample: seen[k], copies: 1, ids: [seen[k].id] };
      dups[k].copies += 1;
      dups[k].ids.push(r.id);
    });
    STATE.packingDuplicateGroups = Object.keys(dups).map(function (k) { return dups[k]; });
    return out;
  }

  function packingDuplicatesBannerHtml() {
    var g = STATE.packingDuplicateGroups || [];
    if (g.length === 0) return '';
    var extra = g.reduce(function (a, d) { return a + (d.copies - 1); }, 0);
    return '<div class="alert alert-warning" id="packingDuplicatesBanner" style="margin-bottom:12px;">' +
      '<strong>تنبيه: تم اكتشاف سجلات سحب مكررة (' + fmtInt(g.length) + ' مجموعة، ' + fmtInt(extra) + ' سجل زائد).</strong> ' +
      'الباكينج يحسب كل سجل مرة واحدة فقط، ولم يُحذف أي سجل من قاعدة البيانات.' +
      '<div class="table-scroll" style="max-height:200px;margin-top:8px;"><table class="data-table"><thead><tr><th>الموديل</th><th>المستند</th><th>التاريخ</th><th>اللون</th><th>المقاس</th><th>الكمية</th><th>عدد النسخ</th><th>محسوب في الباكينج</th></tr></thead><tbody>' +
      g.map(function (d) {
        var r = d.sample;
        return '<tr><td>' + esc(r.shortCode || '') + '</td><td>' + esc(r.docNo || '') + '</td><td>' + esc(r.docDate || '') + '</td><td>' + esc(r.colorRaw || '') + '</td><td>' + esc(String(r.sizeRaw == null ? '' : r.sizeRaw)) + '</td><td>' + fmtInt(r.qty) + '</td><td>' + fmtInt(d.copies) + '</td><td>مرة واحدة</td></tr>';
      }).join('') +
      '</tbody></table></div></div>';
  }

  // سجلات «سحب السيستم» المُرحّلة كما تظهر في شيت السحب فقط (المحذوف من هذا الشيت يبقى في إنتاج التشغيل والباكينج)
  function getPullsSheetPostedRows() {
    var ws = getCurrentWs();
    var hidden = (ws.pullsHiddenIds || []).slice();
    // حذف الإنتاج يزيل الحركة من «سحب السيستم» أيضًا: نفس علامة الحذف تُحترم هنا.
    (ws.opsDeletedRecordIds || []).forEach(function (id) { hidden.push(id); });
    var all = getRawEnrichedPulls();
    if (hidden.length === 0) return all;
    var set = Object.create(null);
    hidden.forEach(function (id) { set[id] = true; });
    return all.filter(function (r) { return !(r && set[r.id]); });
  }

  function getEnrichedOpsPulls() {
    return E.getOperationsActiveRecords(getRawEnrichedPulls(), getCurrentWs().opsDeletedRecordIds);
  }

  function getPendingEnrichedPulls() {
    return E.enrichPullRecords(E.getPendingDailyPulls(getCurrentWs().pulls));
  }

  function openConfirmModal(title, message, onConfirm, okLabel, cancelLabel, thirdLabel, onThird, onCancel) {
    STATE.confirmCancelCallback = onCancel || null;
    var okB = document.getElementById('confirmOkBtn'), cnB = document.getElementById('confirmCancelBtn');
    var thB = document.getElementById('confirmThirdBtn');
    if (!thB && cnB && cnB.parentNode) {
      thB = document.createElement('button');
      thB.type = 'button'; thB.id = 'confirmThirdBtn'; thB.className = 'btn btn-outline';
      cnB.parentNode.insertBefore(thB, cnB);
    }
    if (thB) { thB.hidden = !thirdLabel; thB.textContent = thirdLabel || ''; }
    STATE.confirmThirdCallback = thirdLabel ? onThird : null;
    if (okB) okB.textContent = okLabel || 'تأكيد';
    if (cnB) cnB.textContent = cancelLabel || 'إلغاء';
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    STATE.confirmCallback = onConfirm;
    document.getElementById('confirmModal').hidden = false;
  }

  function closeConfirmModal() {
    STATE.confirmCallback = null;
    STATE.confirmThirdCallback = null;
    STATE.confirmCancelCallback = null;
    document.getElementById('confirmModal').hidden = true;
  }

  // ================= LOCAL STABLE IMAGE STORAGE (DISK /api/local-media + IndexedDB) =================

  var MEDIA_IDB_NAME = 'spanish_ops_media_v1';
  var MEDIA_IDB_STORE = 'images';
  var MEDIA_MEM_CACHE = Object.create(null);

  function openMediaIdb() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      var req = indexedDB.open(MEDIA_IDB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_IDB_STORE)) {
          db.createObjectStore(MEDIA_IDB_STORE, { keyPath: 'mediaId' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB open failed')); };
    });
  }

  function idbPutMedia(mediaId, dataUrl, meta) {
    MEDIA_MEM_CACHE[mediaId] = dataUrl;
    return openMediaIdb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(MEDIA_IDB_STORE, 'readwrite');
        var st = tx.objectStore(MEDIA_IDB_STORE);
        st.put({
          mediaId: mediaId,
          dataUrl: dataUrl,
          mimeType: (meta && meta.mimeType) || 'image/png',
          fileName: (meta && meta.fileName) || 'image',
          savedAt: new Date().toISOString()
        });
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    }).catch(function () {
      return false;
    });
  }

  function idbGetMedia(mediaId) {
    if (!mediaId) return Promise.resolve(null);
    if (MEDIA_MEM_CACHE[mediaId]) return Promise.resolve(MEDIA_MEM_CACHE[mediaId]);
    return openMediaIdb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(MEDIA_IDB_STORE, 'readonly');
        var req = tx.objectStore(MEDIA_IDB_STORE).get(mediaId);
        req.onsuccess = function () {
          db.close();
          var val = req.result && req.result.dataUrl ? req.result.dataUrl : null;
          if (val) MEDIA_MEM_CACHE[mediaId] = val;
          resolve(val);
        };
        req.onerror = function () { db.close(); resolve(null); };
      });
    }).catch(function () {
      return null;
    });
  }

  function clearAllMediaIdb() {
    MEDIA_MEM_CACHE = Object.create(null);
    return openMediaIdb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(MEDIA_IDB_STORE, 'readwrite');
        tx.objectStore(MEDIA_IDB_STORE).clear();
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); resolve(false); };
      });
    }).catch(function () {
      return false;
    });
  }

  function executeWipeAllProgramData() {
    var wiped = E.clearAllProgramDataState(STATE.user);
    STATE.wipedClean = true;
    STATE.rawExcelPulls = [];
    STATE.excelTemplates = [];
    STATE.workspaces = wiped.workspaces;
    STATE.lastClosedNoticeCardId = null;
    STATE.showHiddenClosedAlerts = false;
    STATE.dailyNotice = null;
    STATE.opsNotice = null;
    STATE.packingDeleteNotice = null;
    STATE.packingSearchOpen = false;
    STATE.packingSearchQuery = '';
    STATE.opsDeletePanelOpen = false;
    STATE.opsDeleteDate = '';
    STATE.pendingImageTarget = null;
    STATE.pendingImageDraft = null;
    STATE.filters.pullsSearch = '';
    STATE.filters.pullsPostedSearch = '';
    STATE.filters.opsDate = '';
    STATE.filters.opsWarehouse = '';
    STATE.filters.opsModel = '';
    STATE.filters.opsModelSearch = '';
    STATE.filters.opsModelType = '';
    STATE.filters.closedModelsSearch = '';
    resetAllSelections();
    saveState();

    var mediaReq = fetch('./api/wipe-all-data', { method: 'POST' }).catch(function () { return null; });
    return Promise.all([clearAllMediaIdb(), mediaReq]).then(function () {
      saveState();
      renderAll();
      return true;
    });
  }

  function persistImageToLocalStore(draft) {
    var mediaId = 'm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
    return idbPutMedia(mediaId, draft.dataUrl, draft).then(function () {
      return fetch('./api/local-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaId: mediaId,
          fileName: draft.fileName,
          mimeType: draft.mimeType,
          dataUrl: draft.dataUrl
        })
      }).then(function (resp) {
        return resp.json().catch(function () { return { ok: false }; });
      }).catch(function () {
        return { ok: false };
      });
    }).then(function (srvRes) {
      var stableUrl = (srvRes && srvRes.ok && srvRes.url) ? srvRes.url : ('idb://' + mediaId);
      return {
        mediaId: mediaId,
        url: stableUrl,
        fileName: draft.fileName,
        mimeType: draft.mimeType,
        sizeBytes: (srvRes && srvRes.sizeBytes) || draft.sizeBytes,
        width: draft.width || 0,
        height: draft.height || 0,
        sourceOrigin: draft.sourceOrigin || 'device'
      };
    });
  }

  function hydrateImgFromIdbIfNeeded(imgEl) {
    if (!imgEl) return;
    var mid = imgEl.getAttribute('data-media-id');
    if (!mid) return;
    idbGetMedia(mid).then(function (dataUrl) {
      if (dataUrl && imgEl.getAttribute('data-media-id') === mid) {
        imgEl.src = dataUrl;
        imgEl.removeAttribute('data-needs-idb');
      }
    });
  }

  function hydrateMissingMediaImages(rootEl) {
    var scope = rootEl || document;
    var imgs = scope.querySelectorAll('img[data-media-id]');
    for (var i = 0; i < imgs.length; i++) {
      (function (img) {
        var mid = img.getAttribute('data-media-id');
        var rawSrc = img.getAttribute('src') || '';
        if (rawSrc.indexOf('idb://') === 0) {
          hydrateImgFromIdbIfNeeded(img);
          return;
        }
        img.onerror = function () {
          img.onerror = null;
          hydrateImgFromIdbIfNeeded(img);
        };
        if (img.complete && img.naturalWidth === 0 && mid) {
          hydrateImgFromIdbIfNeeded(img);
        }
      })(imgs[i]);
    }
  }

  function formatImageTargetDescription(target) {
    if (!target) return '';
    var slotLbl = E.getPackingImageSlotLabel(target.slot);
    var ws = getCurrentWs();
    if (target.targetType === 'model') {
      var hit = E.findModelRegistryEntry(buildRegistryForWorkspace(ws), target.shortCode);
      var mName = hit.found && hit.entry ? hit.entry.modelName : target.shortCode;
      var listLbl = hit.found ? hit.listLabel : 'بطاقة الموديل';
      return 'بطاقة الموديل رقم «' + target.shortCode + '» (' + mName + ' — ' + listLbl + ') ← ' + slotLbl;
    }
    var card = ws.packingCards.find(function (c) { return c.cardId === target.cardId; });
    if (!card) return slotLbl;
    return 'الباكينج: ' + card.shortCode + ' — ' + E.getTemplateLabel(card.templateType) + ' (' + (card.modelName || '') + ') ← ' + slotLbl;
  }

  function formatFileSizeAr(bytes) {
    var b = Number(bytes) || 0;
    if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' ميجابايت';
    return Math.max(1, Math.round(b / 1024)) + ' كيلوبايت';
  }

  function showPreviewErrorModal(target, errMsg) {
    STATE.pendingImageDraft = null;
    var modal = document.getElementById('imagePreviewApproveModal');
    var tgtMeta = document.getElementById('imagePreviewTargetMeta');
    var errEl = document.getElementById('imagePreviewError');
    var imgEl = document.getElementById('imagePreviewImg');
    var fileMeta = document.getElementById('imagePreviewFileMeta');
    var approveBtn = document.getElementById('approvePreviewImageBtn');
    if (tgtMeta) tgtMeta.textContent = formatImageTargetDescription(target);
    if (errEl) {
      errEl.textContent = errMsg;
      errEl.hidden = false;
    }
    if (imgEl) {
      imgEl.removeAttribute('src');
      imgEl.hidden = true;
    }
    if (fileMeta) fileMeta.innerHTML = '';
    if (approveBtn) approveBtn.disabled = true;
    if (modal) modal.hidden = false;
  }

  function openPreviewModalWithDataUrl(target, spec) {
    var v = E.validatePackingImageFileSpec(Object.assign({}, spec, { mediaId: 'preview' }));
    if (!v.ok) {
      showPreviewErrorModal(target, v.error);
      return;
    }
    var probe = new Image();
    probe.onload = function () {
      var w = probe.naturalWidth || 0;
      var h = probe.naturalHeight || 0;
      if (w <= 0 || h <= 0) {
        showPreviewErrorModal(target, 'الملف المختار لا يحتوي على صورة صالحة العرض.');
        return;
      }
      STATE.pendingImageDraft = {
        target: target,
        fileName: spec.fileName || 'image',
        mimeType: v.mimeType,
        sizeBytes: Number(spec.sizeBytes) || Math.round((spec.dataUrl.length * 3) / 4),
        width: w,
        height: h,
        dataUrl: spec.dataUrl,
        sourceOrigin: spec.sourceOrigin || 'device'
      };
      var modal = document.getElementById('imagePreviewApproveModal');
      var tgtMeta = document.getElementById('imagePreviewTargetMeta');
      var errEl = document.getElementById('imagePreviewError');
      var imgEl = document.getElementById('imagePreviewImg');
      var fileMeta = document.getElementById('imagePreviewFileMeta');
      var approveBtn = document.getElementById('approvePreviewImageBtn');
      if (tgtMeta) tgtMeta.textContent = formatImageTargetDescription(target);
      if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
      if (imgEl) {
        imgEl.hidden = false;
        imgEl.src = spec.dataUrl;
      }
      if (fileMeta) {
        fileMeta.innerHTML =
          '<span>اسم الملف: <strong>' + esc(STATE.pendingImageDraft.fileName) + '</strong></span>' +
          '<span>النوع: <strong>' + esc(STATE.pendingImageDraft.mimeType) + '</strong></span>' +
          '<span>الحجم: <strong>' + esc(formatFileSizeAr(STATE.pendingImageDraft.sizeBytes)) + '</strong></span>' +
          '<span>الأبعاد: <strong>' + fmtInt(w) + ' × ' + fmtInt(h) + ' px</strong></span>';
      }
      if (approveBtn) approveBtn.disabled = false;
      if (modal) modal.hidden = false;
    };
    probe.onerror = function () {
      showPreviewErrorModal(target, 'تعذر قراءة الصورة المختارة أو الملف تالف.');
    };
    probe.src = spec.dataUrl;
  }

  function handleChosenImageFile(file, sourceOrigin) {
    var target = STATE.pendingImageTarget;
    if (!target || !file) return;
    var initialCheck = E.validatePackingImageFileSpec({
      mimeType: file.type,
      sizeBytes: file.size,
      mediaId: 'file-check'
    });
    if (!initialCheck.ok) {
      showPreviewErrorModal(target, initialCheck.error);
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      openPreviewModalWithDataUrl(target, {
        fileName: file.name || 'image',
        mimeType: initialCheck.mimeType,
        sizeBytes: file.size,
        dataUrl: String(reader.result || ''),
        sourceOrigin: sourceOrigin || 'device'
      });
    };
    reader.onerror = function () {
      showPreviewErrorModal(target, 'فشلت قراءة الملف من الجهاز.');
    };
    reader.readAsDataURL(file);
  }

  function stopActiveCameraStream() {
    if (STATE.activeCameraStream && typeof STATE.activeCameraStream.getTracks === 'function') {
      STATE.activeCameraStream.getTracks().forEach(function (tr) {
        try { tr.stop(); } catch (_) {}
      });
    }
    STATE.activeCameraStream = null;
    var vid = document.getElementById('cameraVideoEl');
    if (vid) {
      try { vid.srcObject = null; } catch (_) {}
    }
  }

  function openCameraCaptureModalForTarget(target) {
    STATE.pendingImageTarget = target;
    stopActiveCameraStream();
    var modal = document.getElementById('cameraCaptureModal');
    var tgtEl = document.getElementById('cameraTargetMeta');
    var errEl = document.getElementById('cameraErrorBox');
    var stageBox = document.getElementById('cameraStageBox');
    var fallbackBox = document.getElementById('cameraFallbackBox');
    var capBtn = document.getElementById('captureCameraFrameBtn');
    var vid = document.getElementById('cameraVideoEl');
    if (tgtEl) tgtEl.textContent = formatImageTargetDescription(target);
    if (errEl) { errEl.textContent = ''; errEl.hidden = true; }
    if (fallbackBox) fallbackBox.hidden = true;
    if (stageBox) stageBox.hidden = false;
    if (capBtn) capBtn.disabled = true;
    if (modal) modal.hidden = false;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      if (errEl) {
        errEl.textContent = 'المتصفح الحالي لا يدعم تشغيل الكاميرا المباشرة. استخدم الزر أدناه لاختيار/تصوير صورة من الجهاز.';
        errEl.hidden = false;
      }
      if (stageBox) stageBox.hidden = true;
      if (fallbackBox) fallbackBox.hidden = false;
      return;
    }

    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(function (stream) {
        if (!modal || modal.hidden) {
          stream.getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} });
          return;
        }
        STATE.activeCameraStream = stream;
        if (vid) {
          vid.srcObject = stream;
          vid.play().catch(function () {});
        }
        if (capBtn) capBtn.disabled = false;
      })
      .catch(function (err) {
        if (errEl) {
          errEl.textContent = 'تعذر الوصول إلى الكاميرا (' + ((err && err.message) || 'تم رفض الإذن أو لا توجد كاميرا متصلة') + '). يمكنك التصوير عبر كاميرا الجهاز/اختيار ملف أدناه.';
          errEl.hidden = false;
        }
        if (stageBox) stageBox.hidden = true;
        if (fallbackBox) fallbackBox.hidden = false;
      });
  }

  function captureCameraFrameToPreview() {
    var vid = document.getElementById('cameraVideoEl');
    var target = STATE.pendingImageTarget;
    if (!vid || !target) return;
    var w = vid.videoWidth || 640;
    var h = vid.videoHeight || 480;
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(vid, 0, 0, w, h);
    }
    var dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    var approxBytes = Math.round(((dataUrl.length - 'data:image/jpeg;base64,'.length) * 3) / 4);
    stopActiveCameraStream();
    var camModal = document.getElementById('cameraCaptureModal');
    if (camModal) camModal.hidden = true;
    openPreviewModalWithDataUrl(target, {
      fileName: 'camera-capture-' + Date.now() + '.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: Math.max(100, approxBytes),
      dataUrl: dataUrl,
      sourceOrigin: 'camera'
    });
  }

  function openImageLightbox(title, metaText, img) {
    if (!img) return;
    var modal = document.getElementById('imageLightboxModal');
    var titleEl = document.getElementById('lightboxTitle');
    var metaEl = document.getElementById('lightboxMeta');
    var imgEl = document.getElementById('lightboxImageEl');
    if (titleEl) titleEl.textContent = title || 'تكبير الصورة';
    if (metaEl) metaEl.textContent = metaText || '';
    if (imgEl) {
      imgEl.setAttribute('data-media-id', img.mediaId || '');
      imgEl.src = img.url || '';
    }
    if (modal) {
      modal.hidden = false;
      hydrateMissingMediaImages(modal);
    }
  }

  // ================= RENDERING =================

  // مفاتيح الإنذارات التي سُجّل عرضها في هذه الجلسة (منع تكرار الكتابة لنفس الإنذار).
  var autoSeenStamped = Object.create(null);
  // إنذارات ظهرت في هذه الجلسة: تبقى معروضة حتى نهاية الجلسة، وتختفي من التحميل التالي (الختم في قاعدة البيانات).
  var alarmShownThisSession = Object.create(null);

  // ختم إخفاء الإنذار على البطاقة نفسها، محفوظ في قاعدة البيانات معها.
  function hideAlarmStampOnCard(ws, alertKey) {
    try {
      var parts = String(alertKey || '').split('|');
      var cardId = parts[0];
      var closedAt = parts.slice(1).join('|');
      var card = ((ws && ws.packingCards) || []).filter(function (c) { return c && c.cardId === cardId; })[0];
      if (!card) return;
      card.alarmHiddenForClosedAt = closedAt || card.lastClosedAt || '';
      persistPackingCardToSupabase(card).then(function () {}, function () {});
    } catch (e) {}
  }

  function renderClosedAlertsBar() {
    var ws = getCurrentWs();
    var bar = document.getElementById('closedPackingAlertsBar');
    if (!bar) return;
    var alerts = E.getClosedPackingAlerts(ws.packingCards);
    // إخفاء الإنذار محفوظ مع البطاقة نفسها (لكل إغلاق على حدة)، فيبقى مخفيًا بعد إغلاق التطبيق وفتحه.
    var seenMapEff = Object.assign({}, ws.seenClosedAlerts || {});
    (ws.packingCards || []).forEach(function (c) {
      if (!c || !c.alarmHiddenForClosedAt) return;
      var cAt = c.lastClosedAt || '';
      var cKey = String(c.cardId) + '|' + String(cAt);
      if (cAt && String(c.alarmHiddenForClosedAt) === String(cAt) && !alarmShownThisSession[cKey]) {
        seenMapEff[cKey] = { at: c.alarmHiddenForClosedAt, by: 'card' };
      }
    });
    var part = E.partitionClosedAlertsBySeen(alerts, seenMapEff);
    var unseen = part.unseen;

    // كل إنذار تم إخفاؤه لا يظهر مرة أخرى، والشريط يختفي تمامًا (لا شريط مصغّر) عندما لا يبقى إنذار غير مخفي.
    if (alerts.length === 0 || unseen.length === 0) {
      bar.hidden = true;
      bar.className = 'closed-alerts-bar';
      bar.innerHTML = '';
      return;
    }

    bar.hidden = false;
    bar.className = 'closed-alerts-bar';
    bar.innerHTML =
      '<div class="closed-alerts-head">' +
        '<div><strong>إنذار إغلاق الباكينج:</strong> يوجد حاليًا <strong>' + fmtInt(alerts.length) + '</strong> باكينج مغلق متوقف عن التجميع التلقائي' +
          (part.seen.length > 0 ? ' <span class="badge badge-muted">تم إخفاؤه: ' + fmtInt(part.seen.length) + '</span>' : '') +
        '</div>' +
        '<div class="inline-actions" style="margin-top:0;">' +
          (unseen.length > 1
            ? '<button type="button" id="markAllAlertsSeenBtn" class="btn btn-outline btn-sm">إخفاء كل الإنذارات</button>'
            : '') +
          '<button type="button" class="btn btn-danger btn-sm" data-goto-tab="closed">عرض صفحة الموديلات المغلقة</button>' +
        '</div>' +
      '</div>' +
      '<div class="closed-alerts-grid">' +
        unseen.map(function (a) {
          var isJust = STATE.lastClosedNoticeCardId && STATE.lastClosedNoticeCardId === a.cardId;
          var typeBadgeCls = a.templateType === 'kafaa' ? 'badge-kafaa' : 'badge-info';
          return '<div class="closed-alert-item' + (isJust ? ' is-just-closed' : '') + '" data-closed-alert-card="' + esc(a.cardId) + '" data-alert-key="' + esc(a.alertKey) + '">' +
            '<div>' +
              (isJust ? '<span class="badge badge-closed">أُغلق للتو</span> ' : '<span class="badge badge-closed">مغلق</span> ') +
              'رقم الموديل: <strong>' + esc(a.shortCode) + '</strong> — <strong>' + esc(a.modelName) + '</strong>' +
            '</div>' +
            '<div>نوع الباكينج: <span class="badge ' + typeBadgeCls + '">' + esc(a.templateLabel) + '</span>' +
              (a.runNumber ? ' · تشغيلة: <span class="mono">' + esc(a.runNumber) + '</span>' : '') +
            '</div>' +
            '<div>تاريخ ووقت الإغلاق: <strong class="mono">' + fmtDateTimeLocal(a.closedAt) + '</strong> · بواسطة: <strong>' + esc(a.closedBy) + '</strong></div>' +
            '<div class="inline-actions" style="margin-top:4px;">' +
              '<button type="button" class="btn btn-primary btn-sm" data-mark-alert-seen="' + esc(a.alertKey) + '">إخفاء الإنذار ✕</button>' +
              '<button type="button" class="btn btn-outline btn-sm" data-open-in-packing="' + esc(a.cardId) + '">فتح الكشف</button>' +
              '<button type="button" class="btn btn-success btn-sm" data-reopen-card-id="' + esc(a.cardId) + '">إعادة فتح الباكينج</button>' +
              '<button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-delete-alert-card="' + esc(a.cardId) + '">حذف الباكينج</button>' +
            '</div>' +
          '</div>';
        }).join('') +
      '</div>';

    // أول عرض للإنذار يُسجَّل تلقائيًا في قاعدة البيانات (مرة واحدة لكل إغلاق) فلا يعود بعد التحميل التالي.
    unseen.forEach(function (a) {
      if (!a || !a.alertKey) return;
      alarmShownThisSession[a.alertKey] = true;
      if (autoSeenStamped[a.alertKey]) return;
      autoSeenStamped[a.alertKey] = true;
      hideAlarmStampOnCard(ws, a.alertKey);
    });
  }

  function renderHeaderControls() {
    var nameInp = document.getElementById('userNameInput');
    var roleSel = document.getElementById('userRoleSelect');
    if (nameInp && nameInp.value !== STATE.user.name) nameInp.value = STATE.user.name;
    if (roleSel && roleSel.value !== STATE.user.role) roleSel.value = STATE.user.role;
    var seasonPill = document.getElementById('opsSeasonPill');
    if (seasonPill) {
      seasonPill.textContent = (ctx && typeof ctx.seasonName === 'function')
        ? ctx.seasonName()
        : (getActiveSeasonKey() === 'winter' ? 'الشتوي' : 'الصيفي');
    }
    var banner = document.getElementById('datasetBanner');
    if (banner) {
      banner.hidden = true;
      banner.innerHTML = '';
    }
    var ws = getCurrentWs();

    if (VALID_TABS.indexOf(STATE.activeTab) === -1) STATE.activeTab = 'pulls';

    var closedCnt = ws.packingCards.filter(function (c) { return c.status === 'closed'; }).length;
    var closedCountEl = document.getElementById('closedTabCount');
    if (closedCountEl) closedCountEl.textContent = String(closedCnt);

    var pendingCountEl = document.getElementById('pendingTabCount');
    if (pendingCountEl) pendingCountEl.textContent = String(getPendingReopenedCards(ws).length);

    syncThemePickerUi();

    var btns = document.querySelectorAll('.tab-btn');
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      var isAct = b.getAttribute('data-tab') === STATE.activeTab;
      b.classList.toggle('active', isAct);
    }
    var panels = document.querySelectorAll('.tab-panel');
    for (var j = 0; j < panels.length; j++) {
      var p = panels[j];
      p.classList.toggle('active', p.id === 'tab-' + STATE.activeTab);
    }

    renderClosedAlertsBar();
  }

  function renderPulls() {
    var ws = getCurrentWs();
    var reg = buildRegistryForWorkspace(ws);
    var postedRows = getPullsSheetPostedRows();
    var pendingRows = getPendingEnrichedPulls();
    var rbCheck = E.canRollbackLastBatch(ws, null, STATE.user);

    var postedRawList = postedRows.slice().reverse();
    var postedSearchQ = E.cleanSpaces(STATE.filters.pullsPostedSearch || '').toLowerCase();
    var visiblePostedRows = !postedSearchQ
      ? postedRawList
      : postedRawList.filter(function (r) {
          var hay = [r.docNoNormalized, r.docDateNormalized, r.warehouseRaw, r.shortCode, r.itemNameNormalized, r.colorNormalized, r.sizeNormalized, r.categoryLabel, r.postingBatchId, r.id].join(' ').toLowerCase();
          return hay.indexOf(postedSearchQ) !== -1;
        });

    var postingLogRaw = ws.postingAuditLog || [];
    var postingLogRows = postingLogRaw.map(function (lg, origIdx) {
      return {
        raw: lg,
        key: (lg && lg.id) ? String(lg.id) : ('idx-' + origIdx),
        displayNo: origIdx + 1
      };
    }).reverse();

    pruneSelGroup('pendingPulls', pendingRows.map(function (r) { return r.id; }));
    pruneSelGroup('postedPulls', postedRows.map(function (r) { return r.id; }));
    pruneSelGroup('postingLogs', postingLogRows.map(function (item) { return item.key; }));

    var selPendingCnt = getSelArr('pendingPulls').length;
    var allPendingChecked = pendingRows.length > 0 && pendingRows.every(function (r) { return isSelItem('pendingPulls', r.id); });
    var selPostedCnt = getSelArr('postedPulls').length;
    var allVisiblePostedChecked = visiblePostedRows.length > 0 && visiblePostedRows.every(function (r) { return isSelItem('postedPulls', r.id); });
    var selPostingLogsCnt = getSelArr('postingLogs').length;
    var allPostingLogsChecked = postingLogRows.length > 0 && postingLogRows.every(function (item) { return isSelItem('postingLogs', item.key); });

    // بطاقات المؤشرات تحسب إدخالات اليوم فقط (بتوقيت القاهرة) — تنتهي بانتهاء اليوم وتعود صفراً
    var cairoDayOf = function (r) {
      var iso = r && (r.createdAt || r.postedAt);
      if (!iso) return '';
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      try { return d.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }); } catch (e) { return ''; }
    };
    var cairoToday = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    // تبديل تلقائي عند منتصف الليل بتوقيت القاهرة: تعود البطاقات صفراً دون إعادة تحميل الصفحة
    if (!STATE.kpiDayWatch) {
      STATE.kpiDay = cairoToday;
      STATE.kpiDayWatch = setInterval(function () {
        try {
          var dNow = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
          if (dNow !== STATE.kpiDay) { STATE.kpiDay = dNow; if (typeof renderAll === 'function') renderAll(); }
        } catch (e) { }
      }, 60000);
    }
    var todayPostedRows = postedRows.filter(function (r) { return cairoDayOf(r) === cairoToday; });
    var todayPendingRows = pendingRows.filter(function (r) { return cairoDayOf(r) === cairoToday; });

    var postedSummary = E.summarizePullRecordsTotal(todayPostedRows, reg);
    var pendingSummary = E.summarizePullRecordsTotal(todayPendingRows, reg);
    var combinedSummary = E.summarizePullRecordsTotal(todayPostedRows.concat(todayPendingRows), reg);

    var pendingPiecesSum = pendingRows.reduce(function (a, r) { return a + r.totalPieces; }, 0);
    var pendingQtySum = pendingRows.reduce(function (a, r) { return a + r.qty; }, 0);
    var pendingTotalUnified = pendingSummary.totalUnified;

    var pullsKpiHtml =
      '<div class="kpi-grid" id="pullsTotalSummaryGrid" style="margin-bottom:14px;">' +
        '<div class="kpi-box info">' +
          '<div class="kpi-label">المُرحّل المحفوظ — اليوم (الكمية الأصلية)</div>' +
          '<div class="kpi-value num-emphasis">' + fmtInt(postedSummary.rawTotalPieces) + '</div>' +
          '<div class="kpi-sub">عدد السجلات: ' + fmtInt(postedSummary.recordsCount) + ' | عينات وديفوهات: ' + fmtInt(postedSummary.excludedRawPieces) + '</div>' +
        '</div>' +
        '<div class="kpi-box kpi-featured">' +
          '<div class="kpi-label">TOTAL سحب السيستم المُرحّل — اليوم</div>' +
          '<div class="kpi-value num-emphasis" id="pullsPostedUnifiedTotal">' + fmtInt(postedSummary.totalUnified) + '</div>' +
          '<div class="kpi-sub">ترنج (' + fmtInt(postedSummary.tranjRawPieces) + ' × 2 = <strong>' + fmtInt(postedSummary.tranjTotalUnified) + '</strong>) + غيره (' + fmtInt(postedSummary.otherRawPieces) + ' × 1)</div>' +
        '</div>' +
        '<div class="kpi-box warn">' +
          '<div class="kpi-label">TOTAL بانتظار الترحيل — اليوم</div>' +
          '<div class="kpi-value num-emphasis" id="pullsPendingUnifiedTotal">' + fmtInt(pendingSummary.totalUnified) + '</div>' +
          '<div class="kpi-sub">الكمية الأصلية: ' + fmtInt(pendingSummary.rawTotalPieces) + ' ق (' + fmtInt(pendingSummary.recordsCount) + ' سجل)</div>' +
        '</div>' +
        '<div class="kpi-box ok">' +
          '<div class="kpi-label">TOTAL الكلي — اليوم</div>' +
          '<div class="kpi-value num-emphasis" id="pullsCombinedUnifiedTotal">' + fmtInt(combinedSummary.totalUnified) + '</div>' +
          '<div class="kpi-sub">ثري: ' + fmtInt(combinedSummary.byStage.theri.total) + ' | مكسر: ' + fmtInt(combinedSummary.byStage.broken.total) + ' | كفاءة: ' + fmtInt(combinedSummary.byStage.kafaa.total) + ' | درجة: ' + fmtInt(combinedSummary.byStage.grade.total) + ' | مستبعد من الباكينج: ' + fmtInt(combinedSummary.excludedTotalUnified) + '</div>' +
        '</div>' +
      '</div>';

    var dailyNoticeHtml = STATE.dailyNotice
      ? '<div id="dailyImportBanner" class="alert ' + esc(STATE.dailyNotice.type === 'err' ? 'alert-danger' : 'alert-ok') + '">' + esc(STATE.dailyNotice.text) + '</div>'
      : '';

    var dailySectionHtml =
      '<div class="card daily-staging-card" id="dailyPendingPullsCard" data-pending-count="' + fmtInt(pendingRows.length) + '">' +
        '<div class="card-header">' +
          '<h2>قائمة سحب السيستم اليومية — بانتظار «ترحيل الشغل» (' + fmtInt(pendingRows.length) + ' سجل)</h2>' +
          '<span class="badge ' + (pendingRows.length > 0 ? 'badge-warn' : 'badge-open') + '" id="dailyQueueStatusBadge">' +
            (pendingRows.length > 0 ? 'توجد سجلات يومية جاهزة للمراجعة والترحيل' : 'القائمة اليومية فارغة حاليًا (0 سجل)') +
          '</span>' +
        '</div>' +

        pullsKpiHtml +

        '<div class="posting-toolbar">' +
          '<label class="upload-inline-label">رفع ملف سحب اليوم (CSV / TSV / XLSX) ' +
            '<input type="file" id="dailyDirectFileInput" accept=".csv,.txt,.tsv,.xlsx" />' +
          '</label>' +
          (canDo('ops.pulls.add') ? '<button type="button" id="openAddPullBtn" class="btn btn-outline">+ إضافة حركة / لصق CSV</button>' : '<button type="button" id="openAddPullBtn" class="btn btn-outline" disabled title="صلاحية عرض فقط">+ إضافة حركة / لصق CSV</button>') +
          (canDo('ops.pulls.post') ? ('<button type="button" id="postWorkBtn" class="btn btn-primary"' + (pendingRows.length === 0 ? ' disabled' : '') + '>' +
            (selPendingCnt > 0 && selPendingCnt < pendingRows.length
              ? ('💾 حفظ المحدد (' + fmtInt(selPendingCnt) + ' من ' + fmtInt(pendingRows.length) + ')')
              : ('💾 حفظ الكل (' + fmtInt(pendingRows.length) + ')')) +
          '</button>') : '') +
          (canDo('ops.rollback') && rbCheck.allowed ? '<button type="button" id="rollbackLastPostBtn" class="btn btn-danger">إلغاء آخر ترحيل</button>' : '') +
          (canDo('ops.delete') ? '<button type="button" id="clearPendingPullsBtn" class="btn btn-outline btn-danger-outline"' + (pendingRows.length === 0 ? ' hidden disabled' : '') + '>مسح السجلات غير المُرحّلة</button>' : '') +
          '<span id="rollbackStatusReason" class="rollback-reason' + (rbCheck.allowed ? ' is-ready' : '') + '">' + esc(rbCheck.reason) + '</span>' +
        '</div>' +

        dailyNoticeHtml +

        (pendingRows.length === 0
          ? '<div id="dailyQueueEmptyState" style="margin:4px 0;color:var(--muted);">قائمة السحب اليومية فارغة تمامًا (0 سجل) ومخصصة فقط للسحب اليومي الذي لم يُرحّل بعد. أي سجلات تم ترحيلها انتقلت إلى وجهاتها واختفت من هذه القائمة.</div>'
          : '<div class="batch-delete-bar">' +
              '<label class="sel-all-lbl"><input type="checkbox" id="selectAllPendingPullsCb"' + (allPendingChecked ? ' checked' : '') + ' /> تحديد الكل</label>' +
              '<span class="badge badge-muted">المحدد: ' + fmtInt(selPendingCnt) + ' / ' + fmtInt(pendingRows.length) + '</span>' +
              (canDo('ops.pulls.post') ? '<button type="button" id="postSelectedPendingPullsBtn" class="btn btn-primary btn-sm"' + (selPendingCnt === 0 ? ' disabled' : '') + '>💾 حفظ المحدد (' + fmtInt(selPendingCnt) + ')</button>' : '') +
              (canDo('ops.delete') ? '<button type="button" id="deleteSelectedPendingPullsBtn" class="btn btn-danger btn-sm"' + (selPendingCnt === 0 ? ' disabled' : '') + '>حذف المحدد (' + fmtInt(selPendingCnt) + ')</button>' : '') +
              '<span style="font-size:0.82rem;color:var(--muted);">الكمية: <strong>' + fmtInt(pendingQtySum) + '</strong> | القطع: <strong>' + fmtInt(pendingPiecesSum) + '</strong> | <strong>TOTAL: ' + fmtInt(pendingTotalUnified) + '</strong></span>' +
            '</div>' +
            '<div class="table-scroll" style="max-height:360px;"><table class="data-table" id="dailyPullsTable"><thead><tr>' +
              '<th class="sel-col">اختيار</th><th>#</th><th>المستند</th><th>التاريخ</th><th>من المخزن</th><th>المختصر</th><th>اسم الصنف</th><th>القسم</th><th>اللون</th><th>المقاس</th><th>الكمية</th><th>إجمالي القطع (الأصل)</th><th>TOTAL</th><th>التصنيف والحالة</th><th>إجراء</th>' +
            '</tr></thead><tbody>' +
            pendingRows.map(function (r, idx) {
              var kBadge = '';
              if (r.categoryKey === 'kafaa') {
                var kTargetD = E.resolveTargetPackingForRecord(r, reg);
                if (kTargetD.ok === false) {
                  kBadge = ' <span class="badge badge-closed">' + esc(kTargetD.blockingError || ('لا يوجد باكينج للموديل رقم ' + r.shortCode)) + '</span>';
                } else if (kTargetD.openTargetCards && kTargetD.openTargetCards.length > 0) {
                  kBadge = ' <span class="badge badge-info">كفاءة ← ' + esc(kTargetD.openTargetCards.map(function (c) { return E.getTemplateLabel(c.templateType) + ' #' + E.getCardModelNumber(c); }).join(' + ')) + '</span>';
                } else if (kTargetD.closedTargetCards && kTargetD.closedTargetCards.length > 0) {
                  kBadge = ' <span class="badge badge-warn">كفاءة ← ' + esc(kTargetD.closedTargetCards.map(function (c) { return E.getTemplateLabel(c.templateType) + ' #' + E.getCardModelNumber(c) + ' (مغلق)'; }).join(' + ')) + '</span>';
                }
              }
              var rTotal = E.computeRecordUnifiedTotal(r);
              var isChk = isSelItem('pendingPulls', r.id);
              return '<tr data-pending-pull-id="' + esc(r.id) + '">' +
                '<td>جديد-' + (idx + 1) + '</td>' +
                '<td>' + esc(r.docNoNormalized) + '</td>' +
                '<td>' + esc(r.docDateNormalized) + '</td>' +
                '<td>' + esc(r.warehouseRaw) + '</td>' +
                '<td><strong>' + esc(r.shortCode) + '</strong></td>' +
                '<td>' + esc(r.itemNameNormalized) + '</td>' +
                '<td>' + esc(r.departmentRaw) + '<br><small class="badge badge-muted">' + esc(r.pieceRoleLabel) + '</small></td>' +
                '<td><strong>' + esc(r.colorNormalized) + '</strong></td>' +
                '<td>' + esc(r.sizeNormalized) + '</td>' +
                '<td>' + fmtInt(r.qty) + '</td>' +
                '<td><strong>' + fmtInt(r.totalPieces) + '</strong></td>' +
                '<td class="col-after-tranj"><strong>' + fmtInt(rTotal) + '</strong></td>' +
                '<td><span class="badge badge-warn">بانتظار الترحيل</span> <span class="badge badge-open">' + esc(r.categoryLabel) + '</span>' + kBadge + ((getCurrentWs().dupSnoozed || {})[r.id] ? ' <span class="badge badge-closed" data-dup-snoozed="1">⚠ مكرر محتمل — بانتظار قرارك</span>' : '') + '</td>' +
                '<td class="row-actions-cell">' +
                  '<button type="button" class="btn btn-primary btn-sm" data-post-one-pull="' + esc(r.id) + '" title="حفظ السجل: يختفي من شيت السحب وينتقل إلى شيت إنتاج التشغيل">💾 حفظ</button> ' +
                '</td>' +
              '</tr>';
            }).join('') +
            '</tbody><tfoot><tr><td colspan="10">الإجمالي بانتظار الترحيل</td><td>' + fmtInt(pendingQtySum) + '</td><td>' + fmtInt(pendingPiecesSum) + '</td><td id="dailyPullsFooterTotal">' + fmtInt(pendingTotalUnified) + '</td><td>—</td><td>—</td></tr></tfoot></table></div>') +
      '</div>';

    var postedManageHtml =
      '<div class="card" id="postedPullsSection">' +
        '<div class="card-header">' +
          '<div>' +
            '<h3 style="margin:0;">أداة الصيانة والحذف المتقدم للبيانات الأساسية والمُرحّلة (' + fmtInt(postedRows.length) + ' سجل)</h3>' +
            '<div style="font-size:0.78rem;color:var(--muted);margin-top:2px;">مخفية افتراضيًا لأن السجلات المُرحّلة انتقلت إلى وجهاتها واختفت من قائمة السحب اليومي؛ افتحها فقط عند الحاجة للحذف الانتقائي.</div>' +
          '</div>' +
          '<div class="inline-actions" style="margin-top:0;">' +
            '<button type="button" id="togglePostedArchiveManageBtn" class="btn btn-outline btn-sm">' +
              (STATE.postedArchiveManageOpen ? 'إخفاء الجدول' : ('إظهار إدارة وحذف الأرشيف (' + fmtInt(postedRows.length) + ')')) +
            '</button>' +
            (STATE.postedArchiveManageOpen
              ? '<button type="button" id="clearAllPostedPullsBtn" class="btn btn-outline btn-danger-outline btn-sm"' + (postedRows.length === 0 ? ' disabled' : '') + '>مسح كل السجلات الأساسية والمُرحّلة (' + fmtInt(postedRows.length) + ')</button>'
              : '') +
          '</div>' +
        '</div>' +
        (!STATE.postedArchiveManageOpen
          ? ''
          : (postedRows.length === 0
              ? '<p style="color:var(--muted);margin-top:8px;">لا توجد سجلات أساسية أو مُرحّلة في هذه المساحة حاليًا (0 سجل).</p>'
              : '<div class="batch-delete-bar" style="margin-top:10px;">' +
                  '<label class="sel-all-lbl"><input type="checkbox" id="selectAllPostedPullsCb"' + (allVisiblePostedChecked ? ' checked' : '') + ' /> تحديد الكل المعروض (' + fmtInt(visiblePostedRows.length) + ')</label>' +
                  '<input type="text" id="fPostedPullSearch" class="compact-search-input" value="' + esc(STATE.filters.pullsPostedSearch || '') + '" placeholder="بحث برقم المستند / الموديل / اللون / الصنف..." />' +
                  '<span class="badge badge-muted">المحدد: ' + fmtInt(selPostedCnt) + '</span>' +
                  '<button type="button" id="deleteSelectedPostedPullsBtn" class="btn btn-danger btn-sm"' + (selPostedCnt === 0 ? ' disabled' : '') + '>حذف المحدد (' + fmtInt(selPostedCnt) + ')</button>' +
                '</div>' +
                '<div class="table-scroll" style="max-height:360px;"><table class="data-table" id="postedPullsTable"><thead><tr>' +
                  '<th class="sel-col">اختيار</th><th>المستند</th><th>التاريخ</th><th>المخزن</th><th>الموديل</th><th>اسم الصنف</th><th>اللون</th><th>المقاس</th><th>الكمية</th><th>القطع</th><th>TOTAL</th><th>المصدر / الحالة</th><th>حذف</th>' +
                '</tr></thead><tbody>' +
                  visiblePostedRows.map(function (r) {
                    var rTot = E.computeRecordUnifiedTotal(r);
                    var isChkP = isSelItem('postedPulls', r.id);
                    var srcLbl = r.postingBatchId === 'baseline' ? 'سجل أساسي' : ('مُرحّل #' + esc(r.postingBatchId || ''));
                    return '<tr data-posted-pull-id="' + esc(r.id) + '">' +
                      '<td>' + esc(r.docNoNormalized) + '</td>' +
                      '<td>' + esc(r.docDateNormalized) + '</td>' +
                      '<td>' + esc(r.warehouseRaw) + '</td>' +
                      '<td><strong>' + esc(r.shortCode) + '</strong></td>' +
                      '<td>' + esc(r.itemNameNormalized) + '</td>' +
                      '<td><strong>' + esc(r.colorNormalized) + '</strong></td>' +
                      '<td>' + esc(r.sizeNormalized) + '</td>' +
                      '<td>' + fmtInt(r.qty) + '</td>' +
                      '<td><strong>' + fmtInt(r.totalPieces) + '</strong></td>' +
                      '<td class="col-after-tranj"><strong>' + fmtInt(rTot) + '</strong></td>' +
                      '<td><span class="badge badge-muted">' + srcLbl + '</span> <span class="badge badge-open">' + esc(r.categoryLabel) + '</span></td>' +
                      '<td class="row-actions-cell"><button type="button" class="btn btn-danger btn-sm" data-delete-one-pull="' + esc(r.id) + '" data-pull-scope="posted">حذف</button></td>' +
                    '</tr>';
                  }).join('') +
                '</tbody></table></div>')) +
      '</div>';

    var refocusPosted = document.activeElement && document.activeElement.id === 'fPostedPullSearch';
    document.getElementById('tab-pulls').innerHTML = dailySectionHtml;
    if (refocusPosted) {
      var postedInp = document.getElementById('fPostedPullSearch');
      if (postedInp) {
        postedInp.focus();
        try { postedInp.setSelectionRange(postedInp.value.length, postedInp.value.length); } catch (_) {}
      }
    }
  }

  function rerenderPackingKeepFocus() {
    var inp = document.getElementById('packingModelSearchInput');
    var pos = inp && inp.selectionStart != null ? inp.selectionStart : null;
    renderPacking();
    var inp2 = document.getElementById('packingModelSearchInput');
    if (inp2) {
      inp2.focus();
      try { if (pos != null) inp2.setSelectionRange(pos, pos); } catch (_) {}
    }
  }

  function opsHasDateSearchEarly() { return !!(STATE.filters && STATE.filters.opsDate); }

  function renderOps() {
    var enriched = getEnrichedOpsPulls();
    var allPostedEnriched = getRawEnrichedPulls();
    var ws = getCurrentWs();
    var f = STATE.filters;
    var dates = Array.from(new Set(enriched.map(function (r) { return r.docDateNormalized; }))).sort();
    var warehouses = Array.from(new Set(enriched.map(function (r) { return r.warehouseNormalized; }))).sort();
    var models = Array.from(new Set(enriched.map(function (r) { return r.shortCode; }))).sort(function (a, b) { return Number(a) - Number(b); });

    if (f.opsDate && dates.indexOf(f.opsDate) === -1) f.opsDate = '';
    if (STATE.opsDeleteDate && dates.indexOf(STATE.opsDeleteDate) === -1) STATE.opsDeleteDate = '';
    var defaultDeleteDate = STATE.opsDeleteDate || dates[0] || '';

    var colorQuery = E.cleanSpaces(f.opsColorQuery || '');
    // بحث حر برقم الموديل (يطابق أي جزء من الرقم) — يعمل مع بقية الفلاتر
    var modelQuery = E.cleanSpaces(f.opsModelSearch || '');
    var enrichedOps = modelQuery
      ? enriched.filter(function (r) { return String((r && r.shortCode) || '').indexOf(modelQuery) !== -1; })
      : enriched;
    var allOpsUnfiltered = E.aggregateOperationsProduction(enriched, {});
    var opsHasDateSearch = !!(f.opsDate || f.opsWarehouse || f.opsModel || modelQuery || colorQuery);
    var ops = E.aggregateOperationsProduction(opsHasDateSearch ? enrichedOps : [], {
      date: f.opsDate,
      warehouse: f.opsWarehouse,
      shortCode: f.opsModel,
      modelType: f.opsModelType,
      categoryKey: f.opsCategory,
      colorQuery: colorQuery
    });

    // عند تفعيل بحث اللون: استخراج سحبات «سحب السيستم» المطابقة للون دون خلطها بكميات الإنتاج أو تكرارها
    var colorPullsHtml = '';
    if (colorQuery) {
      var postedPullsAll = getRawEnrichedPulls();
      var pendingPullsAll = getPendingEnrichedPulls();
      var combinedWithdrawals = [];
      var seenWIds = Object.create(null);
      postedPullsAll.forEach(function (r) {
        if (!r) return;
        if (r.id) { if (seenWIds[r.id]) return; seenWIds[r.id] = true; }
        combinedWithdrawals.push({ rec: r, queueStatus: 'مرحّل' });
      });
      pendingPullsAll.forEach(function (r) {
        if (!r) return;
        if (r.id) { if (seenWIds[r.id]) return; seenWIds[r.id] = true; }
        combinedWithdrawals.push({ rec: r, queueStatus: 'بانتظار الترحيل' });
      });
      var matchedWithdrawals = combinedWithdrawals.filter(function (item) {
        var r = item.rec;
        if (f.opsDate && r.docDateNormalized !== f.opsDate) return false;
        if (f.opsWarehouse && r.warehouseNormalized !== f.opsWarehouse) return false;
        if (f.opsModel && r.shortCode !== f.opsModel) return false;
        if (modelQuery && String(r.shortCode || '').indexOf(modelQuery) === -1) return false;
        if (f.opsModelType && !E.matchesOpsModelType(r, f.opsModelType)) return false;
        if (f.opsCategory && r.categoryKey !== f.opsCategory) return false;
        return E.matchesColorQuery(r.colorNormalized, colorQuery);
      });
      var wQtySum = 0, wRawPiecesSum = 0, wTotalUnifiedSum = 0;
      matchedWithdrawals.forEach(function (item) {
        wQtySum += Number(item.rec.qty) || 0;
        wRawPiecesSum += Number(item.rec.totalPieces) || 0;
        wTotalUnifiedSum += E.computeRecordUnifiedTotal(item.rec);
      });
      colorPullsHtml =
        '<div class="card" id="opsColorWithdrawalResultsCard" style="margin-bottom:14px;border:1px solid var(--accent);">' +
          '<div class="card-header">' +
            '<h3>A. بيانات السحبة المرتبطة باللون: «' + esc(colorQuery) + '» (' + fmtInt(matchedWithdrawals.length) + ' سجل)</h3>' +
            '<span class="badge badge-info">إجمالي السحبة: ' + fmtInt(wRawPiecesSum) + ' قطعة | TOTAL: ' + fmtInt(wTotalUnifiedSum) + ' (معزولة عن كميات الإنتاج المجمع)</span>' +
          '</div>' +
          (matchedWithdrawals.length === 0
            ? '<div style="color:var(--muted);font-size:0.86rem;">لا توجد سجلات سحب مطابقة لهذا اللون ضمن الفلاتر الحالية.</div>'
            : '<div class="table-scroll" style="max-height:300px;"><table class="data-table" id="opsColorWithdrawalTable"><thead><tr>' +
                '<th>الحالة</th><th>المستند</th><th>التاريخ</th><th>الموديل</th><th>اسم الصنف</th><th>اللون</th><th>المقاس</th><th>الكمية</th><th>إجمالي القطع</th><th>TOTAL</th><th>التصنيف / الملاحظات</th>' +
              '</tr></thead><tbody>' +
              matchedWithdrawals.map(function (item) {
                var r = item.rec;
                return '<tr>' +
                  '<td><span class="badge ' + (item.queueStatus === 'مرحّل' ? 'badge-open' : 'badge-warn') + '">' + esc(item.queueStatus) + '</span></td>' +
                  '<td>' + esc(r.docNoNormalized || '—') + '</td>' +
                  '<td>' + esc(r.docDateNormalized || '—') + '</td>' +
                  '<td><strong>' + esc(r.shortCode || '—') + '</strong></td>' +
                  '<td>' + esc(r.itemNameNormalized || r.itemNameRaw || '—') + '</td>' +
                  '<td><strong>' + esc(r.colorNormalized) + '</strong></td>' +
                  '<td>' + esc(r.sizeNormalized || '—') + '</td>' +
                  '<td>' + fmtInt(r.qty) + '</td>' +
                  '<td><strong>' + fmtInt(r.totalPieces) + '</strong></td>' +
                  '<td><strong>' + fmtInt(E.computeRecordUnifiedTotal(r)) + '</strong></td>' +
                  '<td>' + esc(r.categoryLabel || r.noteNormalized || '—') + '</td>' +
                '</tr>';
              }).join('') +
              '</tbody><tfoot><tr>' +
                '<td colspan="7">إجمالي السحبة المطابقة (' + fmtInt(matchedWithdrawals.length) + ' سجل)</td>' +
                '<td>' + fmtInt(wQtySum) + '</td>' +
                '<td>' + fmtInt(wRawPiecesSum) + '</td>' +
                '<td>' + fmtInt(wTotalUnifiedSum) + '</td>' +
                '<td>—</td>' +
              '</tr></tfoot></table></div>') +
        '</div>';
    }

    var modelTypeLabels = { '': 'كل الأنواع', tranj_full: 'ترنج كامل', tranj: 'ترنج كامل', pants: 'بنطلون', tshirt: 'تيشيرت' };
    var deletedCount = (ws.opsDeletedRecordIds || []).length;

    pruneSelGroup('opsRows', ops.rows.map(function (rw) { return rw.key; }));
    var selOpsCnt = getSelArr('opsRows').length;
    var allOpsChecked = ops.rows.length > 0 && ops.rows.every(function (rw) { return isSelItem('opsRows', rw.key); });

    var opsNoticeHtml = STATE.opsNotice
      ? '<div class="alert ' + (STATE.opsNotice.type === 'err' ? 'alert-danger' : 'alert-ok') + '" id="opsDeleteNotice">' + esc(STATE.opsNotice.text) + '</div>'
      : '';

    var deletePanelHtml = STATE.opsDeletePanelOpen
      ? '<div class="ops-delete-panel" id="opsDeletePanel">' +
          '<div class="ops-delete-head"><strong>حذف نهائي</strong><span class="badge badge-muted">اختر المحور ثم احذف</span></div>' +
          '<div class="filters-bar" style="margin:8px 0 0;">' +
            '<div class="filter-field" style="min-width:180px;"><label>بالموديل</label><select id="opsDelModelSel">' +
              (models.length ? models.map(function (m) { return '<option value="' + esc(m) + '">' + esc(m) + '</option>'; }).join('') : '<option value="">لا يوجد</option>') +
            '</select></div>' +
            '<button type="button" class="btn btn-danger btn-sm" data-ops-del-axis="model"' + (models.length ? '' : ' disabled') + '>حذف الموديل</button>' +
            '<div class="filter-field" style="min-width:180px;"><label>بالتاريخ</label><select id="opsDelDateSel">' +
              (dates.length ? dates.map(function (d) { return '<option value="' + esc(d) + '">' + esc(d) + '</option>'; }).join('') : '<option value="">لا يوجد</option>') +
            '</select></div>' +
            '<button type="button" class="btn btn-danger btn-sm" data-ops-del-axis="date"' + (dates.length ? '' : ' disabled') + '>حذف اليوم</button>' +
            '<div class="filter-field" style="min-width:180px;"><label>بالصالة</label><select id="opsDelWarehouseSel">' +
              (warehouses.length ? warehouses.map(function (w) { return '<option value="' + esc(w) + '">' + esc(w) + '</option>'; }).join('') : '<option value="">لا يوجد</option>') +
            '</select></div>' +
            '<button type="button" class="btn btn-danger btn-sm" data-ops-del-axis="warehouse"' + (warehouses.length ? '' : ' disabled') + '>حذف الصالة</button>' +
          '</div>' +
        '</div>'
      : '';

    var html = '' +
      '<div class="card">' +
        '<div class="card-header">' +
          '<h2>شيت «إنتاج التشغيل» — تجميع الإنتاج اليومي بالمقاسات (يستقبل من سحب السيستم)</h2>' +
          '<div class="inline-actions" style="margin-top:0;">' +
            '<button type="button" id="opsDeleteIconBtn" class="btn btn-outline btn-sm" title="حذف نهائي">🗑 حذف</button>' +
            '<span class="badge badge-info">تفاصيل السحب وإنتاجها</span>' +
          '</div>' +
        '</div>' +
        opsNoticeHtml +
        deletePanelHtml +
        '<div class="filters-bar">' +
          '<div class="filter-field"><label>التاريخ</label><select id="fOpsDate"><option value="">— كل التواريخ —</option>' +
            dates.map(function (d) { return '<option value="' + esc(d) + '"' + (f.opsDate === d ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="filter-field"><label>المخزن / الصالة</label><select id="fOpsWh"><option value="">الكل</option>' +
            warehouses.map(function (w) { return '<option value="' + esc(w) + '"' + (f.opsWarehouse === w ? ' selected' : '') + '>' + esc(w) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="filter-field"><label>الموديل (الرقم المختصر)</label><select id="fOpsModel"><option value="">كل الموديلات</option>' +
            models.map(function (m) { return '<option value="' + esc(m) + '"' + (f.opsModel === m ? ' selected' : '') + '>' + esc(m) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="filter-field"><label>نوع الموديل</label><select id="fOpsModelType">' +
            '<option value=""' + (!f.opsModelType ? ' selected' : '') + '>كل الأنواع</option>' +
            '<option value="tranj_full"' + (f.opsModelType === 'tranj_full' || f.opsModelType === 'tranj' ? ' selected' : '') + '>ترنج كامل</option>' +
            '<option value="pants"' + (f.opsModelType === 'pants' ? ' selected' : '') + '>بنطلون</option>' +
            '<option value="tshirt"' + (f.opsModelType === 'tshirt' ? ' selected' : '') + '>تيشيرت</option>' +
          '</select></div>' +
          '<div class="filter-field" style="min-width:220px;"><label for="fOpsModelSearch">بحث برقم الموديل</label><div style="display:flex;gap:6px;align-items:center;"><input id="fOpsModelSearch" type="text" inputmode="numeric" value="' + esc(modelQuery) + '" placeholder="اكتب أي جزء من رقم الموديل..." style="min-width:170px;" />' + (modelQuery ? '<button type="button" id="clearOpsModelSearchBtn" class="btn btn-secondary btn-sm">مسح</button>' : '') + '</div></div>' +
          '<div class="filter-field" style="min-width:220px;"><label for="fOpsColorSearch">بحث باللون</label><div style="display:flex;gap:6px;align-items:center;"><input id="fOpsColorSearch" type="text" value="' + esc(colorQuery) + '" placeholder="ابحث بلون مثل: اسود أو ابيض/اسود..." style="min-width:170px;" />' + (colorQuery ? '<button type="button" id="clearOpsColorSearchBtn" class="btn btn-secondary btn-sm">مسح</button>' : '') + '</div></div>' +
        '</div>' +
        (opsHasDateSearch ? '' : '<div class="alert alert-info" id="opsSearchFirstHint">لا توجد سجلات معروضة. ابحث بـ <strong>التاريخ</strong> أو <strong>رقم الموديل</strong> أو <strong>اللون</strong> أو <strong>الصالة / المخزن</strong> لعرض التفاصيل.</div>') +
        colorPullsHtml +
        (colorQuery ? '<h3 style="margin:6px 0 8px;">B. الإنتاج المجمع المرتبط باللون: «' + esc(colorQuery) + '»</h3>' : '') +

        '<h3>التفصيل اليومي حسب الموديل والنوع واللون والمقاسات</h3>' +
        '<div class="batch-delete-bar">' +
          '<label class="sel-all-lbl"><input type="checkbox" id="opsSelectAllCb"' + (allOpsChecked ? ' checked' : '') + (ops.rows.length === 0 ? ' disabled' : '') + ' /> تحديد الكل المعروض (' + fmtInt(ops.rows.length) + ')</label>' +
          '<span class="badge badge-muted">المحدد: ' + fmtInt(selOpsCnt) + '</span>' +
          ((canDo('ops.delete') || canDo('ops.pulls.add')) ? '<button type="button" id="deleteSelectedOpsRowsBtn" class="btn btn-danger btn-sm"' + (selOpsCnt === 0 ? ' disabled' : '') + ' title="حذف الصفوف المحددة نهائيًا">🗑 حذف المحدد</button>' : '') +
        '</div>' +
        '<div class="table-scroll" style="max-height:600px;"><table class="data-table" id="opsDetailTable"><thead><tr>' +
          '<th class="sel-col">اختيار</th><th>التاريخ</th><th>الصالة</th><th>الموديل</th><th>نوع الموديل / القطعة</th><th>اللون</th><th>ثري (أثرية / وحدات)</th><th>مكسر</th><th>درجة</th><th>كفاءة</th><th>الإجمالي</th><th>إنتاج الترنج ×2</th><th>تفاصيل المقاسات</th>' +
        '</tr></thead><tbody>' +
        ops.rows.map(function (r) {
          var isFullTranjRow = r.pieceRole === 'tranj_full';
          var isChkOps = isSelItem('opsRows', r.key);
          var sizeHtml = r.sizesList.map(function (sb) {
            var parts = [];
            if (sb.theriPieces) parts.push('ثري:' + sb.theriPieces);
            if (sb.broken) parts.push('مكسر:' + sb.broken);
            if (sb.grade) parts.push('درجة:' + sb.grade);
            if (sb.kafaa) parts.push('كفاءة:' + sb.kafaa);
            return '<span class="size-chip">' + esc(sb.size) + ' (' + parts.join('، ') + ')</span>';
          }).join(' ');
          var subRoleHtml = r.pieceRoleLabel && r.pieceRoleLabel !== r.modelTypeLabel
            ? ' <span class="badge badge-muted">' + esc(r.pieceRoleLabel) + '</span>'
            : '';
          var tranjX2Cell = isFullTranjRow
            ? '<td class="col-tranj-x2" data-tranj-x2-cell="' + esc(r.tranjX2Total) + '" data-tranj-mult="2"><strong>' + fmtInt(r.tranjX2Total) + '</strong> <small class="muted-sub">(×2)</small></td>'
            : '<td data-tranj-x2-cell="' + esc(r.tranjX2Total) + '" data-tranj-mult="1"><strong>' + fmtInt(r.tranjX2Total) + '</strong> <small class="muted-sub">(×1)</small></td>';
          return '<tr data-ops-row-key="' + esc(r.key) + '" data-ops-model-type="' + esc(r.opsModelType) + '" data-piece-role="' + esc(r.pieceRole) + '">' +
            '<td class="sel-col"><input type="checkbox" class="row-select-cb" data-sel-group="opsRows" value="' + esc(r.key) + '"' + (isChkOps ? ' checked' : '') + ' /></td>' +
            '<td>' + esc(r.docDate) + '</td>' +
            '<td>' + esc(r.warehouse.replace('انتاج ايطاليانو 4 ', '')) + '</td>' +
            '<td><strong>' + esc(r.shortCode) + '</strong></td>' +
            '<td>' + esc(r.modelTitle) + '<br><span class="badge badge-info">' + esc(r.modelTypeLabel) + '</span>' + subRoleHtml + '</td>' +
            '<td><strong>' + esc(r.color) + '</strong></td>' +
            '<td>' + (r.theriPacks ? (fmtInt(r.theriPacks) + ' ث / <strong>' + fmtInt(r.theriPieces) + '</strong>') : '0') + '</td>' +
            '<td>' + fmtInt(r.brokenPieces) + '</td>' +
            '<td>' + fmtInt(r.gradePieces) + '</td>' +
            '<td>' + fmtInt(r.kafaaPieces) + '</td>' +
            '<td><strong>' + fmtInt(r.totalAllPieces) + '</strong></td>' +
            tranjX2Cell +
            '<td style="text-align:right;min-width:240px;">' + sizeHtml + '</td>' +
          '</tr>';
        }).join('') +
        '</tbody><tfoot><tr>' +
          '<td colspan="5">الإجمالي الكلي</td>' +
          '<td>' + fmtInt(ops.totals.theriPacks) + ' ث / ' + fmtInt(ops.totals.theriPieces) + '</td>' +
          '<td>' + fmtInt(ops.totals.brokenPieces) + '</td>' +
          '<td>' + fmtInt(ops.totals.gradePieces) + '</td>' +
          '<td>' + fmtInt(ops.totals.kafaaPieces) + '</td>' +
          '<td id="opsFooterTotalAll">' + fmtInt(ops.totals.totalAllPieces) + '</td>' +
          '<td id="opsFooterTranjX2">' + fmtInt(ops.totals.tranjX2Total) + '</td>' +
          '<td>' + ops.availableSizes.length + ' مقاسًا</td>' +
          '<td>—</td>' +
        '</tr></tfoot></table></div>' +
      '</div>';

    document.getElementById('tab-ops').innerHTML = html;
  }

  function renderPackingModelSearchResults() {
    var box = document.getElementById('packingModelSearchResults');
    if (!box) return;
    var ws = getCurrentWs();
    var reg = buildRegistryForWorkspace(ws);
    var enriched = getEnrichedPulls();
    var q = E.cleanSpaces(STATE.packingSearchQuery || '');
    if (!q) {
      box.innerHTML = '<div class="packing-search-hint">أدخل رقم الموديل لعرض جميع بطاقات الباكينج المرتبطة به وحالتها (مفتوح / مغلق).</div>';
      return;
    }
    var res = E.searchPackingCardsByModelNumber(ws.packingCards, enriched, q, reg);
    if (!res.ok || res.groups.length === 0) {
      box.innerHTML = '<div class="alert alert-danger" id="packingModelNotFoundMsg" style="margin:6px 0 0;font-size:0.8rem;">' + esc(res.notFoundMessage || ('الموديل رقم «' + q + '» غير موجود في بطاقات الباكينج.')) + '</div>';
      return;
    }
    box.innerHTML = res.groups.map(function (grp) {
      return '<div class="packing-search-group" data-search-model-group="' + esc(grp.shortCode) + '">' +
        '<div class="packing-search-group-head">' +
          '<strong>موديل: ' + esc(grp.shortCode) + ' — ' + esc(grp.modelName) + '</strong>' +
          '<span class="badge badge-muted">' + fmtInt(grp.cards.length) + ' باكينج</span>' +
        '</div>' +
        grp.cards.map(function (c) {
          var isClosed = c.status === 'closed';
          var stBadge = isClosed
            ? '<span class="badge badge-closed">مغلق</span>'
            : '<span class="badge badge-open">مفتوح</span>';
          var typeCls = c.templateType === 'kafaa' ? 'badge-kafaa' : 'badge-info';
          return '<div class="packing-search-card-row" data-search-card-id="' + esc(c.cardId) + '">' +
            '<div class="packing-search-card-meta">' +
              '<span class="badge ' + typeCls + '">' + esc(c.templateLabel) + '</span> ' +
              stBadge +
              '<span class="packing-search-pcs"> · الأصل: ' + fmtInt(c.rawActualPieces != null ? c.rawActualPieces : c.actualTotalPieces) + ' ق · <strong>TOTAL: ' + fmtInt(c.unifiedTotal != null ? c.unifiedTotal : c.actualTotalPieces) + '</strong></span>' +
            '</div>' +
            '<div class="inline-actions" style="margin-top:4px;">' +
              '<button type="button" class="btn btn-primary btn-sm" data-open-in-packing="' + esc(c.cardId) + '">فتح الكشف</button>' +
              (isClosed
                ? '<button type="button" class="btn btn-success btn-sm" data-reopen-card-id="' + esc(c.cardId) + '">إعادة فتح</button>'
                : '') +
            '</div>' +
          '</div>';
        }).join('') +
      '</div>';
    }).join('');
  }

  // تنبيه زيادة الإنتاج في الباكينج: يظهر مرة واحدة لكل لون، ويُسجَّل في قاعدة البيانات مع البطاقة،
  // ولا يُغلق الموديل تلقائيًا — الإغلاق يبقى يدويًا.
  var surplusShownThisSession = Object.create(null);
  var surplusStamped = Object.create(null);

  function buildSurplusWarningHtml(card, computed) {
    if (!card || !computed || card.status === 'closed') return '';
    var rows = (computed.rows || []).filter(function (r) { return r && Number(r.shortage) > 0; });
    if (!rows.length) return '';
    var warned = card.surplusWarnedColors || {};
    var shown = rows.filter(function (r) {
      var ck = String(r.color || '');
      if (!warned[ck]) return true;
      return !!surplusShownThisSession[card.cardId + '|' + ck];
    });
    if (!shown.length) return '';
    shown.forEach(function (r) {
      var ck = String(r.color || '');
      var sk = card.cardId + '|' + ck;
      surplusShownThisSession[sk] = true;
      if (warned[ck] || surplusStamped[sk]) return;
      surplusStamped[sk] = true;
      card.surplusWarnedColors = Object.assign({}, card.surplusWarnedColors || {});
      card.surplusWarnedColors[ck] = true;
      try { persistPackingCardToSupabase(card).then(function () {}, function () {}); } catch (e) {}
    });
    var lines = shown.map(function (r) {
      return '<div>اللون <strong>' + esc(r.color) + '</strong>: الإنتاج <strong>' + fmtInt(r.colorTotalPieces) + '</strong> مقابل المطلوب <strong>' + fmtInt(r.targetPieces) + '</strong> — فائض <strong>+' + fmtInt(r.shortage) + '</strong></div>';
    }).join('');
    return '<div class="alert alert-warn" id="packingSurplusWarnBanner">' +
      '<strong>تنبيه زيادة إنتاج:</strong> الإنتاج تعدّى العدد المطلوب في ' + fmtInt(shown.length) + ' لون. لا يُغلق الموديل تلقائيًا — الإغلاق بيدك.' +
      '<div style="margin-top:6px;font-size:13px;">' + lines + '</div></div>';
  }

  function renderPacking(targetPanelId) {
    var ws = getCurrentWs();
    var reg = buildRegistryForWorkspace(ws);
    var normReg = E.normalizeModelRegistry(reg);
    var enriched = getPackingOpsPulls();
    var discovered = E.discoverModelsFromPulls(enriched, reg);
    var standaloneQueue = E.discoverStandaloneKafaaQueue(enriched, reg);
    var unpreppedKafaa = standaloneQueue.filter(function (q) { return !q.hasManualCard; });

    var existingBaseByCode = Object.create(null);
    ws.packingCards.forEach(function (c) {
      if (c.templateType !== 'kafaa') existingBaseByCode[c.shortCode] = c;
    });
    if (!ws.activeCardId && ws.packingCards.length > 0) {
      ws.activeCardId = ws.packingCards[0].cardId;
    }

    // البحث أولًا: لا يظهر شيء في الباكينج قبل البحث برقم الموديل، والبطاقات المغلقة تنتقل إلى «الموديلات المغلقة» بكميات مصفّرة هنا
    STATE.packingSearchOpen = true;
    var packingQ = E.cleanSpaces(STATE.packingSearchQuery || '');
    var visibleCardIds = Object.create(null);
    if (packingQ) {
      var packRes = E.searchPackingCardsByModelNumber(ws.packingCards, enriched, packingQ, reg);
      (packRes.groups || []).forEach(function (g) { (g.cards || []).forEach(function (c) { if (c && c.cardId) visibleCardIds[c.cardId] = true; }); });
    }
    var visibleCards = ws.packingCards.filter(function (c) { return visibleCardIds[c.cardId] && c.status !== 'closed'; });
    var openCardsOnly = ws.packingCards.filter(function (c) { return c.status !== 'closed'; });
    var activeCard = ws.packingCards.find(function (c) { return c.cardId === ws.activeCardId; }) || null;
    var activeCardIsClosed = !!(activeCard && activeCard.status === 'closed');
    if (activeCard && !activeCardIsClosed && !visibleCardIds[activeCard.cardId]) activeCard = null;
    var computed = (activeCard && !activeCardIsClosed) ? E.computePackingCardState(activeCard, enriched, reg) : null;
    var allPackingSummary = E.aggregateAllPackingCardsTotal(openCardsOnly, enriched, reg);

    var globalSummaryHtml = packingDuplicatesBannerHtml() + (!packingQ ? '' :
      '<div class="card" id="packingGlobalTotalSummary" style="margin-bottom:14px;">' +
        '<div class="kpi-grid">' +
          '<div class="kpi-box info">' +
            '<div class="kpi-label">إجمالي كل الباكينجات (الكمية الأصلية)</div>' +
            '<div class="kpi-value num-emphasis" id="packingAllRawPieces">' + fmtInt(allPackingSummary.rawActualPieces) + '</div>' +
            '<div class="kpi-sub">عدد البطاقات: ' + fmtInt(allPackingSummary.cardsCount) + ' (قبل مضاعفة الترنج)</div>' +
          '</div>' +
          '<div class="kpi-box kpi-featured">' +
            '<div class="kpi-label">TOTAL الموحد لجميع الباكينج</div>' +
            '<div class="kpi-value num-emphasis" id="packingAllCardsUnifiedTotal">' + fmtInt(allPackingSummary.unifiedTotal) + '</div>' +
            '<div class="kpi-sub">ترنج (×2): <strong>' + fmtInt(allPackingSummary.byType.tranj.total) + '</strong> | تيشرت: <strong>' + fmtInt(allPackingSummary.byType.tshirt.total) + '</strong> | بنطلون: <strong>' + fmtInt(allPackingSummary.byType.pants.total) + '</strong> | كفاءة مستقلة: <strong>' + fmtInt(allPackingSummary.byType.kafaa.total) + '</strong></div>' +
          '</div>' +
          '<div class="kpi-box">' +
            '<div class="kpi-label">المستبعد من الباكينج (عينات / ديفوهات)</div>' +
            '<div class="kpi-value num-emphasis">' + fmtInt(allPackingSummary.excludedPieces) + '</div>' +
            '<div class="kpi-sub">محفوظ للعرض فقط ومحتسب في «سحب السيستم» و«إنتاج التشغيل»</div>' +
          '</div>' +
        '</div>' +
      '</div>');

    var searchPanelHtml = STATE.packingSearchOpen
      ? '<div class="packing-search-panel" id="packingModelSearchPanel">' +
          '<div class="packing-search-input-row">' +
            '<input id="packingModelSearchInput" type="text" value="' + esc(STATE.packingSearchQuery || '') + '" placeholder="أدخل رقم الموديل مثل: 9001 أو 9007..." />' +
            '<button type="button" id="runPackingModelSearchBtn" class="btn btn-primary btn-sm">بحث</button>' +
            '<button type="button" id="clearPackingModelSearchBtn" class="btn btn-secondary btn-sm">مسح</button>' +
          '</div>' +
          '<div id="packingModelSearchResults"></div>' +
        '</div>'
      : '';

    pruneSelGroup('packingCards', visibleCards.map(function (c) { return c.cardId; }));
    var selCardsCnt = getSelArr('packingCards').length;
    var allCardsChecked = visibleCards.length > 0 && visibleCards.every(function (c) { return isSelItem('packingCards', c.cardId); });

    var sidebarHtml = '<div class="packing-sidebar">' +
      '<button type="button" id="openCreateNewModelPackingBtn" class="btn btn-primary" style="width:100%;margin-bottom:10px;">+ إنشاء باكينج لموديل جديد</button>' +
      '<div class="packing-sidebar-head" id="packingSidebarHeader">' +
        '<h3 style="margin:0;">بطاقات الباكينج (' + (packingQ ? (fmtInt(visibleCards.length) + ' من ' + fmtInt(openCardsOnly.length)) : fmtInt(openCardsOnly.length)) + ')</h3>' +
        '<button type="button" id="togglePackingModelSearchBtn" class="btn ' + (STATE.packingSearchOpen ? 'btn-primary' : 'btn-outline') + ' btn-sm">البحث عن موديل</button>' +
      '</div>' +
      (visibleCards.length > 0
        ? '<div class="packing-sidebar-batch">' +
            '<label class="sel-all-lbl"><input type="checkbox" id="selectAllPackingCardsCb"' + (allCardsChecked ? ' checked' : '') + ' /> تحديد الكل (' + fmtInt(visibleCards.length) + ')</label>' +
            '<div class="inline-actions" style="margin-top:4px;">' +
              '<button type="button" id="deleteSelectedPackingCardsBtn" class="btn btn-danger btn-sm"' + (selCardsCnt === 0 ? ' disabled' : '') + '>حذف المحدد (' + fmtInt(selCardsCnt) + ')</button>' +
              '<button type="button" id="clearAllPackingCardsBtn" class="btn btn-outline btn-danger-outline btn-sm">مسح كل البطاقات</button>' +
            '</div>' +
          '</div>'
        : '') +
      searchPanelHtml +
      (visibleCards.length === 0
        ? '<div class="packing-search-hint" id="packingNoSearchHint">' + (packingQ ? 'لا توجد بطاقات باكينج مفتوحة لهذا الرقم. البطاقات المغلقة تجدها في «الموديلات المغلقة».' : 'ابحث برقم الموديل لعرض بطاقات الباكينج.') + '</div>'
        : '') +
      visibleCards.map(function (c) {
        var st = E.computePackingCardState(c, enriched, reg);
        var actCls = activeCard && activeCard.cardId === c.cardId ? ' active' : '';
        var stBadge = c.status === 'closed'
          ? '<span class="badge badge-closed">مغلق</span>'
          : '<span class="badge badge-open">مفتوح</span>';
        var typeLbl = E.getTemplateLabel(c.templateType);
        var typeCls = c.templateType === 'kafaa' ? 'badge-kafaa' : 'badge-muted';
        var extBadge = c.isManualExternalCard ? ' <span class="badge badge-external">محوّل/جديد يدويًا</span>' : '';
        var isChkCard = isSelItem('packingCards', c.cardId);
        return '<div class="packing-card-pill-wrap">' +
          '<input type="checkbox" class="row-select-cb packing-card-cb" data-sel-group="packingCards" value="' + esc(c.cardId) + '"' + (isChkCard ? ' checked' : '') + ' aria-label="تحديد باكينج ' + esc(c.shortCode) + '" />' +
          '<button type="button" class="model-pill' + actCls + '" data-select-card="' + esc(c.cardId) + '">' +
            '<div class="model-pill-top"><span>م: ' + esc(c.shortCode) + ' — ' + esc(c.modelName) + '</span>' + stBadge + '</div>' +
            '<div class="model-pill-sub"><span class="badge ' + typeCls + '">' + esc(typeLbl) + '</span>' + extBadge + ' · الأصل: ' + fmtInt(st.totals.rawActualPieces) + ' · <strong>TOTAL: ' + fmtInt(st.totals.unifiedTotal) + '</strong></div>' +
          '</button>' +
        '</div>';
      }).join('') +
      '<hr class="divider" />' +
      '<div class="kafaa-queue-box" id="standaloneKafaaQueueBox">' +
        '<h4 style="margin:0 0 6px;">باكينج الكفاءة (كفاءة مستقلة — تجهيز يدوي)</h4>' +
        '<div style="font-size:0.76rem;color:var(--muted);margin-bottom:6px;">الحركات غير الموجودة في «نواقص الموديلات» أو «موديلات مكتملة» لا يُنشأ لها باكينج تلقائيًا.</div>' +
        (unpreppedKafaa.length === 0
          ? '<div style="font-size:0.78rem;color:var(--muted);">لا توجد حركات كفاءة مستقلة بانتظار التجهيز حاليًا.</div>'
          : unpreppedKafaa.map(function (q) {
              return '<div class="model-pill" data-standalone-kafaa-code="' + esc(q.shortCode) + '">' +
                '<div class="model-pill-top"><span>م: ' + esc(q.shortCode) + '</span><button type="button" class="btn btn-primary btn-sm" data-create-kafaa-card="' + esc(q.shortCode) + '">+ تجهيز باكينج كفاءة يدويًا</button></div>' +
                '<div class="model-pill-sub">' + esc(q.modelName) + ' · كفاءة مستقلة: <strong>' + fmtInt(q.totalPieces) + ' ق</strong> | <strong>TOTAL: ' + fmtInt(q.totalUnified != null ? q.totalUnified : q.totalPieces) + '</strong> (' + q.colors.map(esc).join('، ') + ')</div>' +
              '</div>';
            }).join('')) +
        '<div class="kafaa-manual-form">' +
          '<input id="manualKafaaShortCodeInput" type="text" placeholder="تجهيز يدوي برقم الموديل..." />' +
          '<button type="button" id="createManualKafaaBtn" class="btn btn-outline btn-sm">+ تجهيز كفاءة</button>' +
        '</div>' +
        '<div id="manualKafaaError" class="alert alert-danger" hidden style="margin-top:6px;margin-bottom:0;font-size:0.76rem;"></div>' +
      '</div>' +
      '<hr class="divider" />' +
      '<div style="font-size:0.76rem;margin-bottom:8px;">' +
        '<strong>فحص الموديلات الأساسية للكفاءة:</strong><br>' +
        '• نواقص الموديلات (' + normReg.shortageCodes.length + '): <span class="mono">' + esc(normReg.shortageCodes.slice(0, 8).join(', ') || '—') + (normReg.shortageCodes.length > 8 ? '...' : '') + '</span><br>' +
        '• موديلات مكتملة (' + normReg.completedCodes.length + '): <span class="mono">' + esc(normReg.completedCodes.join(', ') || '—') + '</span>' +
        '<div style="margin-top:8px;"><button type="button" id="openModelRegistryModalBtn" class="btn btn-outline btn-sm" style="width:100%;">إدارة صور الموديلات (نواقص / مكتملة)</button></div>' +
      '</div>' +
      '<hr class="divider" />' +
      '<h4>موديلات أساسية أخرى في «سحب السيستم»</h4>' +
      discovered.filter(function (m) { return !m.isStandaloneKafaaOnly && !existingBaseByCode[m.shortCode]; }).map(function (m) {
        return '<div class="model-pill">' +
          '<div class="model-pill-top"><span>م: ' + esc(m.shortCode) + '</span><button type="button" class="btn btn-primary btn-sm" data-create-card="' + esc(m.shortCode) + '">+ فتح باكينج</button></div>' +
          '<div class="model-pill-sub">' + esc(m.primaryModelName) + ' · ' + esc(m.templateLabel) + ' (' + fmtInt(m.packingEligiblePieces) + ')</div>' +
        '</div>';
      }).join('') +
    '</div>';

    var sheetHtml = '<div class="card"><p>' + (activeCardIsClosed
      ? 'هذا الباكينج <strong>مغلق</strong>: صُفّرت كمياته هنا وانتقل إلى «الموديلات المغلقة». <button type="button" class="btn btn-primary btn-sm" data-goto-tab="closed" id="gotoClosedFromPacking">فتح الموديلات المغلقة</button>'
      : 'ابحث برقم الموديل ثم اختر بطاقة الباكينج من القائمة الجانبية.') + '</p></div>';
    var surplusWarnHtml = '';
    if (activeCard && computed) {
      surplusWarnHtml = buildSurplusWarningHtml(activeCard, computed);
      var isClosed = activeCard.status === 'closed';
      var isAdmin = STATE.user.role === 'admin';
      var isTranj = activeCard.templateType === 'tranj';
      var kpis = computed.kpisOptionB;
      var excl = computed.excludedFromPacking;

      var pendingAlert = '';
      if (computed.pendingDuringClosureCount > 0) {
        var pendIds = computed.pendingDuringClosureRecords.map(function (r) { return r.id; }).join(',');
        pendingAlert = '<div class="alert alert-warn" id="pendingClosureBanner">' +
          '<strong>تنبيه حركات أثناء فترة الإغلاق:</strong> توجد <strong>' + computed.pendingDuringClosureCount + '</strong> حركة مطابقة للموديل ' + esc(activeCard.shortCode) + ' وصلت بينما كان الباكينج مغلقًا ولم تدخل الحساب التراكمي.' +
          (!isClosed
            ? ' <button type="button" class="btn btn-success btn-sm" data-resolve-pending="include" data-pending-ids="' + esc(pendIds) + '">ضمّ الحركات المعلقة للتراكمي</button>' +
              ' <button type="button" class="btn btn-secondary btn-sm" data-resolve-pending="ignore" data-pending-ids="' + esc(pendIds) + '">تجاهلها نهائيًا</button>'
            : ' (أعِد فتح الباكينج للبت في ضمها أو تجاهلها).') +
        '</div>';
      }

      var fullTranjNoteHtml = computed.auditNotes.length > 0
        ? '<div class="alert alert-info"><strong>تطبيق قاعدة الترنج الكامل:</strong><br>' + computed.auditNotes.map(esc).join('<br>') + '</div>'
        : '';

      var ratioWarnHtml = !computed.hasValidRatio
        ? '<div class="alert alert-danger" id="invalidRatioWarnBanner"><strong>تنبيه رشيو:</strong> قيمة «الرشيو» غير محددة أو غير صالحة. أدخل قيمة رقمية موجبة (&gt; 0) لحساب قطع الثري والإجماليات بدقة (لا يتم استخدام قيمة بديلة بصمت).</div>'
        : (computed.rows.some(function (r) { return r.ratioMismatches.length > 0; })
            ? '<div class="alert alert-warn"><strong>ملاحظة رشيو:</strong> قيمة «الرشيو» الحالية في الباكينج (' + computed.ratio + ') تختلف عن «عدد القطع بالثري» المسجلة في سحب السيستم لبعض الصفوف.</div>'
            : '');

      var excludedHtml = '<div class="alert alert-ok" id="excludedSummaryBox">' +
        '<strong>خارج الباكينج (تُضاف للإنتاج الكلي في «إنتاج التشغيل» فقط):</strong> ' +
        'عينات: <strong id="exclSamples">' + fmtInt(excl.samplesPieces) + '</strong> | ' +
        'ديفوهات مكسر: <strong id="exclDefectBroken">' + fmtInt(excl.defectBrokenPieces) + '</strong> | ' +
        'ديفوهات درجة: <strong id="exclDefectGrade">' + fmtInt(excl.defectGradePieces) + '</strong> ' +
        '(إجمالي المستبعد: <strong>' + fmtInt(excl.totalExcludedPieces) + '</strong> قطعة).' +
      '</div>';

      // شريط التحكم اليدوي الكامل للباكينج المحدد فقط
      var manualInfo = computed.manualEditsInfo || { hasAnyManualEdits: false, manualItems: [], manualLog: [] };
      var manualControlsHtml =
        '<div class="manual-controls-bar" id="manualPackingControlsBar">' +
          '<div>' +
            '<strong>التحكم اليدوي الكامل في هذا الباكينج فقط:</strong> ' +
            (manualInfo.hasAnyManualEdits
              ? '<span class="badge badge-manual" id="manualEditsActiveBadge">تحتوي على تعديلات يدوية محفوظة (معزولة ومحمية من الاستبدال عند الترحيل)</span>'
              : '<span class="badge badge-muted">يمكنك إضافة بنود أو تعديل أي كمية/لون/تصنيف/تفاصيل أو الحذف بحرية دون المساس بسحب السيستم أو غيره</span>') +
          '</div>' +
          '<div class="inline-actions" style="margin-top:0;">' +
            '<button type="button" id="openAddManualItemBtn" class="btn btn-primary btn-sm">+ إضافة بند جديد للباكينج</button>' +
          '</div>' +
        '</div>';

      // ملخص TOTAL للبطاقة النشطة ومراحلها (ثري / مكسر / كفاءة / درجة)
      var cardBrokenTotal = isTranj
        ? (computed.totals.brokenTranjPiecesSum + computed.totals.brokenPantsSum + computed.totals.brokenShirtSum)
        : computed.totals.brokenSingleSum;
      var cardKafaaTotal = isTranj
        ? (computed.totals.kafaaPantsSum + computed.totals.kafaaShirtSum)
        : computed.totals.kafaaSingleSum;
      var cardGradeTotal = isTranj
        ? (computed.totals.gradePantsSum + computed.totals.gradeShirtSum)
        : computed.totals.gradeSingleSum;

      var cardTotalSummaryHtml =
        '<div class="kpi-grid" id="packingCardTotalKpis" style="margin:12px 0;">' +
          '<div class="kpi-box info">' +
            '<div class="kpi-label">الكمية الأصلية لهذا الباكينج</div>' +
            '<div class="kpi-value num-emphasis" id="packingCardRawTotal">' + fmtInt(computed.totals.rawActualPieces) + '</div>' +
            '<div class="kpi-sub">ثري أصل: ' + fmtInt(computed.totals.theriRawPiecesSum) + ' | مكسر: ' + fmtInt(isTranj ? (computed.totals.brokenTranjUnitsSum + computed.totals.brokenPantsSum + computed.totals.brokenShirtSum) : computed.totals.brokenSingleSum) + '</div>' +
          '</div>' +
          '<div class="kpi-box kpi-featured">' +
            '<div class="kpi-label">TOTAL (هذا الباكينج)</div>' +
            '<div class="kpi-value num-emphasis" id="packingCardUnifiedTotal">' + fmtInt(computed.totals.unifiedTotal) + '</div>' +
            '<div class="kpi-sub">' + (isTranj ? 'ترنج كامل ×2 + قطع مفردة ×1 (دون مضاعفة مزدوجة)' : E.getTemplateLabel(activeCard.templateType) + ' ×1 لكل قطعة') + '</div>' +
          '</div>' +
          '<div class="kpi-box ok">' +
            '<div class="kpi-label">TOTAL حسب المرحلة بالباكينج</div>' +
            '<div class="kpi-value" style="font-size:0.95rem;">ثري: ' + fmtInt(computed.totals.theriPiecesSum) + ' | مكسر: ' + fmtInt(cardBrokenTotal) + '</div>' +
            '<div class="kpi-sub">كفاءة: <strong>' + fmtInt(cardKafaaTotal) + '</strong> | درجة: <strong>' + fmtInt(cardGradeTotal) + '</strong></div>' +
          '</div>' +
        '</div>';

      // جدول الألوان الرئيسي (بدون مقاسات نهائيًا!)
      pruneSelGroup('packingColors', computed.rows.map(function (r) { return r.color; }));
      var selColorsCnt = getSelArr('packingColors').length;
      var allColorsChecked = computed.rows.length > 0 && computed.rows.every(function (r) { return isSelItem('packingColors', r.color); });
      var colorBatchBarHtml =
        '<div class="batch-delete-bar">' +
          '<label class="sel-all-lbl"><input type="checkbox" id="selectAllPackingColorsCb"' + (allColorsChecked ? ' checked' : '') + (computed.rows.length === 0 ? ' disabled' : '') + ' /> تحديد كل الألوان (' + fmtInt(computed.rows.length) + ')</label>' +
          '<span class="badge badge-muted">المحدد: ' + fmtInt(selColorsCnt) + '</span>' +
          '<button type="button" id="deleteSelectedPackingColorsBtn" class="btn btn-danger btn-sm"' + (selColorsCnt === 0 ? ' disabled' : '') + '>حذف الصفوف المحددة (' + fmtInt(selColorsCnt) + ')</button>' +
          '<button type="button" id="clearAllPackingColorsBtn" class="btn btn-outline btn-danger-outline btn-sm"' + (computed.rows.length === 0 ? ' disabled' : '') + '>مسح جميع صفوف الألوان</button>' +
        '</div>';

      var matrixTableHtml = '';
      if (isTranj) {
        matrixTableHtml = colorBatchBarHtml +
          '<div class="table-scroll"><table class="data-table packing-matrix">' +
          '<thead>' +
            '<tr><th rowspan="2" class="sel-col">اختيار</th><th rowspan="2">اللون</th><th rowspan="2">العدد المطلوب<br><small>(ترنج)</small></th><th rowspan="2">إنتاج ثري (أثرية)</th><th rowspan="2">قطع ثري (TOTAL)</th>' +
            '<th colspan="3">مكسر</th><th colspan="2">كفاءة</th><th colspan="2">درجة</th>' +
            '<th rowspan="2">الكمية الأصلية</th><th rowspan="2">TOTAL</th><th rowspan="2">النواقص</th><th rowspan="2">النسبة (الخيار A)</th><th rowspan="2">تعديل يدوي</th></tr>' +
            '<tr><th>ترنج</th><th>بنطلون</th><th>تيشرت</th><th>بنطلون</th><th>تيشرت</th><th>بنطلون</th><th>تيشرت</th></tr>' +
          '</thead><tbody>' +
          computed.rows.map(function (r) {
            var shCls = diffClass(r.shortage);
            var badges = [];
            if (r.fullTranjTreatedAsBrokenCount > 0) badges.push('<span class="badge badge-info">شمل ' + r.fullTranjTreatedAsBrokenCount + ' ترنج كفاءة/درجة ← مكسر</span>');
            if (r.hasRemnantTheri) badges.push('<span class="badge badge-warn">يشمل بواقي</span>');
            if (r.hasManualEdits) badges.push('<span class="badge badge-manual">تعديل يدوي</span>');
            var isChkClr = isSelItem('packingColors', r.color);
            return '<tr data-packing-color-row="' + esc(r.color) + '">' +
              '<td class="col-cyan"><strong>' + esc(r.color) + '</strong>' + (badges.length ? '<br>' + badges.join(' ') : '') + '</td>' +
              '<td class="col-cyan"><input type="number" min="0" step="1" class="target-input" data-color-target="' + esc(r.color) + '" value="' + r.targetUnits + '" /></td>' +
              '<td>' + fmtInt(r.theriPacks) + '<br><small class="muted-sub">أصل: ' + fmtInt(r.theriRawPieces) + '</small></td>' +
              '<td class="col-cyan"><strong>' + fmtInt(r.theriPieces) + '</strong></td>' +
              '<td>' + fmtInt(r.brokenTranj) + '</td>' +
              '<td>' + fmtInt(r.brokenPants) + '</td>' +
              '<td>' + fmtInt(r.brokenShirt) + '</td>' +
              '<td>' + fmtInt(r.kafaaPants) + '</td>' +
              '<td>' + fmtInt(r.kafaaShirt) + '</td>' +
              '<td>' + fmtInt(r.gradePants) + '</td>' +
              '<td>' + fmtInt(r.gradeShirt) + '</td>' +
              '<td>' + fmtInt(r.rawColorPieces) + '</td>' +
              '<td class="col-after-tranj"><strong>' + fmtInt(r.colorTotalUnified) + '</strong></td>' +
              '<td class="' + shCls + '">' + fmtSignedDiff(r.shortage) + '</td>' +
              '<td><strong>' + fmtPct(r.colorPctOptionA) + '</strong></td>' +
              '<td class="row-actions-cell">' +
                '<button type="button" class="btn btn-outline btn-sm" data-edit-packing-row="' + esc(r.color) + '">تعديل</button> ' +
                '<button type="button" class="btn btn-danger btn-sm" data-delete-packing-row="' + esc(r.color) + '">حذف</button>' +
              '</td>' +
            '</tr>';
          }).join('') +
          '</tbody><tfoot><tr>' +
            '<td>—</td>' +
            '<td>المجموع (' + computed.totals.colorsCount + ' ألوان)</td>' +
            '<td>' + fmtInt(computed.totals.targetUnitsSum) + ' ترنج<br><small>(' + fmtInt(computed.totals.targetPiecesSum) + ' قطعة)</small></td>' +
            '<td>' + fmtInt(computed.totals.theriPacksSum) + ' (أصل: ' + fmtInt(computed.totals.theriRawPiecesSum) + ')</td>' +
            '<td>' + fmtInt(computed.totals.theriPiecesSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.brokenTranjPiecesSum) + ' ق (' + fmtInt(computed.totals.brokenTranjUnitsSum) + ' ترنج)</td>' +
            '<td>' + fmtInt(computed.totals.brokenPantsSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.brokenShirtSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.kafaaPantsSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.kafaaShirtSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.gradePantsSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.gradeShirtSum) + '</td>' +
            '<td id="packingRawActualTotal">' + fmtInt(computed.totals.rawActualPieces) + '</td>' +
            '<td id="packingTotalActual">' + fmtInt(computed.totals.actualTotalPieces) + '</td>' +
            '<td id="packingShortageSumCell" class="' + diffClass(computed.totals.shortageSum) + '">' + fmtSignedDiff(computed.totals.shortageSum) + '</td>' +
            '<td>' + fmtPct(kpis.modelClosingPct) + '</td>' +
            '<td>—</td>' +
          '</tr></tfoot></table></div>';

        // الجدول السفلي لتفصيل النواقص (بنطلون / تيشرت)
        matrixTableHtml += '<h4 style="margin:14px 0 6px;">تفصيل النواقص حسب القطعة (بنطلون / تيشرت) — معادلة Excel المعتمدة</h4>' +
          '<div class="table-scroll" style="max-width:520px;"><table class="data-table packing-matrix">' +
          '<thead><tr><th>اللون</th><th>نواقص بنطلون</th><th>نواقص تيشرت</th></tr></thead><tbody>' +
          computed.rows.map(function (r) {
            return '<tr><td class="col-cyan">' + esc(r.color) + '</td>' +
              '<td class="' + diffClass(r.pantsDiff) + '">' + fmtSignedDiff(r.pantsDiff) + '</td>' +
              '<td class="' + diffClass(r.shirtDiff) + '">' + fmtSignedDiff(r.shirtDiff) + '</td></tr>';
          }).join('') +
          '</tbody><tfoot><tr><td>المجموع (' + computed.totals.colorsCount + ')</td><td id="packingPantsDiffSumCell" class="' + diffClass(computed.totals.pantsDiffSum) + '">' +
            fmtSignedDiff(computed.totals.pantsDiffSum) + '</td><td id="packingShirtDiffSumCell" class="' + diffClass(computed.totals.shirtDiffSum) + '">' +
            fmtSignedDiff(computed.totals.shirtDiffSum) + '</td></tr></tfoot></table></div>';
      } else {
        // باكينج تيشرت أو بنطلون أو الكفاءة (قطعة واحدة ×1)
        matrixTableHtml = colorBatchBarHtml +
          '<div class="table-scroll"><table class="data-table packing-matrix">' +
          '<thead><tr>' +
            '<th class="sel-col">اختيار</th><th>اللون</th><th>العدد المطلوب</th><th>إنتاج ثري</th><th>قطع ثري</th><th>مكسر</th><th>كفاءة</th><th>درجة</th><th>الكمية الأصلية</th><th>TOTAL</th><th>النواقص</th><th>النسبة (الخيار A)</th><th>تعديل يدوي</th>' +
          '</tr></thead><tbody>' +
          computed.rows.map(function (r) {
            var shCls = diffClass(r.shortage);
            var badgeM = r.hasManualEdits ? '<br><span class="badge badge-manual">تعديل يدوي</span>' : '';
            var isChkClrS = isSelItem('packingColors', r.color);
            return '<tr data-packing-color-row="' + esc(r.color) + '">' +
              '<td class="col-cyan"><strong>' + esc(r.color) + '</strong>' + badgeM + '</td>' +
              '<td class="col-cyan"><input type="number" min="0" step="1" class="target-input" data-color-target="' + esc(r.color) + '" value="' + r.targetUnits + '" /></td>' +
              '<td>' + fmtInt(r.theriPacks) + '</td>' +
              '<td class="col-cyan">' + fmtInt(r.theriPieces) + '</td>' +
              '<td>' + fmtInt(r.broken) + '</td>' +
              '<td>' + fmtInt(r.kafaa) + '</td>' +
              '<td>' + fmtInt(r.grade) + '</td>' +
              '<td>' + fmtInt(r.rawColorPieces) + '</td>' +
              '<td class="col-after-tranj"><strong>' + fmtInt(r.colorTotalUnified) + '</strong></td>' +
              '<td class="' + shCls + '">' + fmtSignedDiff(r.shortage) + '</td>' +
              '<td><strong>' + fmtPct(r.colorPctOptionA) + '</strong></td>' +
              '<td class="row-actions-cell">' +
                '<button type="button" class="btn btn-outline btn-sm" data-edit-packing-row="' + esc(r.color) + '">تعديل</button> ' +
                '<button type="button" class="btn btn-danger btn-sm" data-delete-packing-row="' + esc(r.color) + '">حذف</button>' +
              '</td>' +
            '</tr>';
          }).join('') +
          '</tbody><tfoot><tr>' +
            '<td>—</td>' +
            '<td>المجموع (' + computed.totals.colorsCount + ')</td>' +
            '<td>' + fmtInt(computed.totals.targetUnitsSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.theriPacksSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.theriPiecesSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.brokenSingleSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.kafaaSingleSum) + '</td>' +
            '<td>' + fmtInt(computed.totals.gradeSingleSum) + '</td>' +
            '<td id="packingRawActualTotal">' + fmtInt(computed.totals.rawActualPieces) + '</td>' +
            '<td id="packingTotalActual">' + fmtInt(computed.totals.actualTotalPieces) + '</td>' +
            '<td id="packingShortageSumCell" class="' + diffClass(computed.totals.shortageSum) + '">' + fmtSignedDiff(computed.totals.shortageSum) + '</td>' +
            '<td>' + fmtPct(kpis.modelClosingPct) + '</td>' +
            '<td>—</td>' +
          '</tr></tfoot></table></div>';
      }

      // جدول البنود المضافة والتعديلات اليدوية الخاصة بهذه البطاقة فقط
      pruneSelGroup('packingManualItems', manualInfo.manualItems.map(function (mi) { return mi.id; }));
      var selManualCnt = getSelArr('packingManualItems').length;
      var allManualChecked = manualInfo.manualItems.length > 0 && manualInfo.manualItems.every(function (mi) { return isSelItem('packingManualItems', mi.id); });
      var manualSectionHtml = '';
      if (manualInfo.manualItems.length > 0) {
        var catLblMap = { theri: 'ثري (أثرية)', broken: 'مكسر', kafaa: 'كفاءة', grade: 'درجة' };
        var roleLblMap = { tranj_full: 'ترنج كامل', tranj_pants: 'بنطلون ترنج', tranj_shirt: 'تيشرت ترنج', single: 'قطعة مفردة' };
        manualSectionHtml = '<div class="card" id="manualItemsPanel" style="margin-top:14px;">' +
          '<div class="card-header">' +
            '<h3>البنود اليدوية المحفوظة في هذا الباكينج (' + manualInfo.manualItems.length + ' بند)</h3>' +
            (manualInfo.manualItems.length > 0
              ? '<div class="inline-actions" style="margin-top:0;">' +
                  '<button type="button" id="deleteSelectedManualItemsBtn" class="btn btn-danger btn-sm"' + (selManualCnt === 0 ? ' disabled' : '') + '>حذف البنود المحددة (' + fmtInt(selManualCnt) + ')</button>' +
                  '<button type="button" id="clearAllManualItemsBtn" class="btn btn-outline btn-danger-outline btn-sm">مسح كل البنود اليدوية</button>' +
                '</div>'
              : '') +
          '</div>' +
          (manualInfo.manualItems.length === 0
            ? ''
            : '<div class="table-scroll" style="margin-bottom:10px;"><table class="data-table"><thead><tr><th class="sel-col"><input type="checkbox" id="selectAllManualItemsCb"' + (allManualChecked ? ' checked' : '') + ' title="تحديد الكل" /></th><th>اللون</th><th>التصنيف</th><th>نوع القطعة</th><th>الكمية / العدد</th><th>TOTAL</th><th>ملاحظة</th><th>المستخدم والتاريخ</th><th>إجراء</th></tr></thead><tbody>' +
              manualInfo.manualItems.map(function (mi) {
                var miTotal = mi.categoryKey === 'theri'
                  ? ((Number(mi.qty) || 0) * computed.ratio)
                  : (Number(mi.qty) || 0);
                var isChkMI = isSelItem('packingManualItems', mi.id);
                return '<tr data-manual-item-row="' + esc(mi.id) + '">' +
                  '<td><strong>' + esc(mi.color) + '</strong></td>' +
                  '<td><span class="badge badge-manual">' + esc(catLblMap[mi.categoryKey] || mi.categoryKey) + '</span></td>' +
                  '<td>' + esc(roleLblMap[mi.pieceRole] || mi.pieceRole) + '</td>' +
                  '<td><strong>' + fmtInt(mi.qty) + '</strong></td>' +
                  '<td class="col-after-tranj"><strong>' + fmtInt(miTotal) + '</strong></td>' +
                  '<td>' + esc(mi.note || '—') + '</td>' +
                  '<td>' + esc(mi.updatedBy || '—') + '<br><small class="mono">' + fmtDateTimeLocal(mi.updatedAt) + '</small></td>' +
                  '<td class="row-actions-cell">' +
                    '<button type="button" class="btn btn-outline btn-sm" data-edit-manual-item="' + esc(mi.id) + '">تعديل البند</button> ' +
                    '<button type="button" class="btn btn-danger btn-sm" data-delete-manual-item="' + esc(mi.id) + '">حذف البند</button>' +
                  '</td>' +
                '</tr>';
              }).join('') +
            '</tbody></table></div>') +
        '</div>';
      }

      // مقارنة معادلة نسبة المكسر في الترنج
      var compareBox = '';
      if (computed.comparisonOriginalExcel) {
        var cmp = computed.comparisonOriginalExcel;
        compareBox = '<div class="formula-compare-box">' +
          '<div class="compare-card" style="border-color:#646464;background:#f4f4f4;"><strong>المعادلة المعتمدة لنسبة المكسر (الخيار B على الإنتاج الفعلي):</strong>' +
            fmtPct(kpis.brokenPct) + ' <span class="mono">(' + cmp.trueBrokenPiecesCount + ' ÷ ' + computed.totals.actualTotalPieces + ')</span><br>' +
            '<small>وعلى مقام المستهدف لتقييم الفرق: ' + fmtPct(cmp.brokenPctCorrectedOnTarget) + ' (' + cmp.trueBrokenPiecesCount + ' ÷ ' + (cmp.targetPiecesDenominator || 0) + ')</small>' +
          '</div>' +
          '<div class="compare-card" style="border-color:#f59e0b;background:#fffbeb;"><strong>المعادلة الأصلية في Excel (محتفظ بها للمقارنة):</strong>' +
            fmtPct(cmp.brokenPctOriginalExcelFormula) + ' <span class="mono">((H25+J25+G25*2) ÷ C25 ÷ 2 = ' + cmp.buggyBrokenPiecesCount + ' ÷ ' + (cmp.targetPiecesDenominator || 0) + ')</span><br>' +
            '<small>ملاحظة: المعادلة الأصلية تضرب G25 في 2 مرة ثانية رغم أنها مضروبة مسبقًا في صف المجموع.</small>' +
          '</div>' +
        '</div>';
      }

      // سجل الفتح والإغلاق
      var logRows = activeCard.lockLog || [];
      var lockLogItems = logRows.map(function (lg, origIdx) {
        return {
          raw: lg,
          key: (lg && lg.id) ? String(lg.id) : ('idx-' + origIdx),
          displayNo: origIdx + 1
        };
      }).reverse();
      pruneSelGroup('packingLockLogs', lockLogItems.map(function (x) { return x.key; }));
      var selLockLogsCnt = getSelArr('packingLockLogs').length;
      var allLockLogsChecked = lockLogItems.length > 0 && lockLogItems.every(function (x) { return isSelItem('packingLockLogs', x.key); });


      sheetHtml = '<div class="packing-sheet" data-active-card-id="' + esc(activeCard.cardId) + '">' +
        '<div class="packing-title-bar">' +
          '<img src="./operations-assets/logo-ht.jpeg" alt="HT" />' +
          '<div style="text-align:center;"><h2>Packing List</h2><span class="badge ' + (isClosed ? 'badge-closed' : 'badge-open') + '" id="cardStatusBadge">' +
            (isClosed ? 'مغلقة — توقف التجميع التلقائي' : 'تحت التشغيل — تجميع تلقائي نشط من سحب السيستم') +
          '</span></div>' +
          '<img src="./operations-assets/logo-italiano.png" alt="ITALIANO" />' +
        '</div>' +

        '<div class="inline-actions" style="justify-content:space-between;margin-bottom:12px;">' +
          '<div class="inline-actions">' +
            '<button type="button" id="saveCardBtn" class="btn btn-success" data-save-card-id="' + esc(activeCard.cardId) + '">حفظ</button>' +
            '<button type="button" id="exportCardExcelBtn" class="btn btn-outline" data-export-card-id="' + esc(activeCard.cardId) + '">تصدير Excel</button>' +
            '<button type="button" id="exportCardPdfBtn" class="btn btn-outline" data-pdf-card-id="' + esc(activeCard.cardId) + '">تصدير PDF</button>' +
            '<button type="button" id="printPackingCardBtn" class="btn btn-primary" data-print-card-id="' + esc(activeCard.cardId) + '">طباعة الباكينج</button>' +
            (isClosed
              ? '<button type="button" id="reopenCardBtn" class="btn btn-success">إعادة فتح الباكينج (استكمال التجميع دون تصفير)</button>'
              : '<button type="button" id="closeCardBtn" class="btn btn-danger">إغلاق الباكينج (تجميد الأرقام وإيقاف التجميع)</button>') +
            '<button type="button" id="deletePackingCardBtn" class="btn btn-outline btn-danger-outline" data-delete-card-id="' + esc(activeCard.cardId) + '">حذف الباكينج</button>' +
          '</div>' +
          '<div style="font-size:0.8rem;color:var(--muted);">' +
            (activeCard.lastClosedAt ? 'آخر إغلاق: <strong>' + fmtDateTimeLocal(activeCard.lastClosedAt) + '</strong> بواسطة <strong>' + esc(activeCard.lastClosedBy) + '</strong>' : '') +
            (activeCard.lastReopenedAt ? ' | آخر إعادة فتح: <strong>' + fmtDateTimeLocal(activeCard.lastReopenedAt) + '</strong> بواسطة <strong>' + esc(activeCard.lastReopenedBy) + '</strong>' : '') +
          '</div>' +
        '</div>' +

        (isClosed
          ? '<div class="alert alert-danger" id="cardClosedPersistentAlert">' +
              '<strong>إنذار: هذا الباكينج مغلق حاليًا ولا يستقبل تجميعًا تلقائيًا</strong><br>' +
              'رقم الموديل: <strong>' + esc(activeCard.shortCode) + '</strong> | اسم الموديل: <strong>' + esc(activeCard.modelName) + '</strong> | ' +
              'نوع الباكينج: <strong>' + esc(E.getTemplateLabel(activeCard.templateType)) + '</strong> | ' +
              'تاريخ ووقت الإغلاق: <strong class="mono">' + fmtDateTimeLocal(activeCard.lastClosedAt) + '</strong> | ' +
              'المستخدم المنفذ للإغلاق: <strong>' + esc(activeCard.lastClosedBy || '—') + '</strong>' +
            '</div>'
          : '') +

        (activeCard.templateType === 'kafaa'
          ? '<div class="alert alert-info" id="standaloneKafaaBanner"><strong>باكينج الكفاءة المستقلة:</strong> مخصص لحركات الكفاءة غير الموجودة في «نواقص الموديلات» أو «موديلات مكتملة»، ومُجهّز يدويًا دون خلط مع الكفاءة التابعة للموديلات الأساسية.</div>'
          : '') +

        (activeCard.isManualExternalCard
          ? '<div class="alert alert-info" id="manualExternalCardBanner"><strong>بطاقة باكينج لموديل جديد / محوّل من مصنع آخر:</strong> تم إنشاؤها يدويًا دون اشتراط تسجيلها في «نواقص الموديلات» أو «موديلات مكتملة»، وهي معزولة تمامًا عن الكفاءة المستقلة والكفاءة التابعة.</div>'
          : '') +

        pendingAlert + ratioWarnHtml + fullTranjNoteHtml +

        '<div class="packing-meta-grid">' +
          '<table class="packing-kv"><tbody>' +
            '<tr><th>المصنع</th><td><input type="text" data-card-meta="factory" value="' + esc(activeCard.factory) + '" /></td></tr>' +
            '<tr><th>البراند</th><td><input type="text" data-card-meta="brand" value="' + esc(activeCard.brand) + '" /></td></tr>' +
            '<tr><th>رقم التشغيلة</th><td><input type="text" data-card-meta="runNumber" placeholder="غير محدد في سحب السيستم" value="' + esc(activeCard.runNumber) + '" /></td></tr>' +
            '<tr><th>الرقم المختصر / اسم الموديل</th><td><div style="display:flex;gap:6px;align-items:center;"><strong>' + esc(activeCard.shortCode) + '</strong><input type="text" data-card-meta="modelName" value="' + esc(activeCard.modelName) + '" /></div></td></tr>' +
            '<tr><th>نوع الباكينج</th><td><span class="badge ' + (activeCard.templateType === 'kafaa' ? 'badge-kafaa' : 'badge-info') + '">' + esc(E.getTemplateLabel(activeCard.templateType)) + (isTranj ? ' (×2)' : ' (×1)') + '</span>' + (activeCard.isManualExternalCard ? ' <span class="badge badge-external">موديل جديد / محوّل يدويًا</span>' : '') + '</td></tr>' +
            '<tr><th>المقاس العام</th><td><input type="text" data-card-meta="sizeRange" value="' + esc(activeCard.sizeRange) + '" /></td></tr>' +
            '<tr><th>الرشيو</th><td><input type="number" min="1" step="1" data-card-meta="ratio" value="' + computed.ratio + '" /></td></tr>' +
            '<tr><th>الخامة</th><td><input type="text" data-card-meta="fabric" placeholder="أدخل الخامة" value="' + esc(activeCard.fabric) + '" /></td></tr>' +
            '<tr><th>عدد الألوان</th><td><strong>' + fmtInt(computed.totals.colorsCount) + '</strong></td></tr>' +
            '<tr><th>الموسم</th><td><input type="text" data-card-meta="season" value="' + esc(activeCard.season) + '" /></td></tr>' +
            '<tr><th>ملاحظات وتفاصيل الباكينج</th><td><input type="text" data-card-meta="notes" placeholder="أضف تفاصيل أو ملاحظات للباكينج بحرية" value="' + esc(activeCard.notes || '') + '" /></td></tr>' +
            '<tr><th>حالة التشغيلة</th><td>' + (isClosed ? 'مكتملة / مغلقة' : 'تحت التشغيل') + '</td></tr>' +
            '<tr><th>نسبة الثري (الخيار B)</th><td><strong>' + fmtPct(kpis.theriPct) + '</strong></td></tr>' +
            '<tr><th>نسبة المكسر (المصححة / B)</th><td><strong id="kpiBrokenCorrected">' + fmtPct(kpis.brokenPct) + '</strong></td></tr>' +
            '<tr><th>نسبة الكفاءة (الخيار B)</th><td><strong>' + fmtPct(kpis.kafaaPct) + '</strong></td></tr>' +
            '<tr><th>نسبة الدرجة (الخيار B)</th><td><strong>' + fmtPct(kpis.gradePct) + '</strong></td></tr>' +
            '<tr><th>تقفيل الموديل (منفصل)</th><td><strong id="kpiModelClosing">' + fmtPct(kpis.modelClosingPct) + '</strong> <small>(' + fmtInt(computed.totals.actualTotalPieces) + ' ÷ ' + fmtInt(computed.totals.targetPiecesSum) + ')</small></td></tr>' +
          '</tbody></table>' +
          '<div class="packing-photos-panel" id="packingPhotosPanel" data-packing-card-photos="' + esc(activeCard.cardId) + '">' +
            buildPackingImagesSectionHtml(activeCard, reg) +
          '</div>' +
        '</div>' +

        compareBox +
        cardTotalSummaryHtml +
        excludedHtml +
        manualControlsHtml +
        matrixTableHtml +
        manualSectionHtml +

        '<div class="signoffs-grid">' +
          '<div class="signoff-cell"><div class="signoff-label">داتا إنتري</div><div class="signoff-val">' + esc(activeCard.lastClosedBy || STATE.user.name) + '</div></div>' +
          '<div class="signoff-cell"><div class="signoff-label">مدير الصالة</div><div class="signoff-val">—</div></div>' +
          '<div class="signoff-cell"><div class="signoff-label">مدير المصنع</div><div class="signoff-val">—</div></div>' +
          '<div class="signoff-cell"><div class="signoff-label">تاريخ التقفيل</div><div class="signoff-val mono">' + (activeCard.lastClosedAt ? fmtDateTimeLocal(activeCard.lastClosedAt) : 'تحت التشغيل') + '</div></div>' +
          '<div class="signoff-cell"><div class="signoff-label">مدير التعبئة</div><div class="signoff-val">—</div></div>' +
          '<div class="signoff-cell"><div class="signoff-label">ادارة الهندسية</div><div class="signoff-val">—</div></div>' +
        '</div>' +

      '</div>';
    }

    var deleteNoticeHtml = STATE.packingDeleteNotice
      ? '<div id="packingDeleteAlert" class="alert ' + esc(STATE.packingDeleteNotice.type === 'err' ? 'alert-danger' : 'alert-ok') + '">' + esc(STATE.packingDeleteNotice.text) + '</div>'
      : '';
    var retainedOpenHtml = buildRetainedOpenLogsHtml(ws.retainedPackingOpenLogs);

    var __packTarget = document.getElementById(targetPanelId || 'tab-packing');
    __packTarget.innerHTML = deleteNoticeHtml + surplusWarnHtml + globalSummaryHtml + '<div class="packing-shell">' + sidebarHtml + '<div>' + sheetHtml + '</div></div>' + retainedOpenHtml;
    if (STATE.packingSearchOpen) renderPackingModelSearchResults();
    hydrateMissingMediaImages(__packTarget);
  }

  function buildPackingImageSlotCardHtml(card, slotState) {
    var slot = slotState.slot;
    var badgeCls = slotState.mode === 'custom'
      ? 'badge-info'
      : (slotState.mode === 'inherited' ? 'badge-open' : 'badge-muted');
    var thumbHtml = slotState.hasImage && slotState.image
      ? '<button type="button" class="packing-photo-thumb-btn" data-zoom-card-image="' + esc(slot) + '" title="اضغط لتكبير الصورة">' +
          '<img class="packing-photo-thumb" data-media-id="' + esc(slotState.image.mediaId || '') + '" src="' + esc(slotState.image.url || '') + '" alt="' + esc(slotState.slotLabel) + '" />' +
          '<span class="photo-zoom-pill">اضغط للتكبير</span>' +
        '</button>'
      : '<div class="packing-photo-empty">' +
          '<span>لا توجد ' + esc(slotState.slotLabel) + ' مضافة حاليًا</span>' +
          '<small>' + esc(slotState.statusLabel) + '</small>' +
        '</div>';

    return '<div class="packing-photo-slot-card" data-photo-slot="' + esc(slot) + '" data-photo-mode="' + esc(slotState.mode) + '">' +
      '<div class="packing-photo-slot-head">' +
        '<strong>' + esc(slotState.slotLabel) + '</strong>' +
        '<span class="badge ' + badgeCls + '" data-slot-source-badge="' + esc(slot) + '">' + esc(slotState.statusLabel) + '</span>' +
      '</div>' +
      thumbHtml +
      (slotState.hasImage && slotState.image
        ? '<div class="packing-photo-file-note">' + esc(slotState.image.fileName || '') + (slotState.image.updatedAt ? ' · ' + fmtDateTimeLocal(slotState.image.updatedAt) : '') + '</div>'
        : '') +
      '<div class="packing-photo-actions">' +
        '<button type="button" class="btn btn-primary btn-sm" data-pick-device-card-image="' + esc(slot) + '">' + (slotState.hasImage ? 'تغيير الصورة (من الجهاز)' : 'إضافة من الجهاز') + '</button>' +
        '<button type="button" class="btn btn-outline btn-sm" data-pick-camera-card-image="' + esc(slot) + '">التصوير بالكاميرا</button>' +
        (slotState.hasImage
          ? '<button type="button" class="btn btn-secondary btn-sm" data-zoom-card-image="' + esc(slot) + '">تكبير</button>' +
            '<button type="button" class="btn btn-danger btn-sm" data-delete-card-image="' + esc(slot) + '">حذف الصورة</button>'
          : '') +
        (slotState.canRestoreInherited
          ? '<button type="button" class="btn btn-secondary btn-sm" data-restore-inherited-image="' + esc(slot) + '">استعادة الموروثة من الموديل</button>'
          : '') +
      '</div>' +
    '</div>';
  }

  function buildPackingImagesSectionHtml(activeCard, reg) {
    var resolved = E.resolvePackingCardImages(activeCard, reg);
    var hasCustomAny = (resolved.cuttingOrder && resolved.cuttingOrder.mode === 'custom') || (resolved.modelPhoto && resolved.modelPhoto.mode === 'custom');
    return '<div class="packing-photos-head">' +
        '<strong>صور الباكينج (مستقلة لهذا الباكينج #' + esc(activeCard.shortCode) + ')</strong>' +
        '<div class="inline-actions" style="margin-top:0;">' +
          (hasCustomAny ? '<button type="button" id="deleteCardAllImagesBtn" class="btn btn-danger btn-sm">حذف كل صور البطاقة</button>' : '') +
          '<button type="button" class="btn btn-outline btn-sm" id="openModelRegistryModalInlineBtn" data-open-registry-modal="1">صور بطاقة الموديل (نواقص / مكتملة)</button>' +
        '</div>' +
      '</div>' +
      '<div class="packing-photos-grid">' +
        buildPackingImageSlotCardHtml(activeCard, resolved.cuttingOrder) +
        buildPackingImageSlotCardHtml(activeCard, resolved.modelPhoto) +
      '</div>';
  }

  function renderModelRegistryModalBody() {
    var body = document.getElementById('modelRegistryModalBody');
    if (!body) return;
    var ws = getCurrentWs();
    var sections = [
      { key: 'shortageModels', title: 'نواقص الموديلات', list: ws.shortageModels || [] },
      { key: 'completedModels', title: 'موديلات مكتملة', list: ws.completedModels || [] }
    ];
    var validRegKeys = [];
    sections.forEach(function (sec) {
      sec.list.forEach(function (entry) {
        validRegKeys.push(sec.key + '::' + entry.shortCode);
      });
    });
    pruneSelGroup('registryEntries', validRegKeys);
    var selRegCnt = getSelArr('registryEntries').length;
    var totalRegCount = validRegKeys.length;

    var globalBarHtml =
      '<div class="batch-delete-bar" id="registryBatchDeleteBar">' +
        '<span class="badge badge-muted">إجمالي الموديلات الأساسية: ' + fmtInt(totalRegCount) + ' | المحدد: ' + fmtInt(selRegCnt) + '</span>' +
        '<button type="button" id="deleteSelectedRegistryModelsBtn" class="btn btn-danger btn-sm"' + (selRegCnt === 0 ? ' disabled' : '') + '>حذف الموديلات المحددة (' + fmtInt(selRegCnt) + ')</button>' +
        '<button type="button" id="clearAllRegistryModelsBtn" class="btn btn-outline btn-danger-outline btn-sm"' + (totalRegCount === 0 ? ' disabled' : '') + '>مسح جميع الموديلات الأساسية وصورها</button>' +
      '</div>';

    body.innerHTML = globalBarHtml + sections.map(function (sec) {
      var allSecChecked = sec.list.length > 0 && sec.list.every(function (entry) { return isSelItem('registryEntries', sec.key + '::' + entry.shortCode); });
      return '<div class="registry-section-box" data-registry-list="' + esc(sec.key) + '">' +
        '<div class="card-header" style="margin:12px 0 8px;">' +
          '<div class="inline-actions" style="margin-top:0;">' +
            '<label class="sel-all-lbl"><input type="checkbox" class="sel-all-registry-cb" data-select-all-registry="' + esc(sec.key) + '"' + (allSecChecked ? ' checked' : '') + (sec.list.length === 0 ? ' disabled' : '') + ' /> تحديد الكل</label>' +
            '<h4 style="margin:0;">' + esc(sec.title) + ' (' + fmtInt(sec.list.length) + ')</h4>' +
          '</div>' +
          '<button type="button" class="btn btn-outline btn-danger-outline btn-sm" data-clear-registry-section="' + esc(sec.key) + '"' + (sec.list.length === 0 ? ' disabled' : '') + '>مسح قائمة ' + esc(sec.title) + '</button>' +
        '</div>' +
        (sec.list.length === 0
          ? '<p style="color:var(--muted);font-size:0.84rem;">لا توجد موديلات مسجلة في هذه القائمة حاليًا.</p>'
          : '<div class="registry-models-grid">' +
              sec.list.map(function (entry) {
                var imgs = entry.images || {};
                var slots = ['cuttingOrder', 'modelPhoto'];
                var regKey = sec.key + '::' + entry.shortCode;
                var isChkReg = isSelItem('registryEntries', regKey);
                var slotsHtml = slots.map(function (slot) {
                  var img = imgs[slot] || null;
                  var slotLbl = E.getPackingImageSlotLabel(slot);
                  return '<div class="registry-slot-card" data-reg-model="' + esc(entry.shortCode) + '" data-reg-slot="' + esc(slot) + '">' +
                    '<div class="packing-photo-slot-head">' +
                      '<strong>' + esc(slotLbl) + '</strong>' +
                      '<span class="badge ' + (img ? 'badge-open' : 'badge-muted') + '">' + (img ? 'مُعيّنة ببطاقة الموديل' : 'غير محددة') + '</span>' +
                    '</div>' +
                    (img
                      ? '<button type="button" class="packing-photo-thumb-btn" data-zoom-model-image="' + esc(entry.shortCode) + '" data-slot="' + esc(slot) + '">' +
                          '<img class="packing-photo-thumb" data-media-id="' + esc(img.mediaId || '') + '" src="' + esc(img.url || '') + '" alt="' + esc(slotLbl) + '" />' +
                        '</button>'
                      : '<div class="packing-photo-empty" style="min-height:80px;"><span>لا توجد ' + esc(slotLbl) + '</span></div>') +
                    '<div class="packing-photo-actions">' +
                      '<button type="button" class="btn btn-primary btn-sm" data-pick-device-model-image="' + esc(entry.shortCode) + '" data-slot="' + esc(slot) + '">' + (img ? 'تغيير من الجهاز' : 'إضافة من الجهاز') + '</button>' +
                      '<button type="button" class="btn btn-outline btn-sm" data-pick-camera-model-image="' + esc(entry.shortCode) + '" data-slot="' + esc(slot) + '">الكاميرا</button>' +
                      (img ? '<button type="button" class="btn btn-danger btn-sm" data-delete-model-image="' + esc(entry.shortCode) + '" data-slot="' + esc(slot) + '">حذف</button>' : '') +
                    '</div>' +
                  '</div>';
                }).join('');
                return '<div class="registry-model-item" data-registry-model-code="' + esc(entry.shortCode) + '">' +
                  '<div class="closed-model-head">' +
                    '<label class="inline-actions" style="margin-top:0;cursor:pointer;">' +
                      '<input type="checkbox" class="row-select-cb" data-sel-group="registryEntries" value="' + esc(regKey) + '"' + (isChkReg ? ' checked' : '') + ' />' +
                      '<span><strong>موديل رقم: ' + esc(entry.shortCode) + '</strong> — ' + esc(entry.modelName || '') + '</span>' +
                    '</label>' +
                    '<div class="inline-actions" style="margin-top:0;">' +
                      (entry.note ? '<span class="badge badge-muted">' + esc(entry.note) + '</span>' : '') +
                      '<button type="button" class="btn btn-danger btn-sm" data-delete-registry-entry="' + esc(entry.shortCode) + '" data-list-key="' + esc(sec.key) + '">حذف الموديل</button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="registry-slots-row">' + slotsHtml + '</div>' +
                '</div>';
              }).join('') +
            '</div>') +
      '</div>';
    }).join('');
    hydrateMissingMediaImages(body);
  }

  function buildClosedAlertsGridHtml(alerts) {
    if (!alerts || alerts.length === 0) {
      return '<div class="alert alert-ok">لا توجد بطاقات باكينج مغلقة حاليًا — جميع البطاقات مفتوحة.</div>';
    }
    return '<div class="closed-alerts-grid">' +
      alerts.map(function (a) {
        var isJust = STATE.lastClosedNoticeCardId && STATE.lastClosedNoticeCardId === a.cardId;
        var typeBadgeCls = a.templateType === 'kafaa' ? 'badge-kafaa' : 'badge-info';
        return '<div class="closed-alert-item' + (isJust ? ' is-just-closed' : '') + '" data-closed-alert-card="' + esc(a.cardId) + '">' +
          '<div>' +
            (isJust ? '<span class="badge badge-closed">أُغلق للتو</span> ' : '<span class="badge badge-closed">مغلق</span> ') +
            'رقم الموديل: <strong>' + esc(a.shortCode) + '</strong> — <strong>' + esc(a.modelName) + '</strong>' +
          '</div>' +
          '<div>نوع الباكينج: <span class="badge ' + typeBadgeCls + '">' + esc(a.templateLabel) + '</span>' +
            (a.runNumber ? ' · تشغيلة: <span class="mono">' + esc(a.runNumber) + '</span>' : '') +
          '</div>' +
          '<div>تاريخ ووقت الإغلاق: <strong class="mono">' + fmtDateTimeLocal(a.closedAt) + '</strong> · بواسطة: <strong>' + esc(a.closedBy) + '</strong></div>' +
          '<div class="inline-actions" style="margin-top:4px;">' +
            '<button type="button" class="btn btn-outline btn-sm" data-open-in-packing="' + esc(a.cardId) + '">فتح الكشف</button>' +
            '<button type="button" class="btn btn-success btn-sm" data-reopen-card-id="' + esc(a.cardId) + '">إعادة فتح الباكينج</button>' +
          '</div>' +
        '</div>';
      }).join('') +
    '</div>';
  }

  function renderClosedResultsInto(container, query) {
    if (!container) return;
    var ws = getCurrentWs();
    var reg = buildRegistryForWorkspace(ws);
    var enriched = getEnrichedPulls();
    var groups = E.cleanSpaces(query || '') ? E.getClosedModelsView(ws.packingCards, enriched, query || '', reg) : [];

    var shownCardIds = [];
    groups.forEach(function (grp) {
      grp.cards.forEach(function (item) {
        if (item && item.cardId) shownCardIds.push(item.cardId);
      });
    });
    pruneSelGroup('closedCards', shownCardIds);
    var selClosedCnt = getSelArr('closedCards').length;
    var allClosedChecked = shownCardIds.length > 0 && shownCardIds.every(function (cid) { return isSelItem('closedCards', cid); });

    if (groups.length === 0) {
      container.innerHTML = '<div class="card"><p>' +
        (E.cleanSpaces(query)
          ? 'لا توجد بطاقات باكينج مطابقة لرقم الموديل «' + esc(query) + '».'
          : 'ابحث برقم الموديل لعرض الباكينج المغلق الخاص به. عند إغلاق أي باكينج ينتقل إلى هنا بكميات مصفّرة في شيت الباكينج.') +
      '</p></div>';
      return;
    }

    var batchBarHtml =
      '<div class="batch-delete-bar" id="closedCardsBatchBar">' +
        '<label class="sel-all-lbl"><input type="checkbox" id="selectAllClosedCardsCb"' + (allClosedChecked ? ' checked' : '') + ' /> تحديد الكل المعروض (' + fmtInt(shownCardIds.length) + ')</label>' +
        '<span class="badge badge-muted">المحدد: ' + fmtInt(selClosedCnt) + '</span>' +
        '<button type="button" id="deleteSelectedClosedCardsBtn" class="btn btn-danger btn-sm"' + (selClosedCnt === 0 ? ' disabled' : '') + '>حذف المحدد (' + fmtInt(selClosedCnt) + ')</button>' +
        '<button type="button" id="clearAllClosedCardsBtn" class="btn btn-outline btn-danger-outline btn-sm">' + (E.cleanSpaces(query) ? 'مسح البطاقات المعروضة (' + fmtInt(shownCardIds.length) + ')' : 'مسح كل الباكينجات المغلقة (' + fmtInt(shownCardIds.length) + ')') + '</button>' +
      '</div>';

    container.innerHTML = batchBarHtml + groups.map(function (grp) {
      var rowsHtml = grp.cards.map(function (item) {
        var isClosed = item.status === 'closed';
        var stBadge = isClosed
          ? '<span class="badge badge-closed">مغلق</span>'
          : '<span class="badge badge-open">مفتوح</span>';
        var typeCls = item.templateType === 'kafaa' ? 'badge-kafaa' : 'badge-info';
        var closeInfo = item.lastClosedAt
          ? '<span class="mono">' + fmtDateTimeLocal(item.lastClosedAt) + '</span><br><small>بواسطة: <strong>' + esc(item.lastClosedBy || '—') + '</strong></small>'
          : '—';
        var reopenInfo = item.lastReopenedAt
          ? '<span class="mono">' + fmtDateTimeLocal(item.lastReopenedAt) + '</span><br><small>بواسطة: <strong>' + esc(item.lastReopenedBy || '—') + '</strong></small>'
          : '—';
        var actionsHtml =
          (isClosed
            ? '<button type="button" class="btn btn-success btn-sm" data-reopen-card-id="' + esc(item.cardId) + '">إعادة فتح الباكينج</button> '
            : '') +
          '<button type="button" class="btn btn-primary btn-sm" data-print-card-id="' + esc(item.cardId) + '">طباعة</button> ' +
          '<button type="button" class="btn btn-outline btn-sm" data-pdf-card-id="' + esc(item.cardId) + '">تصدير PDF</button> ' +
          '<button type="button" class="btn btn-outline btn-sm" data-export-card-id="' + esc(item.cardId) + '">تصدير Excel</button> ' +
          '<button type="button" class="btn btn-outline btn-sm" data-open-in-packing="' + esc(item.cardId) + '">عرض الكشف</button> ' +
          '<button type="button" class="btn btn-danger btn-sm" data-delete-closed-card-id="' + esc(item.cardId) + '">حذف</button>';
        var isChkClosed = isSelItem('closedCards', item.cardId);

        return '<tr data-closed-card-row="' + esc(item.cardId) + '">' +
          '<td><span class="badge ' + typeCls + '">' + esc(item.templateLabel) + '</span>' +
            (item.card && item.card.isManualExternalCard ? ' <span class="badge badge-external">محوّل/جديد يدويًا</span>' : '') +
            (item.runNumber ? '<br><small class="mono">' + esc(item.runNumber) + '</small>' : '') +
            '<br><small>' + esc(item.modelName) + '</small>' +
          '</td>' +
          '<td>' + stBadge + '</td>' +
          '<td>' + fmtInt(item.rawActualPieces != null ? item.rawActualPieces : item.actualTotalPieces) + ' ق</td>' +
          '<td class="col-after-tranj"><strong>' + fmtInt(item.unifiedTotal != null ? item.unifiedTotal : item.actualTotalPieces) + '</strong> TOTAL</td>' +
          '<td>' + closeInfo + '</td>' +
          '<td>' + reopenInfo + '</td>' +
          '<td class="row-actions-cell">' + actionsHtml + '</td>' +
        '</tr>';
      }).join('');

      var combinedLogs = [];
      grp.cards.forEach(function (item) {
        (item.lockLog || []).forEach(function (lg, lIdx) {
          combinedLogs.push(Object.assign({}, lg, {
            templateLabel: item.templateLabel,
            cardId: item.cardId,
            lockKey: (lg && lg.id) ? String(lg.id) : ('idx-' + lIdx)
          }));
        });
      });
      combinedLogs.sort(function (a, b) {
        return String(b.at || '').localeCompare(String(a.at || ''));
      });

      var logHtml = '';

      return '<div class="closed-model-card" data-closed-model-group="' + esc(grp.shortCode) + '">' +
        '<div class="closed-model-head">' +
          '<div><strong>رقم الموديل: ' + esc(grp.shortCode) + '</strong> — ' + esc(grp.modelName) + '</div>' +
          '<div class="inline-actions" style="margin-top:0;">' +
            '<span class="badge badge-closed">مغلق: ' + fmtInt(grp.closedCount) + '</span>' +
            '<span class="badge badge-open">مفتوح: ' + fmtInt(grp.openCount) + '</span>' +
            '<span class="badge badge-muted">إجمالي الباكينجات: ' + fmtInt(grp.cards.length) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="table-scroll"><table class="data-table">' +
          '<thead><tr><th class="sel-col">اختيار</th><th>نوع الباكينج</th><th>الحالة</th><th>الكمية الأصلية</th><th>TOTAL (محفوظ دون تصفير)</th><th>آخر إغلاق</th><th>آخر إعادة فتح</th><th>إجراءات مستقلة</th></tr></thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table></div>' +
        logHtml +
      '</div>';
    }).join('');
  }

  function renderClosedModelsResults() {
    renderClosedResultsInto(document.getElementById('closedModelsResults'), STATE.filters.closedModelsSearch || '');
  }

  function buildRetainedOpenLogsHtml(logs) {
    var list = Array.isArray(logs) ? logs : [];
    if (list.length === 0) return '';
    var items = list.map(function (lg, origIdx) {
      return {
        raw: lg,
        key: (lg && lg.id) ? String(lg.id) : ('idx-' + origIdx),
        displayNo: origIdx + 1
      };
    }).reverse();
    pruneSelGroup('retainedOpenLogs', items.map(function (x) { return x.key; }));
    var selRetCnt = getSelArr('retainedOpenLogs').length;
    var allRetChecked = items.length > 0 && items.every(function (x) { return isSelItem('retainedOpenLogs', x.key); });

    return '<div class="card" id="retainedOpenLogsCard" style="margin-top:14px;">' +
      '<div class="card-header">' +
        '<h3>سجل عمليات الفتح المحفوظة (بعد حذف الباكينج — ' + fmtInt(list.length) + ')</h3>' +
        '<div class="inline-actions" style="margin-top:0;">' +
          '<span class="badge badge-open">محفوظ تلقائيًا مع إتاحة الحذف الانتقائي</span>' +
          '<button type="button" id="deleteSelectedRetainedOpenLogsBtn" class="btn btn-danger btn-sm"' + (selRetCnt === 0 ? ' disabled' : '') + '>حذف المحدد (' + fmtInt(selRetCnt) + ')</button>' +
          '<button type="button" id="clearAllRetainedOpenLogsBtn" class="btn btn-outline btn-danger-outline btn-sm">مسح سجل الفتح المحفوظ</button>' +
        '</div>' +
      '</div>' +
      '<div class="table-scroll"><table class="data-table"><thead><tr>' +
        '<th class="sel-col"><input type="checkbox" id="selectAllRetainedOpenLogsCb"' + (allRetChecked ? ' checked' : '') + ' title="تحديد الكل" /></th><th>#</th><th>رقم الموديل</th><th>اسم الموديل</th><th>نوع الباكينج</th><th>العملية المحفوظة</th><th>تاريخ ووقت الفتح</th><th>المستخدم</th><th>الإجمالي وقت الفتح</th><th>حذف</th>' +
      '</tr></thead><tbody>' +
      items.map(function (item) {
        var lg = item.raw;
        var isChkR = isSelItem('retainedOpenLogs', item.key);
        return '<tr data-retained-open-card="' + esc(lg.cardId || '') + '" data-retained-open-key="' + esc(item.key) + '">' +
          '<td>' + fmtInt(item.displayNo) + '</td>' +
          '<td><strong>' + esc(lg.shortCode || '') + '</strong></td>' +
          '<td>' + esc(lg.modelName || '') + '</td>' +
          '<td><span class="badge badge-info">' + esc(lg.templateLabel || '') + '</span></td>' +
          '<td><span class="badge badge-open">' + esc(lg.actionLabel || 'إعادة فتح الباكينج') + '</span></td>' +
          '<td class="mono">' + fmtDateTimeLocal(lg.at) + '</td>' +
          '<td><strong>' + esc(lg.userName || '') + '</strong></td>' +
          '<td>' + fmtInt(lg.totalOutputPieces || 0) + ' ق</td>' +
          '<td class="row-actions-cell"><button type="button" class="btn btn-danger btn-sm" data-delete-retained-open-log="' + esc(item.key) + '">حذف</button></td>' +
        '</tr>';
      }).join('') +
      '</tbody></table></div>' +
    '</div>';
  }

  // ===== التاب الخامس: «الموديلات المعلقة» = الباكينجات التي أُعيد فتحها ولم تُغلق بعد =====
  function getPendingReopenedCards(ws) {
    var list = (ws && Array.isArray(ws.packingCards)) ? ws.packingCards : [];
    return list.filter(function (c) {
      return c && c.status !== 'closed' && !!c.lastReopenedAt;
    });
  }

  function renderPending() {
    var ws = getCurrentWs();
    var reg = buildRegistryForWorkspace(ws);
    var enriched = getEnrichedOpsPulls();
    var cards = getPendingReopenedCards(ws);
    var panel = document.getElementById('tab-pending');
    if (!panel) return;

    var fullCard = null;
    if (STATE.pendingFullCardId) {
      cards.forEach(function (c) { if (c.cardId === STATE.pendingFullCardId) fullCard = c; });
      if (!fullCard) STATE.pendingFullCardId = null;
    }

    // عرض الباكينج الكامل داخل تبويب «الموديلات المعلقة» بدون مغادرته
    if (fullCard) {
      var prevQ = STATE.packingSearchQuery;
      STATE.packingSearchQuery = fullCard.shortCode;
      ws.activeCardId = fullCard.cardId;
      renderPacking('tab-pending');
      STATE.packingSearchQuery = prevQ;
      var backHtml = '<div class="card"><div class="inline-actions" style="margin-top:0;">' +
        '<button type="button" class="btn btn-secondary btn-sm" data-pending-back="1">رجوع إلى قائمة الموديلات المعلقة</button>' +
        '<span class="badge badge-open">معلق — الباكينج كامل</span>' +
        '<span class="badge badge-info mono">رقم الموديل: ' + esc(fullCard.shortCode) + '</span>' +
        '</div></div>';
      panel.innerHTML = backHtml + panel.innerHTML;
      return;
    }

    var html =
      '<div class="card">' +
        '<div class="card-header"><h2>الموديلات المعلقة — باكينجات أُعيد فتحها ولم تُغلق بعد</h2></div>' +
        '<div class="alert alert-info">' +
          'كل باكينج يُعاد فتحه من «الموديلات المغلقة» يظهر هنا ويظل معلقًا حتى تضغط زر <strong>إغلاق الباكينج</strong> داخله، فيعود الموديل إلى «الموديلات المغلقة» في نفس اللحظة.' +
        '</div>' +
      '</div>';

    if (cards.length === 0) {
      html += '<div class="card"><p>لا توجد موديلات معلقة حاليًا. اضغط «إعادة فتح الباكينج» في «الموديلات المغلقة» ليظهر الموديل هنا.</p></div>';
      panel.innerHTML = html;
      return;
    }

    html += cards.map(function (card) {
      var st = null;
      try { st = E.computePackingCardState(card, enriched, reg); } catch (e) { st = null; }
      var rows = (st && st.rows) || [];
      var rowsHtml = rows.map(function (r) {
        var sh = (r.shortage === null || r.shortage === undefined) ? null : Number(r.shortage);
        var shTxt = sh === null ? '—' : (sh < 0 ? ('عجز ' + fmtInt(Math.abs(sh))) : (sh === 0 ? '0 (مكتمل)' : ('فائض +' + fmtInt(sh))));
        return '<tr>' +
          '<td>' + esc(r.color) + '</td>' +
          '<td>' + fmtInt(r.targetPieces) + '</td>' +
          '<td>' + fmtInt(r.colorTotalPieces) + '</td>' +
          '<td><strong>' + shTxt + '</strong></td>' +
        '</tr>';
      }).join('');
      return '<div class="closed-model-card" data-pending-card="' + esc(card.cardId) + '">' +
        '<div class="closed-model-head">' +
          '<div><strong>رقم الموديل: ' + esc(card.shortCode) + '</strong> — ' + esc(card.modelName || '') + '</div>' +
          '<div class="inline-actions" style="margin-top:0;">' +
            '<span class="badge badge-open">معلق</span>' +
            '<span class="badge badge-info">' + esc(E.getTemplateLabel(card.templateType)) + '</span>' +
            (card.runNumber ? '<span class="badge badge-muted mono">تشغيلة: ' + esc(card.runNumber) + '</span>' : '') +
            (card.lastReopenedAt ? '<span class="badge badge-muted">آخر إعادة فتح: ' + fmtDateTimeLocal(card.lastReopenedAt) + '</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="table-scroll" style="margin-top:8px;">' +
          '<table class="data-table">' +
            '<thead><tr><th>اللون</th><th>المطلوب (قطع)</th><th>الإنتاج الفعلي (قطع)</th><th>النواقص</th></tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
        '<div class="inline-actions" style="margin-top:8px;">' +
          '<button type="button" class="btn btn-primary btn-sm" data-open-pending-full="' + esc(card.cardId) + '">فتح الباكينج الكامل هنا</button>' +
          '<button type="button" class="btn btn-danger btn-sm" data-close-pending-card="' + esc(card.cardId) + '">إغلاق الباكينج وإرجاع الموديل إلى «الموديلات المغلقة»</button>' +
        '</div>' +
      '</div>';
    }).join('');

    panel.innerHTML = html;
  }

  function renderClosedModels() {
    var ws = getCurrentWs();
    var query = STATE.filters.closedModelsSearch || '';
    var html =
      '<div class="card">' +
        '<div class="card-header">' +
          '<h2>صفحة الموديلات المغلقة — البحث وإعادة فتح الباكينج بصورة مستقلة</h2>' +
        '</div>' +
        '<div class="alert alert-info">' +
          'لا يظهر شيء قبل البحث. عند البحث برقم الموديل تظهر <strong>جميع أنواع الباكينج التابعة للموديل</strong> مع حالة كل باكينج (<span class="badge badge-open">مفتوح</span> / <span class="badge badge-closed">مغلق</span>) وإمكانية إعادة فتح باكينج واحد دون التأثير على الباقي ودون تصفير الكميات.' +
        '</div>' +
        '<div class="filters-bar">' +
          '<div class="filter-field" style="min-width:250px;flex:1;max-width:420px;">' +
            '<label>بحث برقم الموديل</label>' +
            '<input id="closedModelsSearchInput" type="text" value="' + esc(query) + '" placeholder="مثال: 9007 أو 9001 أو 9006..." />' +
          '</div>' +
          '<button type="button" id="closedSearchBtn" class="btn btn-primary">بحث برقم الموديل</button>' +
          '<button type="button" id="clearClosedSearchBtn" class="btn btn-secondary">مسح البحث</button>' +
        '</div>' +
      '</div>' +
      '<div id="closedModelsResults"></div>' +
      buildRetainedOpenLogsHtml(ws.retainedPackingOpenLogs);

    document.getElementById('tab-closed').innerHTML = html;
    renderClosedModelsResults();
  }

  // إغلاق تلقائي: البطاقة المفتوحة التي وصلت «النواقص» فيها إلى صفر (لا عجز في أي لون)
  // الترتيب المطلوب: يُسجَّل الباكينج في «الموديلات المغلقة» أولًا (ويُحفظ في قاعدة البيانات)، وبعدها فقط يخرج من شيت الباكينج.
  var autoCloseBusy = false;
  var autoCloseFailAt = Object.create(null);
  function autoCloseCompletedPackingCards() {
    if (autoCloseBusy) return 0;
    var ws = getCurrentWs();
    if (!ws || !Array.isArray(ws.packingCards) || ws.packingCards.length === 0) return 0;
    var reg, enriched;
    try { reg = buildRegistryForWorkspace(ws); enriched = getEnrichedOpsPulls(); } catch (e) { return 0; }
    var zeroIds = [];
    ws.packingCards.forEach(function (card) {
      if (!card || card.status === 'closed' || closeInFlight[card.cardId]) return;
      var st;
      try { st = E.computePackingCardState(card, enriched, reg); } catch (e) { return; }
      // البطاقة المعلقة (أُعيد فتحها) لا تُغلق تلقائيًا: تبقى في «الموديلات المعلقة» حتى يضغط المستخدم زر الإغلاق.
      if (card.lastReopenedAt) return;
      if (autoCloseFailAt[card.cardId] && (Date.now() - autoCloseFailAt[card.cardId] < 120000)) return;
      var rows = (st && st.rows) || [];
      if (!rows.length) return;
      var hasTarget = false;
      rows.forEach(function (r) { if ((Number(r.targetPieces) || 0) > 0) hasTarget = true; });
      if (!hasTarget) return;
      // نفس الرقم المعروض في شاشة الباكينج: إجمالي «النواقص» = 0
      var sum = (st && st.totals) ? Number(st.totals.shortageSum) : NaN;
      if (!(sum === 0)) return;
      zeroIds.push(card.cardId);
    });
    if (!zeroIds.length) return 0;
    autoCloseBusy = true;
    try {
      zeroIds.forEach(function (cardId) {
        var isActiveCard = (ws.activeCardId === cardId);
        closeAndPresentPackingCard(cardId, {
          closedByName: 'إغلاق تلقائي — النواقص = 0',
          requirePermission: false,
          silent: true,
          switchToClosed: isActiveCard && STATE.activeTab === 'packing'
        });
      });
    } finally { autoCloseBusy = false; }
    return zeroIds.length;
  }

  // إغلاق بطاقة باكينج ثم عرضها في «الموديلات المغلقة» — نفس المسار للإغلاق اليدوي وللإغلاق عند وصول النواقص إلى صفر.
  var closeInFlight = Object.create(null);
  function closeAndPresentPackingCard(cardId, opts) {
    opts = opts || {};
    var ws = getCurrentWs();
    if (!ws || !Array.isArray(ws.packingCards) || !cardId) return Promise.resolve(false);
    if (closeInFlight[cardId]) return Promise.resolve(false);
    var idx = ws.packingCards.findIndex(function (c) { return c.cardId === cardId; });
    if (idx === -1) return Promise.resolve(false);
    var card = ws.packingCards[idx];
    if (!card || card.status === 'closed') return Promise.resolve(false);
    if (opts.requirePermission !== false && !canDo('ops.packing.edit')) {
      if (!opts.silent) alert('غير مصرّح لك بتغيير حالة إغلاق الباكينج.');
      return Promise.resolve(false);
    }
    var reg = buildRegistryForWorkspace(ws);
    var res = E.closePackingCard(card, getEnrichedOpsPulls(), {
      name: opts.closedByName || STATE.user.name,
      role: (STATE.user && STATE.user.role) || 'data_entry'
    }, new Date().toISOString(), reg);
    if (!res || !res.ok) return Promise.resolve(false);
    var closedCard = res.card;
    closeInFlight[cardId] = true;

    var hasDb = !!(ctx && ctx.BE && ctx.BE.sb);
    var saved = hasDb ? persistPackingCardToSupabase(closedCard) : Promise.resolve();

    STATE.pendingFullCardId = null;
    return saved.then(function () {
      var ws2 = getCurrentWs();
      var i2 = ws2.packingCards.findIndex(function (c) { return c.cardId === cardId; });
      if (i2 !== -1) ws2.packingCards[i2] = closedCard;
      STATE.lastClosedNoticeCardId = closedCard.cardId;
      STATE.filters.closedModelsSearch = String(closedCard.shortCode || '');
      STATE.opsNotice = {
        type: hasDb ? 'ok' : 'warn',
        text: (hasDb ? '' : 'تم الإغلاق محليًا فقط (لا اتصال بقاعدة البيانات). ') +
          'أُغلق الباكينج وانتقل الموديل #' + closedCard.shortCode + ' إلى «الموديلات المغلقة».'
      };
      saveState();
      return syncSilioModelDoneFromPacking(closedCard.shortCode, true);
    }).then(function () {
      delete closeInFlight[cardId];
      if (opts.switchToClosed) STATE.activeTab = 'closed';
      saveState();
      renderAll();
      if (opts.toast && ctx && ctx.toast) {
        ctx.toast('أُغلق الباكينج وانتقل الموديل #' + closedCard.shortCode + ' إلى «الموديلات المغلقة».');
      }
      return true;
    }).catch(function (err) {
      // لم يُحفظ الإغلاق في قاعدة البيانات: لا يُزال من شيت الباكينج ولا يُسجَّل كمغلق.
      delete closeInFlight[cardId];
      autoCloseFailAt[cardId] = Date.now();
      var failMsg = 'تعذر حفظ إغلاق الباكينج #' + ((closedCard && closedCard.shortCode) || '') + ' في قاعدة البيانات، ولم يُغلق: ' + ((err && err.message) || err);
      if (!opts.silent) {
        alert(failMsg);
      } else {
        STATE.opsNotice = { type: 'error', text: failMsg };
      }
      renderAll();
      return false;
    });
  }

  function renderAll() {
    autoCloseCompletedPackingCards();
    syncUserFromSilio();
    renderHeaderControls();
    if (VALID_TABS.indexOf(STATE.activeTab) === -1) STATE.activeTab = 'pulls';
    VALID_TABS.forEach(function (tabName) {
      if (tabName !== STATE.activeTab) {
        var panelEl = document.getElementById('tab-' + tabName);
        if (panelEl) panelEl.innerHTML = '';
      }
    });
    if (STATE.activeTab === 'pulls') renderPulls();
    else if (STATE.activeTab === 'ops') renderOps();
    else if (STATE.activeTab === 'packing') renderPacking();
    else if (STATE.activeTab === 'closed') renderClosedModels();
    else if (STATE.activeTab === 'pending') renderPending();
    var printModalEl = document.getElementById('packingPrintPreviewModal');
    if (printModalEl && !printModalEl.hidden) {
      renderPackingPrintPreviewContent();
    }
  }

  // ================= EVENTS =================

  function attachEvents() {
    if (eventsAttached) return;
    eventsAttached = true;
    var backHub = document.getElementById('opsBackToHubBtn');
    if (backHub) backHub.addEventListener('click', function () {
      if (global.SILIO_HUB && typeof global.SILIO_HUB.open === 'function') global.SILIO_HUB.open('hub');
    });
    var syncBtn = document.getElementById('opsManualSyncBtn');
    if (syncBtn) syncBtn.addEventListener('click', function () {
      loadSeasonFromSupabase(getActiveSeasonKey()).then(function () {
        if (ctx && ctx.S && Array.isArray(ctx.S.models)) {
          syncFromSilioModels(ctx.S.models);
        }
        renderAll();
        if (ctx && ctx.toast) ctx.toast('تمت مزامنة وتحديث بيانات التشغيل والباكينج من Supabase بنجاح.');
      });
    });
    var dsSwEl = document.getElementById('datasetSwitch');
    if (dsSwEl) dsSwEl.addEventListener('change', function (e) {
      STATE.activeWorkspace = e.target.value === 'excel' ? 'excel' : 'demo';
      STATE.filters.closedModelsSearch = '';
      STATE.filters.pullsPostedSearch = '';
      STATE.packingSearchQuery = '';
      STATE.lastClosedNoticeCardId = null;
      STATE.opsNotice = null;
      resetAllSelections();
      saveState();
      renderAll();
    });

    document.getElementById('userNameInput').addEventListener('input', function (e) {
      STATE.user.name = e.target.value;
      saveState();
    });

    document.getElementById('userRoleSelect').addEventListener('change', function (e) {
      STATE.user.role = e.target.value;
      saveState();
      if (STATE.activeTab === 'packing') renderPacking();
    });

    function closeThemeMenu() {
      var menu = document.getElementById('themePickerMenu');
      var btn = document.getElementById('themePickerBtn');
      if (menu) menu.hidden = true;
      if (btn) btn.setAttribute('aria-expanded', 'false');
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeThemeMenu();
      if (e.key === 'Enter' && e.target && e.target.id === 'auditClosedModelsSearchInput') {
        e.preventDefault();
        STATE.filters.auditClosedModelsSearch = e.target.value;
        renderAuditClosedResults();
      } else if (e.key === 'Enter' && e.target && e.target.id === 'closedModelsSearchInput') {
        e.preventDefault();
        STATE.filters.closedModelsSearch = e.target.value;
        renderClosedModelsResults();
      }
    });

    document.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || (opsRootEl && !opsRootEl.contains(t))) return;

      // Theme picker toggle & selection
      var pickerBtn = t.closest('#themePickerBtn');
      if (pickerBtn) {
        var menuEl = document.getElementById('themePickerMenu');
        if (menuEl) {
          var willShow = menuEl.hidden;
          menuEl.hidden = !willShow;
          pickerBtn.setAttribute('aria-expanded', willShow ? 'true' : 'false');
        }
        return;
      }
      var themeOpt = t.closest('[data-select-theme]');
      if (themeOpt) {
        applyTheme(themeOpt.getAttribute('data-select-theme'), true, true);
        closeThemeMenu();
        return;
      }
      if (!t.closest('.theme-picker-wrap')) {
        closeThemeMenu();
      }

      // Tab navigation
      var tabBtn = t.closest('[data-tab]');
      if (tabBtn) {
        STATE.activeTab = tabBtn.getAttribute('data-tab');
        saveState();
        renderAll();
        return;
      }
      var gotoBtn = t.closest('[data-goto-tab]');
      if (gotoBtn) {
        STATE.activeTab = gotoBtn.getAttribute('data-goto-tab');
        saveState();
        renderAll();
        return;
      }

      if (t.id === 'resetDemoBtn') {
        openConfirmModal('إعادة ضبط بيئة التجربة', 'هل تريد إعادة بيانات التجربة وبطاقاتها وسجلاتها إلى الحالة الابتدائية؟', function () {
          resetDemoWorkspace(true);
        });
        return;
      }
      if (t.id === 'resetExcelBtn') {
        openConfirmModal('استعادة نسخة Excel الأصلية', 'هل تريد استعادة الـ 511 سجلًا الأصلية من لقطة Excel دون مساس بالملف الأصلي؟', function () {
          resetExcelWorkspace(true);
        });
        return;
      }

      if (t.id === 'openAddPullBtn') {
        var csvAreaOpen = document.getElementById('csvPasteArea');
        var csvFileOpen = document.getElementById('csvFileInput');
        if (csvAreaOpen) csvAreaOpen.value = '';
        if (csvFileOpen) csvFileOpen.value = '';
        document.getElementById('addPullModal').hidden = false;
        return;
      }
      if (t.id === 'cancelAddPullBtn') {
        document.getElementById('addPullModal').hidden = true;
        return;
      }

      // Open specific packing card in Tab 4
      var openInPackBtn = t.closest('[data-open-in-packing]');
      if (openInPackBtn) {
        getCurrentWs().activeCardId = openInPackBtn.getAttribute('data-open-in-packing');
        STATE.activeTab = 'packing';
        clearSelGroup('packingColors');
        clearSelGroup('packingManualItems');
        clearSelGroup('packingLockLogs');
        saveState();
        renderAll();
        return;
      }

      // Select existing packing card
      var selectBtn = t.closest('[data-select-card]');
      if (selectBtn) {
        getCurrentWs().activeCardId = selectBtn.getAttribute('data-select-card');
        clearSelGroup('packingColors');
        clearSelGroup('packingManualItems');
        clearSelGroup('packingLockLogs');
        saveState();
        renderPacking();
        return;
      }

      // Manual creation of standalone Kafaa packing card from queue button
      var createKafaaBtn = t.closest('[data-create-kafaa-card]');
      if (createKafaaBtn) {
        var kSc = createKafaaBtn.getAttribute('data-create-kafaa-card');
        var wsK = getCurrentWs();
        var regK = buildRegistryForWorkspace(wsK);
        var queueK = E.discoverStandaloneKafaaQueue(getEnrichedPulls(), regK);
        var qItem = queueK.find(function (x) { return x.shortCode === kSc; });
        var kRes = E.createStandaloneKafaaCard({
          workspaceKey: STATE.activeWorkspace,
          shortCode: kSc,
          modelName: (qItem && qItem.modelName) || ('كفاءة مستقلة ' + kSc),
          ratio: 4
        }, regK);
        if (kRes.ok) {
          wsK.packingCards.unshift(kRes.card);
          wsK.activeCardId = kRes.card.cardId;
          saveState();
          renderAll();
        }
        return;
      }

      // Manual creation of standalone Kafaa card from input box
      if (t.id === 'createManualKafaaBtn') {
        var inpK = document.getElementById('manualKafaaShortCodeInput');
        var errBox = document.getElementById('manualKafaaError');
        var manualSc = inpK ? inpK.value : '';
        var wsM = getCurrentWs();
        var regM = buildRegistryForWorkspace(wsM);
        var queueM = E.discoverStandaloneKafaaQueue(getEnrichedPulls(), regM);
        var qFound = queueM.find(function (x) { return x.shortCode === E.cleanSpaces(E.toWesternDigits(manualSc)); });
        var mRes = E.createStandaloneKafaaCard({
          workspaceKey: STATE.activeWorkspace,
          shortCode: manualSc,
          modelName: (qFound && qFound.modelName) || undefined,
          ratio: 4
        }, regM);
        if (!mRes.ok) {
          if (errBox) {
            errBox.textContent = mRes.error;
            errBox.hidden = false;
          }
          if (mRes.existingCard) {
            wsM.activeCardId = mRes.existingCard.cardId;
            saveState();
            renderAll();
          }
        } else {
          wsM.packingCards.unshift(mRes.card);
          wsM.activeCardId = mRes.card.cardId;
          saveState();
          renderAll();
        }
        return;
      }

      // Print Packing List Preview (Read-Only)
      var printBtn = t.closest('#printPackingCardBtn, [data-print-card-id]');
      if (printBtn) {
        var pCardId = printBtn.getAttribute('data-print-card-id');
        openPackingPrintPreview(pCardId);
        return;
      }

      if (t.id === 'confirmPrintPackingBtn') {
        renderPackingPrintPreviewContent();
        window.print();
        return;
      }

      if (t.id === 'clearOpsColorSearchBtn') {
        STATE.filters.opsColorQuery = '';
        renderOps();
        return;
      }

      if (t.id === 'clearOpsModelSearchBtn') {
        STATE.filters.opsModelSearch = '';
        renderOps();
        return;
      }

      if (t.id === 'closePrintPreviewBtn' || t.id === 'packingPrintPreviewModal') {
        closePackingPrintPreview();
        return;
      }

      // Create base packing card for model
      var createBtn = t.closest('[data-create-card]');
      if (createBtn) {
        var sc = createBtn.getAttribute('data-create-card');
        var wsC = getCurrentWs();
        var regC = buildRegistryForWorkspace(wsC);
        var discovered = E.discoverModelsFromPulls(getEnrichedPulls(), regC);
        var model = discovered.find(function (m) { return m.shortCode === sc; });
        if (model) {
          var newCard = {
            cardId: STATE.activeWorkspace + '-pack-' + sc + '-' + Date.now(),
            shortCode: sc,
            templateType: model.templateType,
            runNumber: '',
            factory: 'اسبانية',
            brand: 'ITALIANO',
            modelName: model.primaryModelName || sc,
            sizeRange: model.defaultRatio === 5 ? 'M>3XL' : '18>12',
            ratio: model.defaultRatio,
            fabric: '',
            season: 'شتوي',
            status: 'open',
            colorTargets: {},
            committedBuckets: {},
            committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
            committedAuditNotes: [],
            consumedRecordIds: [],
            closedPendingIds: [],
            ignoredClosedRecordIds: [],
            lockLog: []
          };
          wsC.packingCards.unshift(newCard);
          wsC.activeCardId = newCard.cardId;
          saveState();
          renderAll();
        }
        return;
      }

      if (t.id === 'markAllAlertsSeenBtn') {
        var wsSA = getCurrentWs();
        var allA = E.getClosedPackingAlerts(wsSA.packingCards);
        var partSA = E.partitionClosedAlertsBySeen(allA, wsSA.seenClosedAlerts);
        var keysSA = partSA.unseen.map(function (a) { return a.alertKey; });
        var resSA = E.markClosedAlertsSeen(wsSA.seenClosedAlerts, keysSA, STATE.user);
        if (resSA.ok) {
          wsSA.seenClosedAlerts = resSA.seenMap;
          keysSA.forEach(function (k) { hideAlarmStampOnCard(wsSA, k); });
          saveState();
          renderClosedAlertsBar();
        }
        return;
      }

      var markOneAlertBtn = t.closest('[data-mark-alert-seen]');
      if (markOneAlertBtn) {
        var aKeyOne = markOneAlertBtn.getAttribute('data-mark-alert-seen');
        var wsS1 = getCurrentWs();
        var resS1 = E.markClosedAlertsSeen(wsS1.seenClosedAlerts, [aKeyOne], STATE.user);
        if (resS1.ok) {
          wsS1.seenClosedAlerts = resS1.seenMap;
          hideAlarmStampOnCard(wsS1, aKeyOne);
          saveState();
          renderClosedAlertsBar();
        }
        return;
      }

      if (t.id === 'toggleHiddenAlertsBtn') {
        STATE.showHiddenClosedAlerts = !STATE.showHiddenClosedAlerts;
        renderClosedAlertsBar();
        return;
      }

      // Independent reopen button (Closed Models tab or persistent alert bar)
      var reopenOneBtn = t.closest('[data-reopen-card-id]');
      if (reopenOneBtn) {
        var targetCardId = reopenOneBtn.getAttribute('data-reopen-card-id');
        var wsR = getCurrentWs();
        var regR = buildRegistryForWorkspace(wsR);
        var idxR = wsR.packingCards.findIndex(function (c) { return c.cardId === targetCardId; });
        if (idxR !== -1) {
          if (!canDo('ops.packing.edit')) {
            alert('غير مصرّح لك بإعادة فتح بطاقة الباكينج.');
            return;
          }
          var resR = E.reopenPackingCard(wsR.packingCards[idxR], getEnrichedPulls(), STATE.user, null, regR);
          if (resR.ok) {
            resR.card.alarmHiddenForClosedAt = null;
            persistPackingCardToSupabase(resR.card).then(function () {
              wsR.packingCards[idxR] = resR.card;
              if (STATE.lastClosedNoticeCardId === targetCardId) STATE.lastClosedNoticeCardId = null;
              STATE.pendingFullCardId = resR.card.cardId;
              STATE.activeTab = 'pending';
              return syncSilioModelDoneFromPacking(resR.card.shortCode, false);
            }).then(function () {
              saveState();
              if (ctx && ctx.toast) ctx.toast('تمت إعادة فتح بطاقة الباكينج وانتقل الموديل #' + resR.card.shortCode + ' إلى «الموديلات المعلقة».');
              renderAll();
            }).catch(function (err) {
              alert('تعذر حفظ إعادة فتح الباكينج في قاعدة البيانات: ' + ((err && err.message) || err));
            });
          }
        }
        return;
      }

      var openPendingFullBtn = t.closest('[data-open-pending-full]');
      if (openPendingFullBtn) {
        STATE.pendingFullCardId = openPendingFullBtn.getAttribute('data-open-pending-full');
        renderAll();
        return;
      }
      var pendingBackBtn = t.closest('[data-pending-back]');
      if (pendingBackBtn) {
        STATE.pendingFullCardId = null;
        renderAll();
        return;
      }
      var closePendingBtn = t.closest('[data-close-pending-card]');
      if (closePendingBtn) {
        closeAndPresentPackingCard(closePendingBtn.getAttribute('data-close-pending-card'), {
          closedByName: STATE.user.name,
          switchToClosed: true,
          toast: true
        });
        return;
      }

      if (t.id === 'togglePackingModelSearchBtn') {
        STATE.packingSearchOpen = !STATE.packingSearchOpen;
        renderPacking();
        if (STATE.packingSearchOpen) {
          var pInpFocus = document.getElementById('packingModelSearchInput');
          if (pInpFocus) pInpFocus.focus();
        }
        return;
      }

      if (t.id === 'runPackingModelSearchBtn') {
        var pInpGo = document.getElementById('packingModelSearchInput');
        STATE.packingSearchQuery = pInpGo ? pInpGo.value : '';
        rerenderPackingKeepFocus();
        return;
      }

      if (t.id === 'clearPackingModelSearchBtn') {
        STATE.packingSearchQuery = '';
        var pInpClr = document.getElementById('packingModelSearchInput');
        if (pInpClr) {
          pInpClr.value = '';
        }
        rerenderPackingKeepFocus();
        return;
      }

      if (t.id === 'opsDeleteIconBtn') {
        STATE.opsDeletePanelOpen = !STATE.opsDeletePanelOpen;
        STATE.opsNotice = null;
        renderOps();
        return;
      }

      var delAxisBtn = t.closest('[data-ops-del-axis]');
      if (delAxisBtn) {
        var delAxis = delAxisBtn.getAttribute('data-ops-del-axis');
        var delVal = '';
        if (delAxis === 'model') { var elM = document.getElementById('opsDelModelSel'); delVal = elM ? elM.value : ''; }
        else if (delAxis === 'date') { var elD = document.getElementById('opsDelDateSel'); delVal = elD ? elD.value : ''; }
        else if (delAxis === 'warehouse') { var elW = document.getElementById('opsDelWarehouseSel'); delVal = elW ? elW.value : ''; }
        if (!delVal) return;
        var delPool = getEnrichedOpsPulls();
        var delHits = delPool.filter(function (r) {
          if (delAxis === 'model') return String(r.shortCode) === String(delVal);
          if (delAxis === 'date') return String(r.docDateNormalized) === String(delVal);
          return String(r.warehouseNormalized) === String(delVal);
        });
        if (!delHits.length) {
          STATE.opsNotice = { type: 'err', text: 'لا توجد سجلات مطابقة للحذف.' };
          renderOps();
          return;
        }
        var delIds = [], delPcs = 0;
        delHits.forEach(function (r) { if (r.id) delIds.push(r.id); delPcs += Number(r.totalPieces) || 0; });
        var delLabel = delAxis === 'model' ? ('الموديل ' + delVal) : (delAxis === 'date' ? ('يوم ' + delVal) : ('الصالة ' + delVal));
        openConfirmModal('حذف نهائي — ' + delLabel,
          'سيتم حذف ' + fmtInt(delIds.length) + ' سجل نهائيًا (' + fmtInt(delPcs) + ' قطعة). لا يمكن التراجع.',
          function () {
            var wsDel = getCurrentWs();
            var resDelAxis = E.markOperationsRecordsDeleted(wsDel.opsDeletedRecordIds, delIds);
            if (resDelAxis.ok) {
              removeProductionRecordsEverywhere(delIds);
              wsDel.opsDeletedRecordIds = resDelAxis.opsDeletedRecordIds;
              resetPackingCardsForDeletedRecordIds(delIds);
              STATE.opsNotice = { type: 'ok', text: 'تم حذف ' + fmtInt(delIds.length) + ' سجل.' };
              saveState();
              renderOps();
            }
          });
        return;
      }

      if (t.id === 'deleteOpsByDateBtn') {
        var dateSel = document.getElementById('opsDeleteDateSelect');
        var chosenDate = dateSel ? dateSel.value : '';
        var activeOpsForDel = getEnrichedOpsPulls();
        var prevDel = E.getOperationsDeletionPreviewByDate(activeOpsForDel, chosenDate);
        if (!prevDel.ok) {
          STATE.opsNotice = { type: 'err', text: prevDel.error };
          renderOps();
          return;
        }
        openConfirmModal(
          'تأكيد حذف سجلات إنتاج يوم ' + prevDel.date,
          'سيتم حذف ' + fmtInt(prevDel.recordsCount) + ' سجل إنتاج بإجمالي ' + fmtInt(prevDel.piecesCount) + ' قطعة لتاريخ ' + prevDel.date + ' من شيت «إنتاج التشغيل» فقط.\n\nلن تتأثر سجلات التواريخ الأخرى، وستبقى بيانات «سحب السيستم» الأصلية وسجلات الترحيل والباكينج محفوظة بالكامل دون أي مساس. هل تريد المتابعة؟',
          function () {
            var wsOD = getCurrentWs();
            var resDel = E.markOperationsRecordsDeleted(wsOD.opsDeletedRecordIds, prevDel.recordIds);
            if (resDel.ok) {
              removeProductionRecordsEverywhere(prevDel.recordIds);
              wsOD.opsDeletedRecordIds = resDel.opsDeletedRecordIds;
              resetPackingCardsForDeletedRecordIds(prevDel.recordIds);
              if (STATE.filters.opsDate === prevDel.date) STATE.filters.opsDate = '';
              STATE.opsDeleteDate = '';
              STATE.opsNotice = {
                type: 'ok',
                text: 'تم حذف ' + fmtInt(prevDel.recordsCount) + ' سجل إنتاج لتاريخ ' + prevDel.date + ' (' + fmtInt(prevDel.piecesCount) + ' ق) وتحديث الإجماليات والحسابات، مع حفظ سحب السيستم والترحيل والباكينج دون مساس.'
              };
              saveState();
              renderOps();
            }
          }
        );
        return;
      }


      if (t.id === 'closedSearchBtn') {
        var sInpGo = document.getElementById('closedModelsSearchInput');
        STATE.filters.closedModelsSearch = sInpGo ? sInpGo.value : '';
        renderClosedModelsResults();
        return;
      }

      if (t.id === 'clearClosedSearchBtn') {
        STATE.filters.closedModelsSearch = '';
        var sInp = document.getElementById('closedModelsSearchInput');
        if (sInp) sInp.value = '';
        renderClosedModelsResults();
        return;
      }

      if (t.id === 'deletePackingCardBtn' || t.closest('#deletePackingCardBtn')) {
        var delBtn = t.closest('#deletePackingCardBtn');
        var targetCid = (delBtn && delBtn.getAttribute('data-delete-card-id')) || (getCurrentWs().activeCardId);
        var wsDel = getCurrentWs();
        var cardDel = wsDel.packingCards.find(function (c) { return c.cardId === targetCid; });
        if (!cardDel) {
          STATE.packingDeleteNotice = { type: 'err', text: 'تعذر تنفيذ الحذف: بطاقة الباكينج المحددة غير موجودة أو غير متاحة.' };
          renderPacking();
          return;
        }
        var typeLblDel = E.getTemplateLabel(cardDel.templateType);
        openConfirmModal(
          'تأكيد حذف الباكينج',
          'هل تريد حذف هذا الباكينج نهائيًا؟\n\n' +
            '• اسم الموديل: ' + (cardDel.modelName || cardDel.shortCode) + '\n' +
            '• رقم الموديل: ' + cardDel.shortCode + '\n' +
            '• نوع الباكينج: ' + typeLblDel + '\n\n' +
            'سيتم حذف بيانات هذا الباكينج وسجل الإغلاق المرتبط به فقط، مع الاحتفاظ بسجل عمليات الفتح كما هو وعدم المساس بأي باكينج آخر أو بيانات الموديلات الأخرى.',
          function () {
            var wsCurrD = getCurrentWs();
            var snap = {
              packingCards: wsCurrD.packingCards,
              activeCardId: wsCurrD.activeCardId,
              seenClosedAlerts: wsCurrD.seenClosedAlerts,
              retainedPackingOpenLogs: wsCurrD.retainedPackingOpenLogs
            };
            var resDelCard = E.deletePackingCard(wsCurrD, cardDel.cardId);
            if (!resDelCard.ok) {
              STATE.packingDeleteNotice = { type: 'err', text: resDelCard.error || 'حدث خطأ أثناء حذف الباكينج؛ لم يتم تنفيذ الحذف.' };
              renderPacking();
              return;
            }
            deletePackingCardsFromSupabase([cardDel.cardId]).catch(function (e) { console.warn('Delete card DB note:', e); });
            wsCurrD.packingCards = resDelCard.packingCards;
            wsCurrD.activeCardId = resDelCard.activeCardId;
            wsCurrD.seenClosedAlerts = resDelCard.seenClosedAlerts;
            wsCurrD.retainedPackingOpenLogs = resDelCard.retainedPackingOpenLogs;
            if (!saveState()) {
              wsCurrD.packingCards = snap.packingCards;
              wsCurrD.activeCardId = snap.activeCardId;
              wsCurrD.seenClosedAlerts = snap.seenClosedAlerts;
              wsCurrD.retainedPackingOpenLogs = snap.retainedPackingOpenLogs;
              saveState();
              STATE.packingDeleteNotice = { type: 'err', text: 'فشل حفظ التغييرات محليًا؛ تم إلغاء حذف الباكينج للحفاظ على سلامة البيانات.' };
              renderPacking();
              return;
            }
            if (STATE.lastClosedNoticeCardId === resDelCard.deletedCardId) {
              STATE.lastClosedNoticeCardId = null;
            }
            STATE.packingDeleteNotice = {
              type: 'ok',
              text: 'تم حذف باكينج الموديل «' + resDelCard.deletedShortCode + ' — ' + resDelCard.deletedModelName + '» (' + resDelCard.deletedTemplateLabel + ') وسجل الإغلاق المرتبط به (' + fmtInt(resDelCard.removedCloseLogsCount) + ' قيد إغلاق)، مع الاحتفاظ بسجل عمليات الفتح (' + fmtInt(resDelCard.retainedOpenLogsCount) + ' عملية فتح) وبقية الباكينجات كما هي.'
            };
            renderAll();
          }
        );
        return;
      }

      // Close / Reopen active Packing card
      // أزرار التصدير في «الموديلات المغلقة» بلا id، فكانت لا تفعل شيئًا. نربطها بنفس المسار.
      var expXlBtn = t.closest('#exportCardExcelBtn, [data-export-card-id]');
      if (expXlBtn) {
        exportPackingCardToExcel(expXlBtn.getAttribute('data-export-card-id'));
        return;
      }
      var expPdfBtn = t.closest('#exportCardPdfBtn, [data-pdf-card-id]');
      if (expPdfBtn) {
        exportPackingCardPdf(expPdfBtn.getAttribute('data-pdf-card-id'));
        return;
      }
      if (t.id === 'saveCardBtn') {
        var wsSv = getCurrentWs();
        var cardSv = (wsSv.packingCards || []).filter(function (c) { return c.cardId === t.getAttribute('data-save-card-id'); })[0];
        t.disabled = true;
        persistPackingCardToSupabase(cardSv).then(function () {
          t.disabled = false;
          if (ctx && ctx.toast) ctx.toast('تم حفظ الباكينج في قاعدة البيانات.');
        }).catch(function (e) {
          t.disabled = false;
          alert('فشل حفظ الباكينج: ' + ((e && e.message) || e));
        });
        return;
      }
      if (t.id === 'closeCardBtn') {
        var wsClose = getCurrentWs();
        if (wsClose && wsClose.activeCardId) {
          closeAndPresentPackingCard(wsClose.activeCardId, {
            closedByName: STATE.user.name,
            switchToClosed: true,
            toast: true
          });
        }
        return;
      }
      if (t.id === 'reopenCardBtn') {
        var ws2 = getCurrentWs();
        var reg2 = buildRegistryForWorkspace(ws2);
        var idx = ws2.packingCards.findIndex(function (c) { return c.cardId === ws2.activeCardId; });
        if (idx !== -1) {
          if (!canDo('ops.packing.edit')) {
            alert('غير مصرّح لك بتغيير حالة إغلاق الباكينج.');
            return;
          }
          var res = E.reopenPackingCard(ws2.packingCards[idx], getEnrichedPulls(), STATE.user, null, reg2);
          if (res.ok) {
            t.disabled = true;
            res.card.alarmHiddenForClosedAt = null;
            persistPackingCardToSupabase(res.card).then(function () {
              ws2.packingCards[idx] = res.card;
              if (STATE.lastClosedNoticeCardId === res.card.cardId) STATE.lastClosedNoticeCardId = null;
              STATE.pendingFullCardId = res.card.cardId;
              STATE.activeTab = 'pending';
              return syncSilioModelDoneFromPacking(res.card.shortCode, false);
            }).then(function () {
              saveState();
              if (ctx && ctx.toast) {
                ctx.toast('تمت إعادة فتح الباكينج وانتقل الموديل #' + res.card.shortCode + ' إلى «الموديلات المعلقة».');
              }
              renderAll();
            }).catch(function (err) {
              t.disabled = false;
              alert('تعذر حفظ إعادة فتح الباكينج في قاعدة البيانات: ' + ((err && err.message) || err));
            });
          }
        }
        return;
      }

      // Resolve records that arrived while closed
      var pendBtn = t.closest('[data-resolve-pending]');
      if (pendBtn) {
        var ws3 = getCurrentWs();
        var idx3 = ws3.packingCards.findIndex(function (c) { return c.cardId === ws3.activeCardId; });
        if (idx3 !== -1) {
          var ids = (pendBtn.getAttribute('data-pending-ids') || '').split(',').filter(Boolean);
          var decision = pendBtn.getAttribute('data-resolve-pending');
          var nextC3 = E.resolvePendingWhileClosed(ws3.packingCards[idx3], ids, decision);
          persistPackingCardToSupabase(nextC3).then(function () {
            ws3.packingCards[idx3] = nextC3;
            renderPacking();
          }).catch(function (e) { alert('فشل الحفظ في Supabase: ' + ((e && e.message) || e)); });
        }
        return;
      }

      // Clear audit lock log (Admin only with explicit confirmation)
      if (t.id === 'clearLockLogBtn') {
        if (STATE.user.role !== 'admin') return;
        openConfirmModal(
          'تأكيد مسح سجل الفتح والإغلاق',
          'سيتم مسح جميع سجلات عمليات الإغلاق وإعادة الفتح لهذه البطاقة نهائيًا (مع بقاء كميات الباكينج كما هي). هل أنت متأكد؟',
          function () {
            var ws4 = getCurrentWs();
            var idx4 = ws4.packingCards.findIndex(function (c) { return c.cardId === ws4.activeCardId; });
            if (idx4 !== -1) {
              var res = E.clearPackingLockLog(ws4.packingCards[idx4], STATE.user, true);
              if (res.ok) {
                ws4.packingCards[idx4] = res.card;
                saveState();
                renderPacking();
              }
            }
          }
        );
        return;
      }

      // Manual Packing Editing: Add new item, Edit manual item, Delete manual item, Edit row, Delete row
      if (t.id === 'openAddManualItemBtn') {
        var wsMan = getCurrentWs();
        var cardMan = wsMan.packingCards.find(function (c) { return c.cardId === wsMan.activeCardId; });
        if (cardMan) openManualItemModal(cardMan, null);
        return;
      }

      var editItemBtn = t.closest('[data-edit-manual-item]');
      if (editItemBtn) {
        var wsEI = getCurrentWs();
        var cardEI = wsEI.packingCards.find(function (c) { return c.cardId === wsEI.activeCardId; });
        if (cardEI && cardEI.manualEdits && cardEI.manualEdits.manualItems) {
          var foundItem = cardEI.manualEdits.manualItems.find(function (mi) { return mi.id === editItemBtn.getAttribute('data-edit-manual-item'); });
          if (foundItem) openManualItemModal(cardEI, foundItem);
        }
        return;
      }

      var delItemBtn = t.closest('[data-delete-manual-item]');
      if (delItemBtn) {
        var wsDI = getCurrentWs();
        var idxDI = wsDI.packingCards.findIndex(function (c) { return c.cardId === wsDI.activeCardId; });
        if (idxDI !== -1) {
          var resDI = E.deleteManualPackingItem(wsDI.packingCards[idxDI], delItemBtn.getAttribute('data-delete-manual-item'), STATE.user);
          if (resDI.ok) {
            persistPackingCardToSupabase(resDI.card).then(function () {
              wsDI.packingCards[idxDI] = resDI.card;
              renderPacking();
            }).catch(function (e) { alert('فشل الحفظ في Supabase: ' + ((e && e.message) || e)); });
          }
        }
        return;
      }

      var editRowBtn = t.closest('[data-edit-packing-row]');
      if (editRowBtn) {
        var wsER = getCurrentWs();
        var regER = buildRegistryForWorkspace(wsER);
        var cardER = wsER.packingCards.find(function (c) { return c.cardId === wsER.activeCardId; });
        if (cardER) {
          var compER = E.computePackingCardState(cardER, getEnrichedPulls(), regER);
          openEditRowModal(cardER, compER, editRowBtn.getAttribute('data-edit-packing-row'));
        }
        return;
      }

      var delRowBtn = t.closest('[data-delete-packing-row]');
      if (delRowBtn) {
        var delClr = delRowBtn.getAttribute('data-delete-packing-row');
        var wsDR = getCurrentWs();
        var regDR = buildRegistryForWorkspace(wsDR);
        var idxDR = wsDR.packingCards.findIndex(function (c) { return c.cardId === wsDR.activeCardId; });
        if (idxDR !== -1) {
          var resDR = E.deletePackingColorRow(wsDR.packingCards[idxDR], getEnrichedPulls(), delClr, STATE.user, null, regDR);
          if (resDR.ok) {
            wsDR.packingCards[idxDR] = resDR.card;
            saveState();
            renderPacking();
          }
        }
        return;
      }

      if (t.id === 'cancelManualModalBtn') {
        document.getElementById('manualPackingModal').hidden = true;
        return;
      }

      if (t.id === 'openCreateNewModelPackingBtn') {
        var newForm = document.getElementById('createNewModelPackingForm');
        var errBoxNew = document.getElementById('createNewModelError');
        if (newForm) newForm.reset();
        if (errBoxNew) {
          errBoxNew.hidden = true;
          errBoxNew.textContent = '';
        }
        document.getElementById('createNewModelPackingModal').hidden = false;
        return;
      }
      if (t.id === 'cancelNewModelPackingBtn') {
        document.getElementById('createNewModelPackingModal').hidden = true;
        return;
      }

      // Posting Workflow («ترحيل الشغل» — كلي أو جزئي أو سجل منفرد) & Rollback («إلغاء آخر ترحيل»)
      if (t.id === 'togglePostedArchiveManageBtn') {
        STATE.postedArchiveManageOpen = !STATE.postedArchiveManageOpen;
        renderPulls();
        return;
      }
      if (t.id === 'postWorkBtn') {
        var selPendPost = getSelArr('pendingPulls');
        var allPendCount = getPendingEnrichedPulls().length;
        if (selPendPost.length > 0 && selPendPost.length < allPendCount) {
          openPostReviewModal(selPendPost.slice());
        } else {
          openPostReviewModal(null);
        }
        return;
      }
      if (t.id === 'postSelectedPendingPullsBtn') {
        var selPendBtnIds = getSelArr('pendingPulls');
        if (selPendBtnIds.length === 0) return;
        openPostReviewModal(selPendBtnIds.slice());
        return;
      }
      var postOnePullBtn = t.closest('[data-post-one-pull]');
      if (postOnePullBtn) {
        var onePostId = postOnePullBtn.getAttribute('data-post-one-pull');
        if (onePostId) openPostReviewModal([onePostId]);
        return;
      }
      if (t.id === 'cancelPostBtn') {
        STATE.pendingPostTargetIds = null;
        document.getElementById('postReviewModal').hidden = true;
        return;
      }
      if (t.id === 'confirmPostBtn') {
        var wsP = getCurrentWs();
        var postTargets = STATE.pendingPostTargetIds;
        var prevSnapP = {
          pulls: wsP.pulls,
          packingCards: wsP.packingCards,
          postingBatches: wsP.postingBatches,
          postingAuditLog: wsP.postingAuditLog
        };
        if (!canDo('ops.pulls.post')) {
          alert('غير مصرّح لك بترحيل الشغل إلى الإنتاج.');
          return;
        }
        // التحقق الصارم: عدم إسقاط أي كمية مؤهلة للباكينج في حال عدم وجود بطاقة باكينج مطابقة
        var pendToCheck = E.getPendingDailyPulls(wsP.pulls || []);
        if (Array.isArray(postTargets) && postTargets.length > 0) {
          var tSetChk = Object.create(null);
          postTargets.forEach(function (id) { tSetChk[id] = true; });
          pendToCheck = pendToCheck.filter(function (r) { return r && tSetChk[r.id]; });
        }
        var enrCheck = E.enrichPullRecords(pendToCheck);
        var missingCardCodes = [];
        enrCheck.forEach(function (er) {
          if (!er || !er.includedInPacking) return;
          var tgt = E.resolveTargetPackingForRecord(er, wsP);
          if (!tgt.ok || !tgt.targetCards || tgt.targetCards.length === 0) {
            var codeLbl = er.shortCode || er.modelNumberNormalized || 'غير محدد';
            if (missingCardCodes.indexOf(codeLbl) === -1) missingCardCodes.push(codeLbl);
          }
        });
        if (missingCardCodes.length > 0) {
          STATE.dailyNotice = {
            type: 'err',
            text: 'تعذر الترحيل لمنع فقد الكميات: لا توجد بطاقة باكينج مطابقة للموديلات التالية في هذا الموسم (' + missingCardCodes.join('، ') + '). أنشئ أو زامن بطاقة الباكينج أولاً ثم أعد المحاولة.'
          };
          document.getElementById('postReviewModal').hidden = true;
          renderPulls();
          return;
        }

        var resP = E.confirmPostingBatch(wsP, STATE.user, null, postTargets);
        var finalizeLocalPost = function () {
          STATE.pendingPostTargetIds = null;
          document.getElementById('postReviewModal').hidden = true;
          wsP.pulls = resP.pulls;
          if (Array.isArray(resP.packingCards)) wsP.packingCards = resP.packingCards;
          wsP.postingBatches = resP.postingBatches;
          wsP.postingAuditLog = resP.postingAuditLog;
          clearSelGroup('pendingPulls');
          STATE.postedArchiveManageOpen = false;
          STATE.dailyNotice = {
            type: 'ok',
            text: 'تم «ترحيل الشغل» وحفظه نهائيًا في Supabase للدفعة #' + resP.batch.batchNumber + ' (' + resP.batch.recordsCount + ' سجل / ' + fmtInt(resP.batch.piecesSum) + ' قطعة / ' + fmtInt(resP.batch.totalUnifiedSum) + ' TOTAL).'
          };
          if (ctx && ctx.toast) ctx.toast('تم ترحيل وحفظ ' + resP.batch.recordsCount + ' سجل في Supabase بنجاح.');
          loadSeasonFromSupabase(getActiveSeasonKey()).then(function () { renderAll(); });
        };
        if (resP.ok && (!resP.verification || resP.verification.ok)) {
          if (ctx && ctx.BE && typeof ctx.BE.opsPostBatch === 'function') {
            t.disabled = true;
            var sKeyPost = getActiveSeasonKey();
            var postBatchId = (resP.batch && (resP.batch.batchId || resP.batch.id)) || null;
            var postIdSet = Object.create(null);
            (resP.batch.recordIds || []).forEach(function (rid) { postIdSet[rid] = true; });
            var batchRecordsJson = E.enrichPullRecords((wsP.pulls || []).filter(function (r) { return r && postIdSet[r.id]; }));
            Promise.resolve().then(function () {
              return ctx.BE.opsPostBatch(sKeyPost, postBatchId, resP.batch.recordIds, batchRecordsJson, STATE.user.name);
            }).then(function (rpcRes) {
              t.disabled = false;
              if (rpcRes && rpcRes.ok === false) throw new Error(rpcRes.error || 'رفض الخادم عملية الترحيل.');
              finalizeLocalPost();
            }).catch(function (errRpc) {
              t.disabled = false;
              STATE.dailyNotice = {
                type: 'err',
                text: 'فشل حفظ الترحيل في Supabase: ' + ((errRpc && errRpc.message) || errRpc || 'خطأ غير معروف') + ' — لم تُحذف السجلات ويمكنك إعادة المحاولة.'
              };
              document.getElementById('postReviewModal').hidden = true;
              renderPulls();
            });
            return;
          }
          finalizeLocalPost();
          return;
        }
        STATE.pendingPostTargetIds = null;
        document.getElementById('postReviewModal').hidden = true;
        if (false) {
          if (!saveState()) {
            wsP.pulls = prevSnapP.pulls;
            wsP.packingCards = prevSnapP.packingCards;
            wsP.postingBatches = prevSnapP.postingBatches;
            wsP.postingAuditLog = prevSnapP.postingAuditLog;
            saveState();
            STATE.dailyNotice = {
              type: 'err',
              text: 'فشل حفظ بيانات الترحيل محليًا؛ تم إلغاء الترحيل للحفاظ على سلامة وتطابق الباكينج.'
            };
            renderPulls();
            return;
          }
          clearSelGroup('pendingPulls');
          STATE.postedArchiveManageOpen = false;
          var verCards = (resP.verification && resP.verification.verifiedCards) || [];
          var verNote = verCards.length > 0
            ? (' — تم التحقق الفعلي من التحديث داخل الباكينج: ' + verCards.map(function (vc) {
                if (vc.status === 'closed') {
                  return vc.templateLabel + ' #' + vc.shortCode + ' (مغلق — معلّقات +' + fmtInt(vc.pendingWhileClosedAdded) + ' ق)';
                }
                return vc.templateLabel + ' #' + vc.shortCode + ' (+' + fmtInt(vc.addedRawPieces) + ' ق' + (vc.addedKafaaPieces > 0 ? ' منها ' + fmtInt(vc.addedKafaaPieces) + ' كفاءة' : '') + ')';
              }).join('، ') + '.')
            : '';
          STATE.dailyNotice = {
            type: 'ok',
            text: (resP.isPartial
              ? ('تم «ترحيل الشغل» (ترحيل جزئي) بنجاح للدفعة #' + resP.batch.batchNumber + ' (' + resP.batch.recordsCount + ' سجل / ' + fmtInt(resP.batch.piecesSum) + ' قطعة / ' + fmtInt(resP.batch.totalUnifiedSum) + ' TOTAL). اختفت السجلات المُرحّلة من قائمة «سحب السيستم» وانتقلت إلى وجهاتها، وتبقّى ' + fmtInt(resP.remainingPendingCount) + ' سجل غير مُرحّل في القائمة.')
              : ('تم «ترحيل الشغل» بنجاح للدفعة #' + resP.batch.batchNumber + ' (' + resP.batch.recordsCount + ' سجل / ' + fmtInt(resP.batch.piecesSum) + ' قطعة / ' + fmtInt(resP.batch.totalUnifiedSum) + ' TOTAL). انتقلت جميع السجلات إلى وجهاتها واختفت تمامًا من قائمة «سحب السيستم» اليومية.')) + verNote
          };
          renderAll();
        } else {
          STATE.dailyNotice = { type: 'err', text: resP.error || 'تعذر التحقق من وصول البيانات إلى الباكينج المستهدف؛ لم يُسجّل نجاح الترحيل.' };
          renderPulls();
        }
        return;
      }

      if (t.id === 'rollbackLastPostBtn') {
        var wsRB = getCurrentWs();
        var checkRB = E.canRollbackLastBatch(wsRB, null, STATE.user);
        if (!checkRB.allowed) return;
        openConfirmModal(
          'تأكيد إلغاء آخر ترحيل',
          'سيتم التراجع عن آخر عملية ترحيل اليوم فقط (#' + checkRB.batch.batchNumber + ': ' + checkRB.batch.recordsCount + ' سجل / ' + checkRB.batch.piecesSum + ' قطعة)، وإعادة سجلاتها إلى قائمة سحب السيستم اليومية بحالتها الأصلية، وعكس آثار الترحيل على الوجهات دون المساس بأي تعديلات يدوية سابقة. هل تريد المتابعة؟',
          function () {
            var wsCurr = getCurrentWs();
            var resRB = E.rollbackLastPostingBatch(wsCurr, STATE.user);
            var applyLocalRb = function () {
              clearSelGroup('pendingPulls');
              STATE.dailyNotice = {
                type: 'ok',
                text: 'تم «إلغاء آخر ترحيل» وحفظه في Supabase بنجاح وعادت السجلات إلى قائمة السحب اليومية بحالتها الأصلية.'
              };
              if (ctx && ctx.toast) ctx.toast('تم إلغاء آخر دفعة بنجاح وعادت السجلات إلى القائمة اليومية.');
              loadSeasonFromSupabase(getActiveSeasonKey()).then(function () { renderAll(); });
            };
            if (resRB.ok) {
              if (ctx && ctx.BE && typeof ctx.BE.opsRollbackBatch === 'function') {
                var sKeyRb = getActiveSeasonKey();
                var targetBatchId = (resRB.rolledBackBatch && (resRB.rolledBackBatch.batchId || resRB.rolledBackBatch.id)) ||
                                    (checkRB.batch && (checkRB.batch.batchId || checkRB.batch.id)) || null;
                Promise.resolve().then(function () {
                  return ctx.BE.opsRollbackBatch(sKeyRb, targetBatchId, STATE.user.name);
                }).then(function (rpcRes) {
                  if (rpcRes && rpcRes.ok === false) throw new Error(rpcRes.error || 'رفض الخادم عملية إلغاء الترحيل.');
                  applyLocalRb();
                }).catch(function (errRb) {
                  STATE.dailyNotice = { type: 'err', text: 'تعذر إلغاء الترحيل في قاعدة البيانات: ' + ((errRb && errRb.message) || errRb || 'خطأ غير معروف') };
                  renderAll();
                });
              } else {
                applyLocalRb();
              }
            } else {
              STATE.dailyNotice = { type: 'err', text: resRB.error };
              renderPulls();
            }
          }
        );
        return;
      }

      if (t.id === 'clearPendingPullsBtn') {
        var wsClr = getCurrentWs();
        var pendList = E.getPendingDailyPulls(wsClr.pulls);
        if (pendList.length === 0) return;
        var enrichedPend = E.enrichPullRecords(pendList);
        var pendSum = E.summarizePullRecordsTotal(enrichedPend, buildRegistryForWorkspace(wsClr));
        openConfirmModal(
          'تأكيد مسح السجلات غير المُرحّلة',
          'سيتم مسح جميع السجلات الموجودة في قائمة السحب اليومية غير المُرحّلة فقط:\n\n' +
            '• عدد السجلات: ' + fmtInt(pendSum.recordsCount) + ' سجل\n' +
            '• إجمالي الكمية: ' + fmtInt(pendSum.qtySum) + ' | القطع الأصلية: ' + fmtInt(pendSum.rawTotalPieces) + ' قطعة\n' +
            '• TOTAL غير المُرحّل: ' + fmtInt(pendSum.totalUnified) + '\n\n' +
            'لن تُمس السجلات التي سبق ترحيلها أو سجل الترحيل والتراجع أو الأرشيف أو إنتاج التشغيل أو الباكينج أو ملف Excel الأصلي. هل تريد تأكيد المسح؟',
          function () {
            var wsCurrC = getCurrentWs();
            var prevPulls = wsCurrC.pulls;
            var resClr = E.clearPendingDailyPulls(prevPulls);
            if (!resClr.ok) {
              STATE.dailyNotice = { type: 'err', text: resClr.error };
              renderPulls();
              return;
            }
            var clearedIds = E.getPendingDailyPulls(prevPulls).map(function (r) { return r.id; });
            deletePendingPullsFromSupabase(clearedIds).then(function () {
              wsCurrC.pulls = resClr.pulls;
              STATE.dailyNotice = {
                type: 'ok',
                text: 'تم مسح ' + fmtInt(resClr.clearedCount) + ' سجل غير مُرحّل (' + fmtInt(resClr.clearedPiecesSum) + ' قطعة / ' + fmtInt(resClr.clearedUnifiedTotal) + ' TOTAL) من قاعدة البيانات، مع الإبقاء الكامل على السجلات المُرحّلة.'
              };
              renderAll();
            }).catch(function (err) {
              STATE.dailyNotice = { type: 'err', text: 'فشل مسح السجلات المعلقة من قاعدة البيانات: ' + ((err && err.message) || err) };
              renderPulls();
            });
          }
        );
        return;
      }

      function runConfirmedPullsDelete(targetIds, title, summaryMsg) {
        if (!targetIds || targetIds.length === 0) return;
        var wsPre = getCurrentWs();
        var preById = Object.create(null);
        (wsPre.pulls || []).forEach(function (r) { if (r) preById[r.id] = r; });
        var postedTargets = targetIds.filter(function (id) { return preById[id] && preById[id].postingStatus !== 'pending'; });
        var pendingTargets = targetIds.filter(function (id) { return preById[id] && preById[id].postingStatus === 'pending'; });
        var msgFinal = postedTargets.length > 0
          ? ('سيتم حذف ' + fmtInt(postedTargets.length) + ' سجل مُرحّل من شيت «سحب السيستم» فقط، ولن يعود بعد التحديث.\n\nالسجلات التي انتقلت إلى «إنتاج التشغيل» تبقى هناك ولا يمكن حذفها إلا من شيت «إنتاج التشغيل» نفسه.' +
             (pendingTargets.length > 0 ? ('\n\nكما سيتم حذف ' + fmtInt(pendingTargets.length) + ' سجل غير مُرحّل نهائيًا.') : ''))
          : summaryMsg;
        openConfirmModal(title, msgFinal, function () {
          var wsDP = getCurrentWs();
          if (postedTargets.length > 0) {
            var hid = (wsDP.pullsHiddenIds || []).slice();
            postedTargets.forEach(function (id) { if (hid.indexOf(id) === -1) hid.push(id); });
            wsDP.pullsHiddenIds = hid;
            persistDeletedRecords(postedTargets, 'pulls');
          }
          if (pendingTargets.length === 0) {
            clearSelGroup('postedPulls');
            STATE.dailyNotice = { type: 'ok', text: 'تم حذف ' + fmtInt(postedTargets.length) + ' سجل من شيت «سحب السيستم» فقط. بقيت السجلات المنقولة في «إنتاج التشغيل» والباكينج كما هي.' };
            saveState();
            renderAll();
            return;
          }
          targetIds = pendingTargets;
          var resDP = E.deletePullRecordsByIds(wsDP, targetIds);
          if (!resDP.ok) {
            STATE.dailyNotice = { type: 'err', text: resDP.error };
            renderPulls();
            return;
          }
          persistDeletedRecords(targetIds, 'all');
          deletePendingPullsFromSupabase(targetIds).then(function () {
            wsDP.pulls = resDP.pulls;
            wsDP.opsDeletedRecordIds = resDP.opsDeletedRecordIds;
            wsDP.postingBatches = resDP.postingBatches;
            wsDP.packingCards = resDP.packingCards;
            clearSelGroup('pendingPulls');
            clearSelGroup('postedPulls');
            STATE.dailyNotice = {
              type: 'ok',
              text: 'تم حذف ' + fmtInt(resDP.deletedCount) + ' سجل من قاعدة البيانات وتحديث الإجماليات والباكينج وإنتاج التشغيل.'
            };
            renderAll();
          }).catch(function (err) {
            STATE.dailyNotice = { type: 'err', text: 'فشل حذف السجلات من قاعدة البيانات: ' + ((err && err.message) || err) };
            renderPulls();
          });
        });
      }

      function runConfirmedCardsDelete(cardIds, title, summaryMsg) {
        if (!cardIds || (Array.isArray(cardIds) && cardIds.length === 0)) return;
        openConfirmModal(title, summaryMsg, function () {
          var wsDC = getCurrentWs();
          var snapDC = {
            packingCards: wsDC.packingCards,
            activeCardId: wsDC.activeCardId,
            seenClosedAlerts: wsDC.seenClosedAlerts,
            retainedPackingOpenLogs: wsDC.retainedPackingOpenLogs
          };
          var resDC = E.deleteMultiplePackingCards(wsDC, cardIds);
          if (!resDC.ok) {
            STATE.packingDeleteNotice = { type: 'err', text: resDC.error || 'تعذر حذف البطاقات المحددة.' };
            renderAll();
            return;
          }
          var delIdsDb = cardIds === 'ALL' ? (snapDC.packingCards || []).map(function (x) { return x.cardId; }) : (Array.isArray(cardIds) ? cardIds : [cardIds]);
          deletePackingCardsFromSupabase(delIdsDb).catch(function (e) { console.warn('Delete cards DB note:', e); });
          wsDC.packingCards = resDC.packingCards;
          wsDC.activeCardId = resDC.activeCardId;
          wsDC.seenClosedAlerts = resDC.seenClosedAlerts;
          wsDC.retainedPackingOpenLogs = resDC.retainedPackingOpenLogs;
          clearSelGroup('packingCards');
          clearSelGroup('closedCards');
          clearSelGroup('packingColors');
          clearSelGroup('packingManualItems');
          clearSelGroup('packingLockLogs');
          if (!saveState()) {
            wsDC.packingCards = snapDC.packingCards;
            wsDC.activeCardId = snapDC.activeCardId;
            wsDC.seenClosedAlerts = snapDC.seenClosedAlerts;
            wsDC.retainedPackingOpenLogs = snapDC.retainedPackingOpenLogs;
            saveState();
            STATE.packingDeleteNotice = { type: 'err', text: 'فشل الحفظ المحلي أثناء الحذف.' };
            renderAll();
            return;
          }
          if (Array.isArray(cardIds) && cardIds.indexOf(STATE.lastClosedNoticeCardId) !== -1 || cardIds === 'ALL') {
            STATE.lastClosedNoticeCardId = null;
          }
          STATE.packingDeleteNotice = {
            type: 'ok',
            text: 'تم حذف ' + fmtInt(resDC.deletedCount) + ' بطاقة باكينج مع سجلات الإغلاق المرتبطة (' + fmtInt(resDC.removedCloseLogsCount) + ') والاحتفاظ بسجل عمليات الفتح (' + fmtInt(resDC.retainedOpenLogsCount) + ') وتحديث الواجهة والإنذارات.'
          };
          renderAll();
        });
      }

      // Single / Batch / Full Delete System Pulls (pending & posted/basic)
      var delOnePullBtn = t.closest('[data-delete-one-pull]');
      if (delOnePullBtn) {
        var pidOne = delOnePullBtn.getAttribute('data-delete-one-pull');
        var wsP1 = getCurrentWs();
        var recOne = (wsP1.pulls || []).find(function (r) { return r && r.id === pidOne; });
        if (!recOne) return;
        var enrOne = E.enrichPullRecords([recOne])[0];
        var typeDesc = recOne.postingStatus === 'pending'
          ? 'سجل يومي غير مُرحّل'
          : (recOne.postingBatchId === 'baseline' ? 'سجل بيانات أساسية' : 'سجل مُرحّل');
        runConfirmedPullsDelete(
          [pidOne],
          'تأكيد حذف سجل من «سحب السيستم»',
          'سيتم حذف السجل التالي نهائيًا (' + typeDesc + '):\n\n' +
            '• المستند: ' + (enrOne.docNoNormalized || '—') + ' | التاريخ: ' + (enrOne.docDateNormalized || '—') + '\n' +
            '• الموديل: ' + enrOne.shortCode + ' (' + enrOne.itemNameNormalized + ') | اللون: ' + enrOne.colorNormalized + ' | المقاس: ' + enrOne.sizeNormalized + '\n' +
            '• الكمية الأصلية: ' + fmtInt(enrOne.totalPieces) + ' قطعة | TOTAL: ' + fmtInt(E.computeRecordUnifiedTotal(enrOne)) + '\n\n' +
            'سيتم تحديث جميع الإجماليات والباكينج وإنتاج التشغيل تلقائيًا. هل أنت متأكد؟'
        );
        return;
      }

      if (t.id === 'deleteSelectedPendingPullsBtn' || t.id === 'deleteSelectedPostedPullsBtn') {
        var isPendingDel = t.id === 'deleteSelectedPendingPullsBtn';
        var grpKeyP = isPendingDel ? 'pendingPulls' : 'postedPulls';
        var selPullIds = getSelArr(grpKeyP);
        if (selPullIds.length === 0) return;
        var wsSP = getCurrentWs();
        var selRecs = (wsSP.pulls || []).filter(function (r) { return r && selPullIds.indexOf(r.id) !== -1; });
        var selSum = E.summarizePullRecordsTotal(E.enrichPullRecords(selRecs), buildRegistryForWorkspace(wsSP));
        runConfirmedPullsDelete(
          selPullIds.slice(),
          isPendingDel ? 'تأكيد حذف السجلات المحددة من القائمة اليومية' : 'تأكيد حذف السجلات الأساسية/المُرحّلة المحددة',
          'سيتم حذف ' + fmtInt(selRecs.length) + ' سجلًا محددًا:\n• القطع الأصلية: ' + fmtInt(selSum.rawTotalPieces) + ' ق | TOTAL: ' + fmtInt(selSum.totalUnified) + '\n\nستبقى باقي السجلات غير المحددة كما هي، وسيتم تحديث الإجماليات والواجهات تلقائيًا. هل تريد تأكيد الحذف؟'
        );
        return;
      }

      if (t.id === 'clearAllPostedPullsBtn') {
        var wsCA = getCurrentWs();
        var postedAll = getPullsSheetPostedRows();
        if (postedAll.length === 0) return;
        var postedAllSum = E.summarizePullRecordsTotal(postedAll, buildRegistryForWorkspace(wsCA));
        openConfirmModal(
          'تأكيد مسح السجلات المُرحّلة من شيت «سحب السيستم»',
          'سيتم مسح ' + fmtInt(postedAll.length) + ' سجلًا مُرحّلًا (' + fmtInt(postedAllSum.rawTotalPieces) + ' قطعة | ' + fmtInt(postedAllSum.totalUnified) + ' TOTAL) من هذا الشيت فقط، ولن تعود بعد التحديث.\n\nالسجلات التي انتقلت إلى «إنتاج التشغيل» تبقى هناك ولا تُحذف إلا من شيت «إنتاج التشغيل» نفسه. هل تريد المتابعة؟',
          function () {
            var wsCurrA = getCurrentWs();
            var hidAll = (wsCurrA.pullsHiddenIds || []).slice();
            var hideIds = postedAll.map(function (r) { return r.id; });
            hideIds.forEach(function (id) { if (hidAll.indexOf(id) === -1) hidAll.push(id); });
            wsCurrA.pullsHiddenIds = hidAll;
            persistDeletedRecords(hideIds, 'pulls');
            var resCA = { deletedCount: hideIds.length };
            clearSelGroup('postedPulls');
            saveState();
            STATE.dailyNotice = {
              type: 'ok',
              text: 'تم مسح السجلات المُرحّلة من شيت «سحب السيستم» فقط (' + fmtInt(resCA.deletedCount) + ' سجلًا). بقيت السجلات المنقولة في «إنتاج التشغيل» والباكينج كما هي.'
            };
            renderAll();
          }
        );
        return;
      }

      if (t.id === 'clearAuditLogBtn') {
        openConfirmModal(
          'تأكيد مسح سجل العمليات',
          'سيتم مسح جميع قيود سجل العمليات فقط. لن يُحذف أي سجل في «سحب السيستم» أو «إنتاج التشغيل» أو «الباكينج»، ولن يعود السجل بعد التحديث.',
          function () {
            var wsAL = getCurrentWs();
            var idsAL = (wsAL.postingAuditLog || []).map(function (lg) { return lg && lg.id; }).filter(Boolean);
            persistDeletedRecords(idsAL, 'log');
            wsAL.postingAuditLog = [];
            clearSelGroup('postingLogs');
            saveState();
          }
        );
        return;
      }

      // Operations Batch & Clear-All Deletion
      if (t.id === 'deleteSelectedOpsRowsBtn') {
        var selRowKeys = getSelArr('opsRows');
        if (selRowKeys.length === 0) return;
        var fSelO = STATE.filters;
        var opsViewSel = E.aggregateOperationsProduction(getEnrichedOpsPulls(), {
          date: fSelO.opsDate, warehouse: fSelO.opsWarehouse, shortCode: fSelO.opsModel, modelType: fSelO.opsModelType, categoryKey: fSelO.opsCategory
        });
        var matchedOpsRows = opsViewSel.rows.filter(function (rw) { return selRowKeys.indexOf(rw.key) !== -1; });
        var recIdsBatch = [];
        var pcsBatch = 0;
        matchedOpsRows.forEach(function (rw) {
          pcsBatch += rw.totalAllPieces;
          (rw.recordIds || []).forEach(function (id) { recIdsBatch.push(id); });
        });
        if (recIdsBatch.length === 0) return;
        openConfirmModal(
          'تأكيد حذف السجلات المحددة من «إنتاج التشغيل»',
          'سيتم حذف ' + fmtInt(matchedOpsRows.length) + ' صفًا محددًا (' + fmtInt(recIdsBatch.length) + ' حركة مصدر / ' + fmtInt(pcsBatch) + ' قطعة) من شيت «إنتاج التشغيل» فقط دون المساس بسحب السيستم أو الباكينج.',
          function () {
            var wsOB = getCurrentWs();
            var resOB = E.markOperationsRecordsDeleted(wsOB.opsDeletedRecordIds, recIdsBatch);
            if (resOB.ok) removeProductionRecordsEverywhere(recIdsBatch);
            if (resOB.ok) {
              wsOB.opsDeletedRecordIds = resOB.opsDeletedRecordIds;
              resetPackingCardsForDeletedRecordIds(recIdsBatch);
              clearSelGroup('opsRows');
              STATE.opsNotice = { type: 'ok', text: 'تم حذف ' + fmtInt(matchedOpsRows.length) + ' سجل إنتاج محدد وتحديث إجماليات التشغيل وعمود إنتاج الترنج ×2.' };
              saveState();
              renderOps();
            }
          }
        );
        return;
      }

      if (t.id === 'clearAllOpsRowsBtn' || t.id === 'clearAllOpsRowsBtnPanel') {
        var activeOpsAll = getEnrichedOpsPulls();
        if (activeOpsAll.length === 0) return;
        var allOpsRecIds = activeOpsAll.map(function (r) { return r.id; });
        openConfirmModal(
          'تأكيد مسح جميع سجلات «إنتاج التشغيل»',
          'سيتم مسح جميع السجلات الحالية من شيت «إنتاج التشغيل» (' + fmtInt(allOpsRecIds.length) + ' حركة مصدر) فقط، مع بقاء «سحب السيستم» والباكينج كما هم.',
          function () {
            var wsOC = getCurrentWs();
            var resOC = E.markOperationsRecordsDeleted(wsOC.opsDeletedRecordIds, allOpsRecIds);
            if (resOC.ok) removeProductionRecordsEverywhere(allOpsRecIds);
            if (resOC.ok) {
              wsOC.opsDeletedRecordIds = resOC.opsDeletedRecordIds;
              resetPackingCardsForDeletedRecordIds(allOpsRecIds);
              clearSelGroup('opsRows');
              STATE.opsNotice = { type: 'ok', text: 'تم مسح جميع سجلات «إنتاج التشغيل» (' + fmtInt(allOpsRecIds.length) + ' سجل مصدر).' };
              saveState();
              renderOps();
            }
          }
        );
        return;
      }

      // Packing Cards Batch & Clear-All + Closed Alert Single Card Delete + Closed Tab Deletes
      if (t.id === 'deleteSelectedPackingCardsBtn') {
        var selCardIdsP = getSelArr('packingCards').slice();
        if (selCardIdsP.length === 0) return;
        runConfirmedCardsDelete(
          selCardIdsP,
          'تأكيد حذف بطاقات الباكينج المحددة',
          'سيتم حذف ' + fmtInt(selCardIdsP.length) + ' بطاقة باكينج محددة وسجلات الإغلاق المرتبطة بها فقط، مع الاحتفاظ بسجل عمليات الفتح.'
        );
        return;
      }

      if (t.id === 'clearAllPackingCardsBtn') {
        var allCardsCnt = getCurrentWs().packingCards.length;
        if (allCardsCnt === 0) return;
        runConfirmedCardsDelete(
          'ALL',
          'تأكيد مسح جميع بطاقات الباكينج',
          'سيتم مسح جميع بطاقات الباكينج في هذه المساحة (' + fmtInt(allCardsCnt) + ' بطاقة) وسجلات إغلاقها فقط، مع الاحتفاظ بسجل عمليات الفتح.'
        );
        return;
      }

      var delAlertOrClosedBtn = t.closest('[data-delete-alert-card]') || t.closest('[data-delete-closed-card-id]');
      if (delAlertOrClosedBtn) {
        var targetCidOne = delAlertOrClosedBtn.getAttribute('data-delete-alert-card') || delAlertOrClosedBtn.getAttribute('data-delete-closed-card-id');
        var cardOneObj = getCurrentWs().packingCards.find(function (c) { return c.cardId === targetCidOne; });
        if (!cardOneObj) return;
        runConfirmedCardsDelete(
          [targetCidOne],
          'تأكيد حذف الباكينج',
          'هل تريد حذف باكينج الموديل «' + cardOneObj.shortCode + ' — ' + (cardOneObj.modelName || '') + '» (' + E.getTemplateLabel(cardOneObj.templateType) + ') وسجل إغلاقه مع الاحتفاظ بسجل الفتح؟'
        );
        return;
      }

      if (t.id === 'deleteSelectedClosedCardsBtn') {
        var selClosedCids = getSelArr('closedCards').slice();
        if (selClosedCids.length === 0) return;
        runConfirmedCardsDelete(
          selClosedCids,
          'تأكيد حذف الباكينجات المغلقة المحددة',
          'سيتم حذف ' + fmtInt(selClosedCids.length) + ' بطاقة باكينج محددة وسجلات الإغلاق المرتبطة بها فقط.'
        );
        return;
      }

      if (t.id === 'clearAllClosedCardsBtn') {
        var wsCC = getCurrentWs();
        var regCC = buildRegistryForWorkspace(wsCC);
        var qCC = STATE.filters.closedModelsSearch || '';
        var groupsCC = E.getClosedModelsView(wsCC.packingCards, getEnrichedPulls(), qCC, regCC);
        var cidsCC = [];
        groupsCC.forEach(function (g) { g.cards.forEach(function (it) { if (it && it.cardId) cidsCC.push(it.cardId); }); });
        if (cidsCC.length === 0) return;
        runConfirmedCardsDelete(
          cidsCC,
          'تأكيد مسح الباكينجات المغلقة المعروضة',
          'سيتم حذف جميع بطاقات الباكينج المعروضة حاليًا في صفحة الموديلات المغلقة (' + fmtInt(cidsCC.length) + ' بطاقة) مع سجلات إغلاقها.'
        );
        return;
      }

      // Packing Colors Batch / Clear-All + Manual Items Batch / Clear-All + Card LockLogs + Card All Images
      if (t.id === 'deleteSelectedPackingColorsBtn' || t.id === 'clearAllPackingColorsBtn') {
        var wsPC2 = getCurrentWs();
        var regPC2 = buildRegistryForWorkspace(wsPC2);
        var idxPC2 = wsPC2.packingCards.findIndex(function (c) { return c.cardId === wsPC2.activeCardId; });
        if (idxPC2 === -1) return;
        var cardPC2 = wsPC2.packingCards[idxPC2];
        var enrPC2 = getEnrichedPulls();
        var colorsTarget = t.id === 'clearAllPackingColorsBtn'
          ? E.computePackingCardState(cardPC2, enrPC2, regPC2).rows.map(function (r) { return r.color; })
          : getSelArr('packingColors').slice();
        if (colorsTarget.length === 0) return;
        openConfirmModal(
          'تأكيد حذف صفوف الألوان من الباكينج',
          'سيتم حذف ' + fmtInt(colorsTarget.length) + ' لون/صف من بطاقة باكينج الموديل «' + cardPC2.shortCode + '» فقط دون المساس بسحب السيستم أو غيره.',
          function () {
            var wsRun = getCurrentWs();
            var idxRun = wsRun.packingCards.findIndex(function (c) { return c.cardId === cardPC2.cardId; });
            if (idxRun === -1) return;
            var resClrs = E.deletePackingColorRows(wsRun.packingCards[idxRun], getEnrichedPulls(), colorsTarget, STATE.user, null, buildRegistryForWorkspace(wsRun));
            if (resClrs.ok) {
              wsRun.packingCards[idxRun] = resClrs.card;
              clearSelGroup('packingColors');
              saveState();
              renderPacking();
            }
          }
        );
        return;
      }

      if (t.id === 'deleteSelectedManualItemsBtn' || t.id === 'clearAllManualItemsBtn') {
        var wsMI2 = getCurrentWs();
        var idxMI2 = wsMI2.packingCards.findIndex(function (c) { return c.cardId === wsMI2.activeCardId; });
        if (idxMI2 === -1) return;
        var cardMI2 = wsMI2.packingCards[idxMI2];
        var existingItems2 = (cardMI2.manualEdits && cardMI2.manualEdits.manualItems) || [];
        var miTargetIds = t.id === 'clearAllManualItemsBtn'
          ? existingItems2.map(function (x) { return x.id; })
          : getSelArr('packingManualItems').slice();
        if (miTargetIds.length === 0) return;
        openConfirmModal(
          'تأكيد حذف البنود اليدوية',
          'سيتم حذف ' + fmtInt(miTargetIds.length) + ' بندًا يدويًا من باكينج الموديل «' + cardMI2.shortCode + '» فقط.',
          function () {
            var wsRunM = getCurrentWs();
            var idxRunM = wsRunM.packingCards.findIndex(function (c) { return c.cardId === cardMI2.cardId; });
            if (idxRunM === -1) return;
            var resMI2 = E.deleteManualPackingItemsBatch(wsRunM.packingCards[idxRunM], miTargetIds, STATE.user);
            if (resMI2.ok) {
              wsRunM.packingCards[idxRunM] = resMI2.card;
              clearSelGroup('packingManualItems');
              saveState();
              renderPacking();
            }
          }
        );
        return;
      }

      var delCardLLBtn = t.closest('[data-delete-card-lock-log]');
      var delGroupLLBtn = t.closest('[data-delete-group-lock-log]');
      if (delCardLLBtn || delGroupLLBtn || t.id === 'deleteSelectedCardLockLogsBtn' || t.id === 'clearAllCardLockLogsBtn') {
        var wsLL = getCurrentWs();
        var targetCardIdLL = delGroupLLBtn ? delGroupLLBtn.getAttribute('data-card-id') : wsLL.activeCardId;
        var idxLL = wsLL.packingCards.findIndex(function (c) { return c.cardId === targetCardIdLL; });
        if (idxLL === -1) return;
        var llArg = delCardLLBtn
          ? [delCardLLBtn.getAttribute('data-delete-card-lock-log')]
          : (delGroupLLBtn
              ? [delGroupLLBtn.getAttribute('data-delete-group-lock-log')]
              : (t.id === 'clearAllCardLockLogsBtn' ? 'ALL' : getSelArr('packingLockLogs').slice()));
        if (Array.isArray(llArg) && llArg.length === 0) return;
        openConfirmModal(
          'تأكيد حذف سجل الإغلاق والفتح',
          llArg === 'ALL'
            ? 'سيتم مسح جميع سجلات الإغلاق وإعادة الفتح من بطاقة الموديل «' + wsLL.packingCards[idxLL].shortCode + '».'
            : 'سيتم حذف ' + fmtInt(llArg.length) + ' سجل من سجلات الإغلاق والفتح لهذه البطاقة.',
          function () {
            var wsRunL = getCurrentWs();
            var idxRunL = wsRunL.packingCards.findIndex(function (c) { return c.cardId === targetCardIdLL; });
            if (idxRunL === -1) return;
            var resLL = E.deletePackingCardLockLogs(wsRunL.packingCards[idxRunL], llArg);
            if (resLL.ok) {
              wsRunL.packingCards[idxRunL] = resLL.card;
              clearSelGroup('packingLockLogs');
              saveState();
              renderAll();
            }
          }
        );
        return;
      }

      if (t.id === 'deleteCardAllImagesBtn') {
        var wsCI = getCurrentWs();
        var idxCI = wsCI.packingCards.findIndex(function (c) { return c.cardId === wsCI.activeCardId; });
        if (idxCI === -1) return;
        var cardCI = wsCI.packingCards[idxCI];
        openConfirmModal(
          'تأكيد حذف كل صور الباكينج',
          'سيتم حذف صور أمر القص وصورة الموديل المخصصة من بطاقة باكينج «' + cardCI.shortCode + '» فقط.',
          function () {
            var wsRunI = getCurrentWs();
            var idxRunI = wsRunI.packingCards.findIndex(function (c) { return c.cardId === cardCI.cardId; });
            if (idxRunI === -1) return;
            var resCI = E.clearPackingCardImages(wsRunI.packingCards[idxRunI], buildRegistryForWorkspace(wsRunI), STATE.user);
            if (resCI.ok) {
              wsRunI.packingCards[idxRunI] = resCI.card;
              saveState();
              renderPacking();
            }
          }
        );
        return;
      }

      // Retained Open Logs Deletion (single / selected / clear all)
      var delRetBtn = t.closest('[data-delete-retained-open-log]');
      if (delRetBtn || t.id === 'deleteSelectedRetainedOpenLogsBtn' || t.id === 'clearAllRetainedOpenLogsBtn') {
        var retArg = delRetBtn
          ? [delRetBtn.getAttribute('data-delete-retained-open-log')]
          : (t.id === 'clearAllRetainedOpenLogsBtn' ? 'ALL' : getSelArr('retainedOpenLogs').slice());
        if (Array.isArray(retArg) && retArg.length === 0) return;
        openConfirmModal(
          'تأكيد حذف سجل عمليات الفتح المحفوظة',
          retArg === 'ALL'
            ? 'سيتم مسح جميع سجلات عمليات الفتح المحفوظة نهائيًا.'
            : 'سيتم حذف ' + fmtInt(retArg.length) + ' قيد من سجل عمليات الفتح المحفوظة.',
          function () {
            var wsRL = getCurrentWs();
            var resRL = E.deleteRetainedOpenLogs(wsRL.retainedPackingOpenLogs, retArg);
            if (resRL.ok) {
              wsRL.retainedPackingOpenLogs = resRL.retainedPackingOpenLogs;
              clearSelGroup('retainedOpenLogs');
              saveState();
              renderAll();
            }
          }
        );
        return;
      }

      // Model Registry Deletion (single / selected / section / all)
      var delRegEntryBtn = t.closest('[data-delete-registry-entry]');
      var clrRegSecBtn = t.closest('[data-clear-registry-section]');
      if (delRegEntryBtn || clrRegSecBtn || t.id === 'deleteSelectedRegistryModelsBtn' || t.id === 'clearAllRegistryModelsBtn') {
        var wsReg = getCurrentWs();
        var regTargets = 'ALL';
        var regMsg = 'سيتم مسح جميع الموديلات الأساسية في «نواقص الموديلات» و«موديلات مكتملة» مع صورها نهائيًا.';
        if (delRegEntryBtn) {
          var scReg = delRegEntryBtn.getAttribute('data-delete-registry-entry');
          var lkReg = delRegEntryBtn.getAttribute('data-list-key');
          regTargets = [{ listKey: lkReg, shortCode: scReg }];
          regMsg = 'هل تريد حذف الموديل الأساسي رقم «' + scReg + '» وصوره من القائمة؟';
        } else if (clrRegSecBtn) {
          var secKeyC = clrRegSecBtn.getAttribute('data-clear-registry-section');
          regTargets = (wsReg[secKeyC] || []).map(function (m) { return { listKey: secKeyC, shortCode: m.shortCode }; });
          regMsg = 'سيتم مسح جميع الموديلات المسجلة في هذه القائمة (' + fmtInt(regTargets.length) + ' موديلًا) مع صورها.';
        } else if (t.id === 'deleteSelectedRegistryModelsBtn') {
          regTargets = getSelArr('registryEntries').map(function (k) {
            var partsR = k.split('::');
            return { listKey: partsR[0], shortCode: partsR.slice(1).join('::') };
          });
          regMsg = 'سيتم حذف ' + fmtInt(regTargets.length) + ' موديلًا أساسيًا محددًا مع صوره نهائيًا.';
        }
        if (Array.isArray(regTargets) && regTargets.length === 0) return;
        openConfirmModal('تأكيد حذف بيانات الموديلات الأساسية', regMsg, function () {
          var wsRunR = getCurrentWs();
          var resRG = E.deleteModelRegistryEntries(wsRunR, regTargets);
          if (resRG.ok) {
            wsRunR.shortageModels = resRG.shortageModels;
            wsRunR.completedModels = resRG.completedModels;
            clearSelGroup('registryEntries');
            saveState();
            renderModelRegistryModalBody();
            renderAll();
          }
        });
        return;
      }

      // Global Wipe All Program Data Modal
      if (t.id === 'openWipeAllModalBtn') {
        var wInp = document.getElementById('wipeAllConfirmInput');
        var wOk = document.getElementById('confirmWipeAllBtn');
        var wModal = document.getElementById('wipeAllModal');
        if (wInp) wInp.value = '';
        if (wOk) wOk.disabled = true;
        if (wModal) wModal.hidden = false;
        if (wInp) setTimeout(function () { try { wInp.focus(); } catch (_) {} }, 20);
        return;
      }
      if (t.id === 'cancelWipeAllBtn') {
        document.getElementById('wipeAllModal').hidden = true;
        return;
      }
      if (t.id === 'confirmWipeAllBtn') {
        var wInpOk = document.getElementById('wipeAllConfirmInput');
        if (!wInpOk || E.cleanSpaces(wInpOk.value) !== 'مسح الكل') return;
        t.disabled = true;
        executeWipeAllProgramData().then(function () {
          var wModalClose = document.getElementById('wipeAllModal');
          if (wModalClose) wModalClose.hidden = true;
          if (wInpOk) wInpOk.value = '';
          STATE.dailyNotice = {
            type: 'ok',
            text: 'تم مسح جميع بيانات البرنامج التشغيلية والاختبارية والصور والسجلات بنجاح. البرنامج الآن نظيف تمامًا وجاهز للعمل من جديد.'
          };
          renderAll();
        });
        return;
      }

      if (t.id === 'triggerManualWipeImportBtn') {
        var mwInp = document.getElementById('manualWipeImportInput');
        if (mwInp) {
          mwInp.value = '';
          mwInp.click();
        }
        return;
      }

      // Confirm modal buttons
      if (t.id === 'confirmCancelBtn') {
        var ccb = STATE.confirmCancelCallback;
        closeConfirmModal();
        if (typeof ccb === 'function') ccb();
        return;
      }
      if (t.id === 'confirmThirdBtn') {
        var cb3 = STATE.confirmThirdCallback;
        closeConfirmModal();
        if (typeof cb3 === 'function') cb3();
        return;
      }
      if (t.id === 'confirmOkBtn') {
        var cb = STATE.confirmCallback;
        closeConfirmModal();
        if (typeof cb === 'function') cb();
        return;
      }

      // CSV import button (inside Add Pull modal) -> lands in daily pending list awaiting «ترحيل الشغل»
      if (t.id === 'importCsvBtn') {
        var csvAreaEl = document.getElementById('csvPasteArea');
        var csvFileEl = document.getElementById('csvFileInput');
        var txt = csvAreaEl ? csvAreaEl.value : '';
        var parsed = E.parsePullCsvText(txt);
        if (parsed.length > 0) {
          stageImportedRecordsAsPending(parsed, STATE.csvImportSource ? ('ملف ' + STATE.csvImportSource) : 'نص CSV');
          STATE.csvImportSource = null;
          if (csvAreaEl) csvAreaEl.value = '';
          if (csvFileEl) csvFileEl.value = '';
          document.getElementById('addPullModal').hidden = true;
          renderAll();
        }
        return;
      }

      // ================= PACKING & MODEL CARD IMAGE HANDLERS =================
      if (t.id === 'openModelRegistryModalBtn' || t.closest('[data-open-registry-modal]')) {
        renderModelRegistryModalBody();
        document.getElementById('modelRegistryModal').hidden = false;
        return;
      }
      if (t.id === 'closeModelRegistryModalBtn') {
        document.getElementById('modelRegistryModal').hidden = true;
        return;
      }

      var pickCardDevBtn = t.closest('[data-pick-device-card-image]');
      if (pickCardDevBtn) {
        var wsPC = getCurrentWs();
        if (!wsPC.activeCardId) return;
        STATE.pendingImageTarget = {
          targetType: 'card',
          cardId: wsPC.activeCardId,
          slot: pickCardDevBtn.getAttribute('data-pick-device-card-image')
        };
        var fInp1 = document.getElementById('packingImageFileInput');
        if (fInp1) {
          fInp1.value = '';
          fInp1.click();
        }
        return;
      }

      var pickModelDevBtn = t.closest('[data-pick-device-model-image]');
      if (pickModelDevBtn) {
        STATE.pendingImageTarget = {
          targetType: 'model',
          shortCode: pickModelDevBtn.getAttribute('data-pick-device-model-image'),
          slot: pickModelDevBtn.getAttribute('data-slot')
        };
        var fInp2 = document.getElementById('packingImageFileInput');
        if (fInp2) {
          fInp2.value = '';
          fInp2.click();
        }
        return;
      }

      var pickCardCamBtn = t.closest('[data-pick-camera-card-image]');
      if (pickCardCamBtn) {
        var wsCam = getCurrentWs();
        if (!wsCam.activeCardId) return;
        openCameraCaptureModalForTarget({
          targetType: 'card',
          cardId: wsCam.activeCardId,
          slot: pickCardCamBtn.getAttribute('data-pick-camera-card-image')
        });
        return;
      }

      var pickModelCamBtn = t.closest('[data-pick-camera-model-image]');
      if (pickModelCamBtn) {
        openCameraCaptureModalForTarget({
          targetType: 'model',
          shortCode: pickModelCamBtn.getAttribute('data-pick-camera-model-image'),
          slot: pickModelCamBtn.getAttribute('data-slot')
        });
        return;
      }

      if (t.id === 'captureCameraFrameBtn') {
        captureCameraFrameToPreview();
        return;
      }

      if (t.id === 'cancelCameraModalBtn') {
        stopActiveCameraStream();
        document.getElementById('cameraCaptureModal').hidden = true;
        return;
      }

      if (t.id === 'cancelPreviewImageBtn') {
        STATE.pendingImageDraft = null;
        document.getElementById('imagePreviewApproveModal').hidden = true;
        return;
      }

      if (t.id === 'chooseAnotherImageBtn') {
        var fInpRe = document.getElementById('packingImageFileInput');
        if (fInpRe && STATE.pendingImageTarget) {
          fInpRe.value = '';
          fInpRe.click();
        }
        return;
      }

      if (t.id === 'approvePreviewImageBtn') {
        var draft = STATE.pendingImageDraft;
        if (!draft || !draft.target) return;
        var approveBtnEl = document.getElementById('approvePreviewImageBtn');
        if (approveBtnEl) approveBtnEl.disabled = true;
        persistImageToLocalStore(draft).then(function (savedSpec) {
          var wsAp = getCurrentWs();
          var tgt = draft.target;
          var okApply = false;
          if (tgt.targetType === 'card') {
            var idxC = wsAp.packingCards.findIndex(function (c) { return c.cardId === tgt.cardId; });
            if (idxC !== -1) {
              var resC = E.setPackingCardCustomImage(wsAp.packingCards[idxC], tgt.slot, savedSpec, STATE.user);
              if (resC.ok) {
                wsAp.packingCards[idxC] = resC.card;
                okApply = true;
              } else {
                showPreviewErrorModal(tgt, resC.error);
              }
            }
          } else if (tgt.targetType === 'model') {
            var resMod = E.setModelRegistryImage(wsAp, tgt.shortCode, tgt.slot, savedSpec, STATE.user);
            if (resMod.ok) {
              wsAp[resMod.listKey] = resMod[resMod.listKey];
              okApply = true;
            } else {
              showPreviewErrorModal(tgt, resMod.error);
            }
          }
          if (okApply) {
            if (tgt.targetType === 'card' && ctx && ctx.BE && ctx.BE.sb && canDo('ops.packing.edit')) {
              try {
                var syncedCard = wsAp.packingCards.find(function (c) { return c.cardId === tgt.cardId || c.id === tgt.cardId; });
                if (syncedCard) {
                  syncedCard.images = syncedCard.images || {};
                  if (tgt.slot === 'modelPhoto') syncedCard.images.customModelPhoto = draft.dataUrl;
                  else if (tgt.slot === 'cuttingOrder') syncedCard.images.customCuttingOrder = draft.dataUrl;
                  persistPackingCardToSupabase(syncedCard).catch(function (e) { console.warn('Remote packing image sync note:', e); });
                }
              } catch (_) {}
            }
            STATE.pendingImageDraft = null;
            document.getElementById('imagePreviewApproveModal').hidden = true;
            if (ctx && ctx.toast) ctx.toast('تم حفظ وربط الصورة ببطاقة الباكينج في Supabase بنجاح.');
            renderPacking();
            var regModal = document.getElementById('modelRegistryModal');
            if (regModal && !regModal.hidden) renderModelRegistryModalBody();
          }
          if (approveBtnEl) approveBtnEl.disabled = false;
        });
        return;
      }

      var delCardImgBtn = t.closest('[data-delete-card-image]');
      if (delCardImgBtn) {
        var delSlot = delCardImgBtn.getAttribute('data-delete-card-image');
        var wsDCI = getCurrentWs();
        var regDCI = buildRegistryForWorkspace(wsDCI);
        var cardDCI = wsDCI.packingCards.find(function (c) { return c.cardId === wsDCI.activeCardId; });
        if (!cardDCI) return;
        var slotLblD = E.getPackingImageSlotLabel(delSlot);
        openConfirmModal(
          'تأكيد حذف ' + slotLblD,
          'هل تريد حذف «' + slotLblD + '» من بطاقة باكينج الموديل «' + cardDCI.shortCode + '» (' + E.getTemplateLabel(cardDCI.templateType) + ')؟\n\nلن يتأثر أي باكينج آخر أو صورة بطاقة الموديل الأصلية.',
          function () {
            var wsCurrI = getCurrentWs();
            var regCurrI = buildRegistryForWorkspace(wsCurrI);
            var idxDCI = wsCurrI.packingCards.findIndex(function (c) { return c.cardId === cardDCI.cardId; });
            if (idxDCI !== -1) {
              var resDCI = E.removePackingCardCustomImage(wsCurrI.packingCards[idxDCI], delSlot, STATE.user, regCurrI);
              if (resDCI.ok) {
                wsCurrI.packingCards[idxDCI] = resDCI.card;
                saveState();
                renderPacking();
              }
            }
          }
        );
        return;
      }

      var restoreImgBtn = t.closest('[data-restore-inherited-image]');
      if (restoreImgBtn) {
        var rSlot = restoreImgBtn.getAttribute('data-restore-inherited-image');
        var wsRI = getCurrentWs();
        var idxRI = wsRI.packingCards.findIndex(function (c) { return c.cardId === wsRI.activeCardId; });
        if (idxRI !== -1) {
          var resRI = E.restorePackingCardInheritedImage(wsRI.packingCards[idxRI], rSlot);
          if (resRI.ok) {
            wsRI.packingCards[idxRI] = resRI.card;
            saveState();
            renderPacking();
          }
        }
        return;
      }

      var delModelImgBtn = t.closest('[data-delete-model-image]');
      if (delModelImgBtn) {
        var dmCode = delModelImgBtn.getAttribute('data-delete-model-image');
        var dmSlot = delModelImgBtn.getAttribute('data-slot');
        var dmLbl = E.getPackingImageSlotLabel(dmSlot);
        openConfirmModal(
          'تأكيد حذف ' + dmLbl + ' من بطاقة الموديل',
          'هل تريد حذف «' + dmLbl + '» من بطاقة الموديل رقم «' + dmCode + '»؟ ستختفي من الباكينجات التي ترثها تلقائيًا دون مساس بالباكينجات ذات الصور المخصصة.',
          function () {
            var wsDM = getCurrentWs();
            var resDM = E.removeModelRegistryImage(wsDM, dmCode, dmSlot);
            if (resDM.ok) {
              wsDM[resDM.listKey] = resDM[resDM.listKey];
              saveState();
              renderPacking();
              renderModelRegistryModalBody();
            }
          }
        );
        return;
      }

      var zoomCardBtn = t.closest('[data-zoom-card-image]');
      if (zoomCardBtn) {
        var zSlot = zoomCardBtn.getAttribute('data-zoom-card-image');
        var wsZ = getCurrentWs();
        var regZ = buildRegistryForWorkspace(wsZ);
        var cardZ = wsZ.packingCards.find(function (c) { return c.cardId === wsZ.activeCardId; });
        if (cardZ) {
          var stZ = E.resolvePackingCardImageSlot(cardZ, zSlot, regZ);
          if (stZ.hasImage && stZ.image) {
            openImageLightbox(
              stZ.slotLabel + ' — موديل ' + cardZ.shortCode + ' (' + E.getTemplateLabel(cardZ.templateType) + ')',
              stZ.statusLabel + (stZ.image.fileName ? ' · ' + stZ.image.fileName : ''),
              stZ.image
            );
          }
        }
        return;
      }

      var zoomModelBtn = t.closest('[data-zoom-model-image]');
      if (zoomModelBtn) {
        var zmCode = zoomModelBtn.getAttribute('data-zoom-model-image');
        var zmSlot = zoomModelBtn.getAttribute('data-slot');
        var hitZM = E.findModelRegistryEntry(buildRegistryForWorkspace(getCurrentWs()), zmCode);
        if (hitZM.found && hitZM.entry && hitZM.entry.images && hitZM.entry.images[zmSlot]) {
          openImageLightbox(
            E.getPackingImageSlotLabel(zmSlot) + ' — بطاقة الموديل ' + zmCode + ' (' + hitZM.listLabel + ')',
            hitZM.entry.images[zmSlot].fileName || '',
            hitZM.entry.images[zmSlot]
          );
        }
        return;
      }

      if (t.id === 'closeLightboxBtn' || t.id === 'imageLightboxModal') {
        document.getElementById('imageLightboxModal').hidden = true;
        return;
      }
    });

    // Filters, selections & inline edits
    document.addEventListener('change', function (e) {
      if (!e.target || (opsRootEl && !opsRootEl.contains(e.target))) return;
      var t = e.target;
      if (t.classList && t.classList.contains('row-select-cb')) {
        var grp = t.getAttribute('data-sel-group');
        setSelItem(grp, t.value, !!t.checked);
        if (grp === 'pendingPulls' || grp === 'postedPulls' || grp === 'postingLogs') renderPulls();
        else if (grp === 'opsRows') renderOps();
        else if (grp === 'packingCards' || grp === 'packingColors' || grp === 'packingManualItems' || grp === 'packingLockLogs') renderPacking();
        else if (grp === 'closedCards') renderClosedModelsResults();
        else if (grp === 'retainedOpenLogs') renderAll();
        else if (grp === 'registryEntries') renderModelRegistryModalBody();
      } else if (t.id === 'selectAllPendingPullsCb') {
        setSelBulk('pendingPulls', getPendingEnrichedPulls().map(function (r) { return r.id; }), !!t.checked);
        renderPulls();
      } else if (t.id === 'selectAllPostedPullsCb') {
        var qPos = E.cleanSpaces(STATE.filters.pullsPostedSearch || '').toLowerCase();
        var visIds = getEnrichedPulls().filter(function (r) {
          if (!qPos) return true;
          var hay = [r.docNoNormalized, r.docDateNormalized, r.warehouseRaw, r.shortCode, r.itemNameNormalized, r.colorNormalized, r.sizeNormalized, r.categoryLabel, r.postingBatchId, r.id].join(' ').toLowerCase();
          return hay.indexOf(qPos) !== -1;
        }).map(function (r) { return r.id; });
        setSelBulk('postedPulls', visIds, !!t.checked);
        renderPulls();
      } else if (t.id === 'opsSelectAllCb') {
        var fSA = STATE.filters;
        var opsSA = E.aggregateOperationsProduction(getEnrichedOpsPulls(), {
          date: fSA.opsDate, warehouse: fSA.opsWarehouse, shortCode: fSA.opsModel, modelType: fSA.opsModelType, categoryKey: fSA.opsCategory, colorQuery: fSA.opsColorQuery
        });
        setSelBulk('opsRows', opsSA.rows.map(function (rw) { return rw.key; }), !!t.checked);
        renderOps();
      } else if (t.id === 'selectAllPackingCardsCb') {
        setSelBulk('packingCards', getCurrentWs().packingCards.map(function (c) { return c.cardId; }), !!t.checked);
        renderPacking();
      } else if (t.id === 'selectAllPackingColorsCb') {
        var wsSC = getCurrentWs();
        var actCardC = wsSC.packingCards.find(function (c) { return c.cardId === wsSC.activeCardId; });
        if (actCardC) {
          var clrs = E.computePackingCardState(actCardC, getEnrichedPulls(), buildRegistryForWorkspace(wsSC)).rows.map(function (r) { return r.color; });
          setSelBulk('packingColors', clrs, !!t.checked);
        }
        renderPacking();
      } else if (t.id === 'selectAllManualItemsCb') {
        var wsSM = getCurrentWs();
        var actCardM = wsSM.packingCards.find(function (c) { return c.cardId === wsSM.activeCardId; });
        var mIds = (actCardM && actCardM.manualEdits && actCardM.manualEdits.manualItems) ? actCardM.manualEdits.manualItems.map(function (mi) { return mi.id; }) : [];
        setSelBulk('packingManualItems', mIds, !!t.checked);
        renderPacking();
      } else if (t.id === 'selectAllCardLockLogsCb') {
        var wsSLL = getCurrentWs();
        var actCardL = wsSLL.packingCards.find(function (c) { return c.cardId === wsSLL.activeCardId; });
        var llKeys = (actCardL && actCardL.lockLog) ? actCardL.lockLog.map(function (lg, idx) { return (lg && lg.id) ? String(lg.id) : ('idx-' + idx); }) : [];
        setSelBulk('packingLockLogs', llKeys, !!t.checked);
        renderPacking();
      } else if (t.id === 'selectAllRetainedOpenLogsCb') {
        var retKeys = (getCurrentWs().retainedPackingOpenLogs || []).map(function (lg, idx) { return (lg && lg.id) ? String(lg.id) : ('idx-' + idx); });
        setSelBulk('retainedOpenLogs', retKeys, !!t.checked);
        renderAll();
      } else if (t.id === 'selectAllClosedCardsCb') {
        var wsSCL = getCurrentWs();
        var gSCL = E.getClosedModelsView(wsSCL.packingCards, getEnrichedPulls(), STATE.filters.closedModelsSearch || '', buildRegistryForWorkspace(wsSCL));
        var cidsAll = [];
        gSCL.forEach(function (g) { g.cards.forEach(function (it) { if (it && it.cardId) cidsAll.push(it.cardId); }); });
        setSelBulk('closedCards', cidsAll, !!t.checked);
        renderClosedModelsResults();
      } else if (t.classList && t.classList.contains('sel-all-registry-cb')) {
        var secKeySel = t.getAttribute('data-select-all-registry');
        var listSel = getCurrentWs()[secKeySel] || [];
        setSelBulk('registryEntries', listSel.map(function (m) { return secKeySel + '::' + m.shortCode; }), !!t.checked);
        renderModelRegistryModalBody();
      } else if (t.id === 'manualWipeImportInput' && t.files && t.files[0]) {
        handleUploadedPullFile(t.files[0], false);
        t.value = '';
      } else if (t.id === 'fPullDoc') { STATE.filters.pullsDoc = t.value; renderPulls(); }
      else if (t.id === 'fPullWh') { STATE.filters.pullsWarehouse = t.value; renderPulls(); }
      else if (t.id === 'fPullTo') { STATE.filters.pullsIssuedTo = t.value; renderPulls(); }
      else if (t.id === 'fPullCat') { STATE.filters.pullsCategory = t.value; renderPulls(); }
      else if (t.id === 'fPullDupsOnly') { STATE.filters.pullsDuplicatesOnly = t.checked; renderPulls(); }
      else if (t.id === 'fPullShowRaw') { STATE.filters.pullsShowRawCompare = t.checked; renderPulls(); }
      else if (t.id === 'fOpsDate') { STATE.filters.opsDate = t.value; renderOps(); }
      else if (t.id === 'fOpsWh') { STATE.filters.opsWarehouse = t.value; renderOps(); }
      else if (t.id === 'fOpsModel') { STATE.filters.opsModel = t.value; renderOps(); }
      else if (t.id === 'fOpsModelType') { STATE.filters.opsModelType = t.value; renderOps(); }
      else if (t.hasAttribute('data-card-meta')) {
        var field = t.getAttribute('data-card-meta');
        var ws = getCurrentWs();
        var idxM = ws.packingCards.findIndex(function (c) { return c.cardId === ws.activeCardId; });
        if (idxM !== -1) {
          var patch = {};
          patch[field] = t.value;
          var resM = E.updatePackingCardDetails(ws.packingCards[idxM], patch, STATE.user);
          if (resM.ok) {
            ws.packingCards[idxM] = resM.card;
            saveState();
            setTimeout(function () { if (STATE.activeTab === 'packing') renderAll(); }, 0);
          }
        }
      } else if (t.hasAttribute('data-color-target')) {
        var clr = t.getAttribute('data-color-target');
        var ws2 = getCurrentWs();
        var card2 = ws2.packingCards.find(function (c) { return c.cardId === ws2.activeCardId; });
        if (card2) {
          card2.colorTargets = card2.colorTargets || {};
          card2.colorTargets[clr] = Math.max(0, Number(t.value) || 0);
          saveState();
          setTimeout(function () { if (STATE.activeTab === 'packing') renderPacking(); }, 0);
        }
      } else if (t.id === 'dailyDirectFileInput' && t.files && t.files[0]) {
        handleUploadedPullFile(t.files[0], false);
        t.value = '';
      } else if (t.id === 'csvFileInput' && t.files && t.files[0]) {
        var chosenFile = t.files[0];
        t.value = '';
        if (/\.xlsx$/i.test(chosenFile.name)) {
          handleUploadedPullFile(chosenFile, true);
        } else {
          var reader = new FileReader();
          STATE.csvImportSource = chosenFile.name;
          reader.onload = function () {
            document.getElementById('csvPasteArea').value = String(reader.result || '');
          };
          reader.readAsText(chosenFile, 'utf-8');
        }
      } else if (t.id === 'packingImageFileInput' && t.files && t.files[0]) {
        var imgFile = t.files[0];
        t.value = '';
        handleChosenImageFile(imgFile, 'device');
      } else if (t.id === 'cameraCaptureFileFallback' && t.files && t.files[0]) {
        var camFile = t.files[0];
        t.value = '';
        stopActiveCameraStream();
        document.getElementById('cameraCaptureModal').hidden = true;
        handleChosenImageFile(camFile, 'camera');
      }
    });

    document.addEventListener('input', function (e) {
      if (e.target.id === 'fPullSearch') {
        STATE.filters.pullsSearch = e.target.value;
        renderPulls();
      } else if (e.target.id === 'fPostedPullSearch') {
        STATE.filters.pullsPostedSearch = e.target.value;
        renderPulls();
      } else if (e.target.id === 'wipeAllConfirmInput') {
        var confirmWipeBtn = document.getElementById('confirmWipeAllBtn');
        if (confirmWipeBtn) confirmWipeBtn.disabled = (E.cleanSpaces(e.target.value) !== 'مسح الكل');
      } else if (e.target.id === 'closedModelsSearchInput') {
        STATE.filters.closedModelsSearch = e.target.value;
        renderClosedModelsResults();
      } else if (e.target.id === 'packingModelSearchInput') {
        STATE.packingSearchQuery = e.target.value;
        rerenderPackingKeepFocus();
      } else if (e.target.id === 'opsDeleteDateSelect') {
        STATE.opsDeleteDate = e.target.value;
      } else if (e.target.id === 'fOpsModelSearch') {
        var mPosStart = e.target.selectionStart;
        var mPosEnd = e.target.selectionEnd;
        STATE.filters.opsModelSearch = e.target.value;
        renderOps();
        var mInp = document.getElementById('fOpsModelSearch');
        if (mInp) {
          mInp.focus();
          try { if (mPosStart != null) mInp.setSelectionRange(mPosStart, mPosEnd); } catch (_) {}
        }
      } else if (e.target.id === 'fOpsColorSearch') {
        var posStart = e.target.selectionStart;
        var posEnd = e.target.selectionEnd;
        STATE.filters.opsColorQuery = e.target.value;
        renderOps();
        var reInp = document.getElementById('fOpsColorSearch');
        if (reInp) {
          reInp.focus();
          try { if (posStart != null) reInp.setSelectionRange(posStart, posEnd); } catch (_) {}
        }
      } else if (e.target.hasAttribute && e.target.hasAttribute('data-card-meta')) {
        var fieldI = e.target.getAttribute('data-card-meta');
        var wsI = getCurrentWs();
        var idxI = wsI.packingCards.findIndex(function (c) { return c.cardId === wsI.activeCardId; });
        if (idxI !== -1) {
          var patchI = {};
          patchI[fieldI] = e.target.value;
          var resI = E.updatePackingCardDetails(wsI.packingCards[idxI], patchI, STATE.user);
          if (resI.ok) {
            wsI.packingCards[idxI] = resI.card;
            saveState();
            persistPackingCardToSupabase(resI.card).catch(function (e) { console.warn('Card meta save note:', e); });
            if (fieldI === 'ratio' && STATE.activeTab === 'packing') {
              var rPosS = e.target.selectionStart, rPosE = e.target.selectionEnd;
              renderPacking();
              var pmRatio = document.getElementById('packingPrintPreviewModal');
              if (pmRatio && !pmRatio.hidden) renderPackingPrintPreviewContent();
              var reRatio = document.querySelector('[data-card-meta="ratio"]');
              if (reRatio) {
                reRatio.focus();
                try { if (rPosS != null) reRatio.setSelectionRange(rPosS, rPosE); } catch (_) {}
              }
            }
          }
        }
      }
    });

    var addPullFormEl = document.getElementById('addPullForm');
    if (addPullFormEl) {
      var addNotesSel = addPullFormEl.querySelector('select[name="notesRaw"]');
      var addPtInp = addPullFormEl.querySelector('input[name="piecesPerTheri"]');
      if (addNotesSel && addPtInp) {
        addNotesSel.addEventListener('change', function () {
          var clsNote = E.classifyPullNote(addNotesSel.value);
          if (clsNote.categoryKey === 'theri') {
            if (!String(addPtInp.value || '').trim()) addPtInp.value = '4';
          } else {
            addPtInp.value = '';
          }
        });
      }
    }

    document.getElementById('addPullForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(e.target);
      var q = Math.max(1, Number(fd.get('qty')) || 1);
      var ptStr = String(fd.get('piecesPerTheri') || '').trim();
      var pt = ptStr === '' ? null : (Number(ptStr) || null);
      var rec = {
        id: 'manual-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        excelRow: null,
        source: 'manual_entry',
        postingStatus: 'pending',
        postingBatchId: null,
        notesRaw: String(fd.get('notesRaw') || ''),
        qty: q,
        piecesPerTheri: pt,
        totalPieces: pt ? q * pt : q,
        sizeRaw: String(fd.get('sizeRaw') || ''),
        colorRaw: String(fd.get('colorRaw') || ''),
        itemNameRaw: String(fd.get('itemNameRaw') || ''),
        itemCodeRaw: String(fd.get('itemCodeRaw') || ''),
        itemCodeFormatted: String(fd.get('itemCodeRaw') || ''),
        shortCode: E.normalizeModelNumber(fd.get('shortCode')),
        groupRaw: String(fd.get('groupRaw') || ''),
        departmentRaw: String(fd.get('departmentRaw') || ''),
        issuedToRaw: String(fd.get('issuedToRaw') || ''),
        warehouseRaw: String(fd.get('warehouseRaw') || ''),
        docNo: String(fd.get('docNo') || ''),
        docDate: String(fd.get('docDate') || '')
      };
      if (!canDo('ops.pulls.add')) {
        alert('غير مصرّح لك بإضافة حركات سحب.');
        return;
      }
      var wsAdd = getCurrentWs();
      var dupMode = '';
      var stagedAdd = E.stageDailyPullRecords(wsAdd.pulls, [rec]);
      var toSave = stagedAdd.staged && stagedAdd.staged.length ? stagedAdd.staged : [rec];
      persistPendingPullsToSupabase(toSave).then(function () {
        wsAdd.pulls = stagedAdd.pulls;
        document.getElementById('addPullModal').hidden = true;
        return postNowAfterSave(toSave.map(function (r) { return r.id; }), 'تمت إضافة الحركة وحفظها.');
      }).catch(function (err) {
        STATE.dailyNotice = {
          type: 'err',
          text: 'فشل حفظ الحركة في Supabase: ' + ((err && err.message) || err) + ' — يمكنك إعادة المحاولة.'
        };
        renderPulls();
      });
    });

    var newModelForm = document.getElementById('createNewModelPackingForm');
    if (newModelForm) {
      var tplSel = newModelForm.querySelector('select[name="templateType"]');
      var ratioInp = newModelForm.querySelector('input[name="ratio"]');
      var sizeInp = newModelForm.querySelector('input[name="sizeRange"]');
      if (tplSel) {
        tplSel.addEventListener('change', function () {
          if (tplSel.value === 'tranj') {
            if (ratioInp) ratioInp.value = '4';
            if (sizeInp) sizeInp.value = '18>12';
          } else {
            if (ratioInp) ratioInp.value = '5';
            if (sizeInp) sizeInp.value = 'M>3XL';
          }
        });
      }

      newModelForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var fd = new FormData(e.target);
        var wsN = getCurrentWs();
        var regN = buildRegistryForWorkspace(wsN);
        var resN = E.createManualNewModelPackingCard({
          workspaceKey: STATE.activeWorkspace,
          shortCode: fd.get('shortCode'),
          modelName: fd.get('modelName'),
          templateType: fd.get('templateType'),
          factory: fd.get('factory'),
          brand: fd.get('brand'),
          runNumber: fd.get('runNumber'),
          sizeRange: fd.get('sizeRange'),
          ratio: fd.get('ratio'),
          fabric: fd.get('fabric'),
          season: fd.get('season'),
          notes: fd.get('notes')
        }, regN);

        var errElN = document.getElementById('createNewModelError');
        if (!resN.ok) {
          if (errElN) {
            errElN.textContent = resN.error;
            errElN.hidden = false;
          }
          return;
        }

        if (!canDo('ops.packing.create') && !canDo('ops.packing.edit')) {
          alert('غير مصرّح لك بإنشاء بطاقة باكينج.');
          return;
        }
        persistPackingCardToSupabase(resN.card).then(function () {
          wsN.packingCards.unshift(resN.card);
          wsN.activeCardId = resN.card.cardId;
          STATE.activeTab = 'packing';
          document.getElementById('createNewModelPackingModal').hidden = true;
          if (ctx && ctx.toast) ctx.toast('تم إنشاء بطاقة الباكينج وحفظها في Supabase بنجاح.');
          renderAll();
          postNowAfterSave(null, null);
        }).catch(function (err) {
          if (errElN) {
            errElN.textContent = 'فشل حفظ البطاقة في قاعدة البيانات: ' + ((err && err.message) || err);
            errElN.hidden = false;
          }
        });
      });
    }
  }

  // منع التكرار من المصدر: أي سجل موجود فعلًا في operations_pulls بنفس (المستند + الموديل + اللون + المقاس + الكمية) لا يُدخل مرة ثانية
  function pullDupKey(r) {
    function n(v) { return E.cleanSpaces(String(v == null ? '' : v)).toLowerCase(); }
    return [n(r.docNo), n(E.normalizeModelNumber(r.shortCode)), n(r.colorRaw), n(r.sizeRaw), Number(r.qty) || 0].join('|');
  }
  function splitAlreadyExistingPulls(records) {
    var existing = Object.create(null);
    var wsX = getCurrentWs() || {};
    var delOps = Object.create(null);
    (wsX.opsDeletedRecordIds || []).forEach(function (id) { delOps[id] = true; });
    // السجل المحذوف نهائيًا من إنتاج التشغيل لا يمنع إعادة رفعه
    (wsX.pulls || []).forEach(function (r) { if (!delOps[r.id]) existing[pullDupKey(r)] = true; });
    var fresh = [], skipped = [];
    (records || []).forEach(function (r) { (existing[pullDupKey(r)] ? skipped : fresh).push(r); });
    return { fresh: fresh, skipped: skipped };
  }
  var DUP_SNOOZE_MS = 15 * 60 * 1000;
  // توقيت التذكير محفوظ في قاعدة البيانات (operations_pulls.dup_snoozed_until) ليعمل على كل الأجهزة،
  // ومع ذلك يبقى في الحالة المحلية كنسخة احتياطية لو لم يكن العمود موجودًا بعد.
  function persistDupSnooze(ids, dueMs) {
    ids = (ids || []).filter(Boolean);
    if (ids.length === 0) return;
    if (!(ctx && ctx.BE && ctx.BE.sb)) return;
    try {
      ctx.BE.sb.from('operations_pulls')
        .update({ dup_snoozed_until: dueMs ? new Date(dueMs).toISOString() : null })
        .in('id', ids)
        .then(function (r) {
          if (r && r.error) console.warn('dup_snoozed_until:', r.error.message);
        }, function (e) { console.warn('dup_snoozed_until:', e && e.message); });
    } catch (_) {}
  }
  function markDupSnoozed(ws, recs) {
    ws.dupSnoozed = ws.dupSnoozed || {};
    var due = Date.now() + DUP_SNOOZE_MS;
    var ids = [];
    (recs || []).forEach(function (r) { if (r && r.id) { ws.dupSnoozed[r.id] = due; ids.push(r.id); } });
    saveState();
    persistDupSnooze(ids, due);
  }
  function checkDupSnoozes() {
    var ws = getCurrentWs();
    var m = document.getElementById('confirmModal');
    if (!ws || !ws.dupSnoozed || (m && !m.hidden)) return;
    var now = Date.now();
    var due = Object.keys(ws.dupSnoozed).filter(function (id) { return ws.dupSnoozed[id] <= now; })[0];
    if (!due) return;
    var rec = (ws.pulls || []).filter(function (r) { return r.id === due; })[0];
    if (!rec || rec.postingStatus !== 'pending') { delete ws.dupSnoozed[due]; saveState(); persistDupSnooze([due], null); return; }
    openConfirmModal(
      'تذكير: سجل مكرر محتمل ينتظر قرارك',
      duplicateWarningText([rec]) + ' (السجل ظاهر في القائمة بعلامة «مكرر محتمل».)',
      function () { delete ws.dupSnoozed[due]; saveState(); persistDupSnooze([due], null); renderPulls(); },
      'أضف برغم كده', 'تراجع',
      'فكّرني بعد ربع ساعة', function () { ws.dupSnoozed[due] = Date.now() + DUP_SNOOZE_MS; saveState(); persistDupSnooze([due], ws.dupSnoozed[due]); },
      function () {
        // «تراجع»: يُحذف السجل الظاهر عبر زر الحذف المعتاد (له تأكيد حذف)
        delete ws.dupSnoozed[due]; saveState(); persistDupSnooze([due], null);
        var del = document.querySelector('[data-delete-one-pull="' + due + '"]');
        if (del) del.click();
      }
    );
  }

  function duplicateWarningText(dups) {
    var d = dups[0] || {};
    var one = 'مستند ' + (d.docNo || '—') + ' / موديل ' + (d.shortCode || '—') + ' / لون ' + (d.colorRaw || '—') + ' / مقاس ' + (d.sizeRaw || '—') + ' / كمية ' + fmtInt(d.qty || 0);
    return (dups.length > 1 ? ('يوجد ' + fmtInt(dups.length) + ' سجل مطابق لسجلات موجودة بالفعل في سحب السيستم، مثال: ') : 'يوجد سجل مطابق موجود بالفعل في سحب السيستم: ') +
      '[' + one + ']. يبدو أن هذا هو نفس الإدخال مرة أخرى. هل تريد إضافته على أي حال؟ لو أضفته برغم كده: السجل هيتسجّل مرة واحدة بس، والباكنج هتحسبه مرة واحدة — مفيش مضاعفة في العدّ.';
  }

  function stageImportedRecordsAsPending(records, label, forceDup) {
    if (!canDo('ops.pulls.add')) {
      STATE.dailyNotice = { type: 'err', text: 'غير مصرّح لك باستيراد سجلات سحب.' };
      renderPulls();
      return;
    }
    var ws = getCurrentWs();
    var skippedImpNote = '';
    var stagedRes = E.stageDailyPullRecords(ws.pulls, records);
    var newlyStaged = stagedRes.staged || [];
    persistPendingPullsToSupabase(newlyStaged).then(function () {
      ws.pulls = stagedRes.pulls;
      return postNowAfterSave(newlyStaged.map(function (r) { return r.id; }), 'تم حفظ ' + fmtInt(newlyStaged.length) + ' سجلًا من (' + label + ').');
    }).catch(function (err) {
      STATE.dailyNotice = {
        type: 'err',
        text: 'تعذر حفظ السجلات المستوردة في Supabase: ' + ((err && err.message) || err) + ' — لم تُفقد الملفات ويمكن إعادة المحاولة.'
      };
      renderPulls();
    });
  }

  // حفظ مباشر بدون شاشة مراجعة: كل سجل محفوظ يُرحَّل فورًا. سجل كفاءة بلا بطاقة باكينج يبقى محفوظًا ولا يُحسب في الباكينج
  // حتى تُنشأ له بطاقة، وعندها يُرحَّل تلقائيًا. المعادلات ومنطق الترحيل نفسه لم يُعدَّلا.
  var _postNowBusy = false;
  function postNowAfterSave(ids, okText) {
    var ws = getCurrentWs();
    var idSet = null;
    if (Array.isArray(ids) && ids.length) { idSet = Object.create(null); ids.forEach(function (i) { idSet[i] = true; }); }
    var pend = E.enrichPullRecords(E.getPendingDailyPulls(ws.pulls || []));
    if (idSet) pend = pend.filter(function (r) { return idSet[r.id]; });
    var okIds = [], waiting = 0;
    pend.forEach(function (r) {
      var tg = E.resolveTargetPackingForRecord(r, ws);
      if (tg && tg.ok === false) waiting += 1; else okIds.push(r.id);
    });
    function done(extra) {
      var txt = (okText || '') + (extra ? ' ' + extra : '');
      if (waiting > 0) txt += ' ' + fmtInt(waiting) + ' سجل محفوظ ولا يُحسب في الباكينج حتى تُنشأ له بطاقة.';
      if (txt) STATE.dailyNotice = { type: 'ok', text: txt.trim() };
      if (ctx && ctx.toast && okText) ctx.toast(okText);
      renderAll();
    }
    if (okIds.length === 0 || _postNowBusy) { done(''); return Promise.resolve(); }
    var resP = E.confirmPostingBatch(ws, STATE.user, null, okIds);
    if (!(resP.ok && (!resP.verification || resP.verification.ok))) {
      STATE.dailyNotice = { type: 'err', text: 'تم الحفظ لكن تعذر الترحيل التلقائي: ' + (resP.error || 'خطأ') };
      renderAll();
      return Promise.resolve();
    }
    _postNowBusy = true;
    var postIdSet = Object.create(null);
    (resP.batch.recordIds || []).forEach(function (rid) { postIdSet[rid] = true; });
    var batchRecordsJson = E.enrichPullRecords((ws.pulls || []).filter(function (r) { return r && postIdSet[r.id]; }));
    var batchId = (resP.batch && (resP.batch.batchId || resP.batch.id)) || null;
    return Promise.resolve().then(function () {
      return ctx.BE.opsPostBatch(getActiveSeasonKey(), batchId, resP.batch.recordIds, batchRecordsJson, STATE.user.name);
    }).then(function (rpcRes) {
      if (rpcRes && rpcRes.ok === false) throw new Error(rpcRes.error || 'رفض الخادم عملية الحفظ.');
      ws.pulls = resP.pulls;
      if (Array.isArray(resP.packingCards)) ws.packingCards = resP.packingCards;
      ws.postingBatches = resP.postingBatches;
      ws.postingAuditLog = resP.postingAuditLog;
      _postNowBusy = false;
      return loadSeasonFromSupabase(getActiveSeasonKey()).then(function () { done(''); });
    }).catch(function (e) {
      _postNowBusy = false;
      STATE.dailyNotice = { type: 'err', text: 'تم حفظ السجلات لكن فشل الترحيل التلقائي: ' + ((e && e.message) || e) + ' — حاول الحفظ مرة أخرى.' };
      renderAll();
    });
  }

  function handleUploadedPullFile(file, closeAddModal) {
    if (!file) return;
    if (/\.xlsx$/i.test(file.name)) {
      file.arrayBuffer()
        .then(function (buf) { return E.parsePullXlsxArrayBuffer(buf); })
        .then(function (parsed) {
          if (parsed.length > 0) {
            stageImportedRecordsAsPending(parsed, file.name);
            if (closeAddModal) document.getElementById('addPullModal').hidden = true;
          } else {
            STATE.dailyNotice = { type: 'err', text: 'لم يُعثر على صفوف صالحة بأعمدة سحب السيستم في الملف ' + file.name };
          }
          renderAll();
        })
        .catch(function (err) {
          STATE.dailyNotice = { type: 'err', text: 'تعذر قراءة ملف XLSX: ' + (err && err.message ? err.message : String(err)) };
          renderAll();
        });
    } else {
      var reader = new FileReader();
      reader.onload = function () {
        var parsed = E.parsePullCsvText(String(reader.result || ''));
        if (parsed.length > 0) {
          stageImportedRecordsAsPending(parsed, file.name);
          if (closeAddModal) document.getElementById('addPullModal').hidden = true;
        } else {
          STATE.dailyNotice = { type: 'err', text: 'لم يُعثر على صفوف صالحة بأعمدة سحب السيستم في الملف ' + file.name };
        }
        renderAll();
      };
      reader.readAsText(file, 'utf-8');
    }
  }

  function openPostReviewModal(targetIds) {
    var ws = getCurrentWs();
    STATE.pendingPostTargetIds = Array.isArray(targetIds) && targetIds.length > 0 ? targetIds.slice() : null;
    var review = E.previewPostingBatch(ws, STATE.pendingPostTargetIds);
    if (!review.hasRecords) {
      STATE.pendingPostTargetIds = null;
      STATE.dailyNotice = { type: 'err', text: 'لا توجد سجلات معلقة مطابقة بانتظار الترحيل.' };
      renderPulls();
      return;
    }

    var body = document.getElementById('postReviewBody');
    var confirmBtn = document.getElementById('confirmPostBtn');
    var catNames = [
      ['ثري', review.byCategory.theri],
      ['مكسر', review.byCategory.broken],
      ['كفاءة', review.byCategory.kafaa],
      ['درجة', review.byCategory.grade],
      ['عينات (خارج الباكينج)', review.byCategory.samples],
      ['ديفوهات مكسر (خارج الباكينج)', review.byCategory.defect_broken],
      ['ديفوهات درجة (خارج الباكينج)', review.byCategory.defect_grade]
    ];

    var blockingHtml = '';
    if (review.hasBlockingErrors) {
      STATE.dailyNotice = { type: 'err', text: review.blockingErrors.join(' — ') };
      renderPulls();
      blockingHtml =
        '<div id="postReviewBlockingErrors" class="alert alert-danger" style="margin-bottom:12px;">' +
          '<strong>تعذر إتمام الترحيل — لم يُسجّل نجاح الترحيل:</strong>' +
          '<ul style="margin:6px 0 0 18px;padding:0;">' +
            review.blockingErrors.map(function (errMsg) {
              return '<li><strong>' + esc(errMsg) + '</strong></li>';
            }).join('') +
          '</ul>' +
          '<div style="margin-top:6px;font-size:0.82rem;">كل قطعة «كفاءة» يجب أن تُربط مباشرة بالباكينج الخاص برقم موديلها نفسه. أنشئ/جهّز باكينج الموديل المطلوب أولًا ثم أعد الترحيل.</div>' +
        '</div>';
    }

    var scopeNoteHtml = review.isPartial
      ? ('<strong>ترحيل جزئي محدد:</strong> سيتم نقل <strong>' + fmtInt(review.recordsCount) + '</strong> سجلًا فقط من أصل <strong>' + fmtInt(review.totalPendingCount) + '</strong> سجل إلى وجهاتها واختفاؤها من شيت «سحب السيستم»، بينما ستظل <strong>' + fmtInt(review.remainingPendingCount) + '</strong> سجلًا غير مُرحّل ظاهرة في قائمة السحب اليومي.')
      : ('ستنتقل هذه السجلات إلى وجهاتها الصحيحة وتختفي تمامًا من قائمة «سحب السيستم» اليومية، دون حذف أي بيانات أو تعديل التعديلات اليدوية السابقة داخل بطاقات الباكينج.');

    body.innerHTML =
      blockingHtml +
      '<div class="alert alert-info">' +
        'إجمالي ما سيتم ترحيله الآن: <strong>' + fmtInt(review.recordsCount) + '</strong> سجلًا | مجموع الكمية: <strong>' + fmtInt(review.qtySum) + '</strong> | الكمية الأصلية: <strong>' + fmtInt(review.totalPieces) + '</strong> قطعة | <strong>TOTAL الموحد: ' + fmtInt(review.totalUnified) + '</strong>.<br>' +
        scopeNoteHtml +
      '</div>' +
      '<h4>التوزيع حسب التصنيف:</h4>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;">' +
        catNames.filter(function (p) { return p[1] > 0; }).map(function (p) {
          return '<span class="badge badge-open">' + esc(p[0]) + ': ' + fmtInt(p[1]) + ' ق</span>';
        }).join('') +
      '</div>' +
      '<h4>الوجهات المستهدفة (' + fmtInt(review.destinations.length) + ' موديلًا + إنتاج التشغيل):</h4>' +
      '<div class="table-scroll" style="max-height:260px;"><table class="data-table"><thead><tr><th>رقم الموديل</th><th>الصنف</th><th>عدد السجلات</th><th>الكمية الأصلية</th><th>TOTAL</th><th>صالح للباكينج</th><th>الوجهة المتوقعة</th></tr></thead><tbody>' +
        review.destinations.map(function (d) {
          var destCell = d.hasBlockingError
            ? '<span class="badge badge-closed">' + esc(d.destinationNote) + '</span>'
            : esc(d.destinationNote);
          return '<tr><td><strong>' + esc(d.shortCode) + '</strong></td><td>' + esc(d.modelName) + '</td><td>' + fmtInt(d.recordsCount) + '</td><td><strong>' + fmtInt(d.pieces) + '</strong></td><td class="col-after-tranj"><strong>' + fmtInt(d.totalUnified != null ? d.totalUnified : d.pieces) + '</strong></td><td>' + fmtInt(d.eligiblePieces) + '</td><td>' + destCell + '</td></tr>';
        }).join('') +
      '</tbody></table></div>';

    if (confirmBtn) {
      confirmBtn.disabled = !!review.hasBlockingErrors;
      confirmBtn.textContent = review.hasBlockingErrors ? 'تعذر الترحيل' : 'تأكيد الترحيل';
    }

    document.getElementById('postReviewModal').hidden = false;
  }

  function openManualItemModal(card, existingItem) {
    var modal = document.getElementById('manualPackingModal');
    var title = document.getElementById('manualModalTitle');
    var body = document.getElementById('manualModalBody');
    var isEdit = !!existingItem;
    var isTranj = card.templateType === 'tranj';

    title.textContent = isEdit
      ? ('تعديل البند اليدوي في باكينج موديل ' + card.shortCode)
      : ('إضافة بند يدوي جديد إلى باكينج موديل ' + card.shortCode + ' فقط');

    body.innerHTML =
      '<div class="alert alert-info" style="font-size:0.8rem;">هذا التعديل يخص <strong>' + esc(E.getTemplateLabel(card.templateType)) + ' — موديل ' + esc(card.shortCode) + '</strong> فقط ولا يغيّر سحب السيستم أو إنتاج التشغيل أو أي باكينج آخر.</div>' +
      '<form id="manualItemForm" class="form-grid">' +
        '<label>اللون<input type="text" name="color" required value="' + esc(isEdit ? existingItem.color : '') + '" placeholder="مثال: أسود / زيتي" /></label>' +
        '<label>التصنيف<select name="categoryKey">' +
          '<option value="theri"' + (isEdit && existingItem.categoryKey === 'theri' ? ' selected' : '') + '>ثري (أثرية)</option>' +
          '<option value="broken"' + (isEdit && existingItem.categoryKey === 'broken' ? ' selected' : '') + '>مكسر</option>' +
          '<option value="kafaa"' + (!isEdit && card.templateType === 'kafaa' || (isEdit && existingItem.categoryKey === 'kafaa') ? ' selected' : '') + '>كفاءة</option>' +
          '<option value="grade"' + (isEdit && existingItem.categoryKey === 'grade' ? ' selected' : '') + '>درجة</option>' +
        '</select></label>' +
        (isTranj
          ? '<label>نوع القطعة (للترنج)<select name="pieceRole">' +
              '<option value="tranj_full"' + (isEdit && existingItem.pieceRole === 'tranj_full' ? ' selected' : '') + '>ترنج كامل</option>' +
              '<option value="tranj_shirt"' + (isEdit && existingItem.pieceRole === 'tranj_shirt' ? ' selected' : '') + '>تيشرت ترنج</option>' +
              '<option value="tranj_pants"' + (isEdit && existingItem.pieceRole === 'tranj_pants' ? ' selected' : '') + '>بنطلون ترنج</option>' +
            '</select></label>'
          : '<input type="hidden" name="pieceRole" value="single" />') +
        '<label>الكمية / العدد (أثرية للثري أو قطع لغيره)<input type="number" name="qty" min="1" step="1" required value="' + esc(isEdit ? existingItem.qty : 1) + '" /></label>' +
        (!isEdit ? '<label>العدد المطلوب للون (اختياري)<input type="number" name="targetUnits" min="0" step="1" placeholder="اتركه فارغًا للإبقاء" /></label>' : '') +
        '<label class="full-row">ملاحظة<input type="text" name="note" value="' + esc(isEdit ? (existingItem.note || '') : '') + '" placeholder="سبب التعديل أو إضافة البند" /></label>' +
        '<div id="manualModalError" class="alert alert-danger full-row" hidden></div>' +
        '<div class="modal-actions full-row">' +
          '<button type="button" id="cancelManualModalBtn" class="btn btn-secondary">إلغاء</button>' +
          '<button type="submit" class="btn btn-primary" id="saveManualItemBtn">' + (isEdit ? 'حفظ تعديل البند' : 'إضافة البند إلى الباكينج') + '</button>' +
        '</div>' +
      '</form>';

    modal.hidden = false;

    document.getElementById('manualItemForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var fd = new FormData(ev.target);
      var ws = getCurrentWs();
      var idx = ws.packingCards.findIndex(function (c) { return c.cardId === card.cardId; });
      if (idx === -1) return;

      var payload = {
        color: fd.get('color'),
        categoryKey: fd.get('categoryKey'),
        pieceRole: fd.get('pieceRole') || 'single',
        qty: fd.get('qty'),
        targetUnits: fd.get('targetUnits'),
        note: fd.get('note')
      };

      var res = isEdit
        ? E.updateManualPackingItem(ws.packingCards[idx], existingItem.id, payload, STATE.user)
        : E.addManualPackingItem(ws.packingCards[idx], payload, STATE.user);

      if (!res.ok) {
        var errEl = document.getElementById('manualModalError');
        errEl.textContent = res.error;
        errEl.hidden = false;
        return;
      }
      persistPackingCardToSupabase(res.card).then(function () {
        ws.packingCards[idx] = res.card;
        modal.hidden = true;
        renderAll();
      }).catch(function (err) {
        var errEl2 = document.getElementById('manualModalError');
        if (errEl2) { errEl2.textContent = 'فشل الحفظ في Supabase: ' + ((err && err.message) || err); errEl2.hidden = false; }
      });
    });
  }

  function openEditRowModal(card, computed, oldColor) {
    var modal = document.getElementById('manualPackingModal');
    var title = document.getElementById('manualModalTitle');
    var body = document.getElementById('manualModalBody');
    var row = (computed.rows || []).find(function (r) { return r.color === oldColor; });
    if (!row) return;
    var isTranj = card.templateType === 'tranj';

    title.textContent = 'تعديل صف/تصنيف/لون/كمية — ' + oldColor + ' (موديل ' + card.shortCode + ')';

    body.innerHTML =
      '<div class="alert alert-info" style="font-size:0.8rem;">يمكنك هنا تعديل اسم اللون أو العدد المطلوب أو تغيير أي كمية أو نقل الكمية بين التصنيفات (مثل تحويل كفاءة إلى مكسر أو درجة). يُحفظ في هذا الباكينج فقط.</div>' +
      '<form id="manualRowEditForm" class="form-grid">' +
        '<label>اللون<input type="text" name="newColor" required value="' + esc(row.color) + '" /></label>' +
        '<label>العدد المطلوب<input type="number" name="targetUnits" min="0" step="1" value="' + row.targetUnits + '" /></label>' +
        '<label>إنتاج ثري (أثرية)<input type="number" name="theriPacks" min="0" step="1" value="' + row.theriPacks + '" /></label>' +
        (isTranj
          ? '<label>مكسر ترنج (وحدات)<input type="number" name="brokenTranj" min="0" step="1" value="' + row.brokenTranj + '" /></label>' +
            '<label>مكسر بنطلون (قطع)<input type="number" name="brokenPants" min="0" step="1" value="' + row.brokenPants + '" /></label>' +
            '<label>مكسر تيشرت (قطع)<input type="number" name="brokenShirt" min="0" step="1" value="' + row.brokenShirt + '" /></label>' +
            '<label>كفاءة بنطلون (قطع)<input type="number" name="kafaaPants" min="0" step="1" value="' + row.kafaaPants + '" /></label>' +
            '<label>كفاءة تيشرت (قطع)<input type="number" name="kafaaShirt" min="0" step="1" value="' + row.kafaaShirt + '" /></label>' +
            '<label>درجة بنطلون (قطع)<input type="number" name="gradePants" min="0" step="1" value="' + row.gradePants + '" /></label>' +
            '<label>درجة تيشرت (قطع)<input type="number" name="gradeShirt" min="0" step="1" value="' + row.gradeShirt + '" /></label>'
          : '<label>مكسر (قطع)<input type="number" name="brokenSingle" min="0" step="1" value="' + row.broken + '" /></label>' +
            '<label>كفاءة (قطع)<input type="number" name="kafaaSingle" min="0" step="1" value="' + row.kafaa + '" /></label>' +
            '<label>درجة (قطع)<input type="number" name="gradeSingle" min="0" step="1" value="' + row.grade + '" /></label>') +
        '<div id="manualRowModalError" class="alert alert-danger full-row" hidden></div>' +
        '<div class="modal-actions full-row">' +
          '<button type="button" id="cancelManualModalBtn" class="btn btn-secondary">إلغاء</button>' +
          '<button type="submit" class="btn btn-primary" id="saveManualRowBtn">حفظ التعديلات في الباكينج</button>' +
        '</div>' +
      '</form>';

    modal.hidden = false;

    document.getElementById('manualRowEditForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var fd = new FormData(ev.target);
      var ws = getCurrentWs();
      var reg = buildRegistryForWorkspace(ws);
      var idx = ws.packingCards.findIndex(function (c) { return c.cardId === card.cardId; });
      if (idx === -1) return;

      var fields = isTranj
        ? {
            theriPacks: fd.get('theriPacks'),
            brokenTranj: fd.get('brokenTranj'),
            brokenPants: fd.get('brokenPants'),
            brokenShirt: fd.get('brokenShirt'),
            kafaaPants: fd.get('kafaaPants'),
            kafaaShirt: fd.get('kafaaShirt'),
            gradePants: fd.get('gradePants'),
            gradeShirt: fd.get('gradeShirt')
          }
        : {
            theriPacks: fd.get('theriPacks'),
            brokenSingle: fd.get('brokenSingle'),
            kafaaSingle: fd.get('kafaaSingle'),
            gradeSingle: fd.get('gradeSingle')
          };

      var res = E.editPackingColorRow(ws.packingCards[idx], getEnrichedPulls(), {
        oldColor: oldColor,
        newColor: fd.get('newColor'),
        targetUnits: fd.get('targetUnits'),
        fields: fields
      }, STATE.user, null, reg);

      if (!res.ok) {
        var errEl = document.getElementById('manualRowModalError');
        errEl.textContent = res.error;
        errEl.hidden = false;
        return;
      }
      persistPackingCardToSupabase(res.card).then(function () {
        ws.packingCards[idx] = res.card;
        modal.hidden = true;
        renderAll();
      }).catch(function (err) {
        var errEl3 = document.getElementById('manualRowModalError');
        if (errEl3) { errEl3.textContent = 'فشل الحفظ في Supabase: ' + ((err && err.message) || err); errEl3.hidden = false; }
      });
    });
  }

  var PRINT_SESSION = {
    cardId: null,
    photoChoice: 'modelPhoto' // 'modelPhoto' | 'cuttingOrder' (خاص بالطباعة فقط)
  };

  function applyPrintOrientation(orient) {
    var safe = orient === 'landscape' ? 'landscape' : 'portrait';
    // مالك واحد لقاعدة @page: silio-print.js — نفس ورقة كل تصدير PDF في البرنامج
    if (window.SILIO_PRINT && typeof SILIO_PRINT.setPage === 'function') {
      SILIO_PRINT.setPage(safe);
    } else {
      var styleEl = document.getElementById('packingPrintPageStyle');
      if (styleEl) {
        styleEl.textContent = '@page { size: A4 ' + safe + '; margin: 8mm; }';
      }
    }
    var stage = document.getElementById('packingPrintPreviewBody');
    if (stage) {
      stage.classList.toggle('is-portrait', safe === 'portrait');
      stage.classList.toggle('is-landscape', safe === 'landscape');
    }
    var rootEl = document.getElementById('packingPrintRoot');
    if (rootEl) {
      rootEl.classList.toggle('is-portrait', safe === 'portrait');
      rootEl.classList.toggle('is-landscape', safe === 'landscape');
    }
  }

  function buildPackingPrintSheetHtml(card, computed, reg, photoChoice) {
    var isTranj = card.templateType === 'tranj';
    var isClosed = card.status === 'closed';
    var kpis = computed.kpisOptionB;
    var excl = computed.excludedFromPacking || { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, totalExcludedPieces: 0 };
    var resolvedImgs = E.resolvePackingCardImages(card, reg);
    var selectedSlot = photoChoice === 'cuttingOrder' ? 'cuttingOrder' : 'modelPhoto';
    var selectedSlotState = resolvedImgs[selectedSlot];
    var selectedSlotLabel = selectedSlot === 'cuttingOrder' ? 'صورة إذن القص' : 'صورة الموديل';
    var selectedMissingMsg = selectedSlot === 'cuttingOrder'
      ? 'لا توجد صورة إذن قص مضافة لهذا الباكينج'
      : 'لا توجد صورة موديل مضافة لهذا الباكينج';

    // استخلاص تاريخ التشغيل وأحدث تاريخ إنتاج من سجلات الباكينج (قراءة فقط)
    var allDates = [];
    (computed.rows || []).forEach(function (r) {
      (r.sourceDates || []).forEach(function (d) {
        if (d && allDates.indexOf(d) === -1) allDates.push(d);
      });
    });
    allDates.sort();
    var firstProdDate = allDates.length > 0 ? allDates[0] : '—';
    var lastProdDate = allDates.length > 0 ? allDates[allDates.length - 1] : '—';

    // إظهار صورة واحدة فقط بالحجم الكبير والواضح دون أي إطار أو مساحة للصورة غير المختارة، ودون استبدال تلقائي عند غيابها
    var hasSelectedImg = !!(selectedSlotState && selectedSlotState.hasImage && selectedSlotState.image);
    var heroPhotoHtml =
      '<div class="print-hero-photo-stage" id="printHeroPhotoStage" data-selected-photo-slot="' + esc(selectedSlot) + '">' +
        (hasSelectedImg
          ? '<img class="print-hero-photo-img" id="printHeroPhotoImg" data-photo-slot="' + esc(selectedSlot) + '" data-media-id="' + esc(selectedSlotState.image.mediaId || '') + '" src="' + esc(selectedSlotState.image.url || '') + '" alt="' + esc(selectedSlotLabel) + '" />'
          : '<div class="print-hero-photo-empty" id="printHeroPhotoEmpty" data-missing-slot="' + esc(selectedSlot) + '">' +
              '<strong>' + esc(selectedMissingMsg) + '</strong>' +
              '<span>لم يتم استبدالها تلقائيًا بأي صورة أخرى.</span>' +
            '</div>') +
      '</div>';

    var mainTableHtml = '';
    var lowerShortageHtml = '';

    if (isTranj) {
      mainTableHtml =
        '<table class="print-table print-matrix-tranj" id="printPackingMainTable">' +
          '<thead>' +
            '<tr>' +
              '<th rowspan="2">اللون</th>' +
              '<th rowspan="2">العدد<br><span class="p-sub">(ترنج)</span></th>' +
              '<th rowspan="2">إنتاج<br>ثري</th>' +
              '<th rowspan="2">إنتاج قطع<br><span class="p-sub">(TOTAL)</span></th>' +
              '<th colspan="3">مكسر</th>' +
              '<th colspan="2">كفاءة</th>' +
              '<th colspan="2">درجة</th>' +
              '<th rowspan="2">الكمية<br>الأصلية</th>' +
              '<th rowspan="2">TOTAL</th>' +
              '<th rowspan="2">النواقص</th>' +
              '<th rowspan="2">النسبة</th>' +
            '</tr>' +
            '<tr>' +
              '<th>ترنج</th><th>بنطلون</th><th>تيشرت</th>' +
              '<th>بنطلون</th><th>تيشرت</th>' +
              '<th>بنطلون</th><th>تيشرت</th>' +
            '</tr>' +
          '</thead>' +
          '<tbody>' +
            computed.rows.map(function (r) {
              return '<tr>' +
                '<td class="p-col-accent p-col-color"><strong>' + esc(r.color) + '</strong></td>' +
                '<td class="p-col-accent"><strong>' + fmtInt(r.targetUnits) + '</strong></td>' +
                '<td><strong>' + fmtInt(r.theriPacks) + '</strong><div class="p-sub">أصل:' + fmtInt(r.theriRawPieces) + '</div></td>' +
                '<td class="p-col-accent"><strong>' + fmtInt(r.theriPieces) + '</strong></td>' +
                '<td>' + fmtInt(r.brokenTranj) + '</td>' +
                '<td>' + fmtInt(r.brokenPants) + '</td>' +
                '<td>' + fmtInt(r.brokenShirt) + '</td>' +
                '<td>' + fmtInt(r.kafaaPants) + '</td>' +
                '<td>' + fmtInt(r.kafaaShirt) + '</td>' +
                '<td>' + fmtInt(r.gradePants) + '</td>' +
                '<td>' + fmtInt(r.gradeShirt) + '</td>' +
                '<td>' + fmtInt(r.rawColorPieces) + '</td>' +
                '<td><strong>' + fmtInt(r.colorTotalUnified) + '</strong></td>' +
                '<td class="' + diffClass(r.shortage) + '">' + fmtSignedDiff(r.shortage) + '</td>' +
                '<td><strong>' + fmtPct(r.colorPctOptionA) + '</strong></td>' +
              '</tr>';
            }).join('') +
          '</tbody>' +
          '<tfoot>' +
            '<tr>' +
              '<td>' + (computed.totals.colorsCount === 1 ? '1 لون' : (fmtInt(computed.totals.colorsCount) + ' ألوان')) + '</td>' +
              '<td>' + fmtInt(computed.totals.targetUnitsSum) + '<div class="p-sub">(' + fmtInt(computed.totals.targetPiecesSum) + ' ق)</div></td>' +
              '<td>' + fmtInt(computed.totals.theriPacksSum) + '<div class="p-sub">أصل:' + fmtInt(computed.totals.theriRawPiecesSum) + '</div></td>' +
              '<td>' + fmtInt(computed.totals.theriPiecesSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.brokenTranjPiecesSum) + ' ق<div class="p-sub">(' + fmtInt(computed.totals.brokenTranjUnitsSum) + ')</div></td>' +
              '<td>' + fmtInt(computed.totals.brokenPantsSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.brokenShirtSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.kafaaPantsSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.kafaaShirtSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.gradePantsSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.gradeShirtSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.rawActualPieces) + '</td>' +
              '<td>' + fmtInt(computed.totals.actualTotalPieces) + '</td>' +
              '<td class="' + diffClass(computed.totals.shortageSum) + '">' + fmtSignedDiff(computed.totals.shortageSum) + '</td>' +
              '<td>المجموع<div class="p-sub">' + fmtPct(kpis.modelClosingPct) + '</div></td>' +
            '</tr>' +
          '</tfoot>' +
        '</table>';

      lowerShortageHtml =
        '<div class="print-lower-shortage" id="printLowerShortageBlock">' +
          '<table class="print-table print-shortage-subtable" id="printPackingShortageSubTable">' +
            '<thead><tr><th>اللون</th><th>بنطلون</th><th>تيشرت</th></tr></thead>' +
            '<tbody>' +
              computed.rows.map(function (r) {
                return '<tr>' +
                  '<td class="p-col-accent"><strong>' + esc(r.color) + '</strong></td>' +
                  '<td class="' + diffClass(r.pantsDiff) + '">' + fmtSignedDiff(r.pantsDiff) + '</td>' +
                  '<td class="' + diffClass(r.shirtDiff) + '">' + fmtSignedDiff(r.shirtDiff) + '</td>' +
                '</tr>';
              }).join('') +
            '</tbody>' +
            '<tfoot>' +
              '<tr>' +
                '<td>' + fmtInt(computed.totals.colorsCount) + '</td>' +
                '<td class="' + diffClass(computed.totals.pantsDiffSum) + '">' + fmtSignedDiff(computed.totals.pantsDiffSum) + '</td>' +
                '<td class="' + diffClass(computed.totals.shirtDiffSum) + '">' + fmtSignedDiff(computed.totals.shirtDiffSum) + '</td>' +
              '</tr>' +
            '</tfoot>' +
          '</table>' +
        '</div>';
    } else {
      mainTableHtml =
        '<table class="print-table print-matrix-single" id="printPackingMainTable">' +
          '<thead>' +
            '<tr>' +
              '<th>اللون</th>' +
              '<th>العدد</th>' +
              '<th>إنتاج ثري</th>' +
              '<th>إنتاج قطع</th>' +
              '<th>مكسر</th>' +
              '<th>كفاءة</th>' +
              '<th>درجة</th>' +
              '<th>الكمية الأصلية</th>' +
              '<th>TOTAL</th>' +
              '<th>النواقص</th>' +
              '<th>النسبة</th>' +
            '</tr>' +
          '</thead>' +
          '<tbody>' +
            computed.rows.map(function (r) {
              return '<tr>' +
                '<td class="p-col-accent p-col-color"><strong>' + esc(r.color) + '</strong></td>' +
                '<td class="p-col-accent"><strong>' + fmtInt(r.targetUnits) + '</strong></td>' +
                '<td>' + fmtInt(r.theriPacks) + '</td>' +
                '<td class="p-col-accent"><strong>' + fmtInt(r.theriPieces) + '</strong></td>' +
                '<td>' + fmtInt(r.broken) + '</td>' +
                '<td>' + fmtInt(r.kafaa) + '</td>' +
                '<td>' + fmtInt(r.grade) + '</td>' +
                '<td>' + fmtInt(r.rawColorPieces) + '</td>' +
                '<td><strong>' + fmtInt(r.colorTotalUnified) + '</strong></td>' +
                '<td class="' + diffClass(r.shortage) + '">' + fmtSignedDiff(r.shortage) + '</td>' +
                '<td><strong>' + fmtPct(r.colorPctOptionA) + '</strong></td>' +
              '</tr>';
            }).join('') +
          '</tbody>' +
          '<tfoot>' +
            '<tr>' +
              '<td>' + (computed.totals.colorsCount === 1 ? '1 لون' : (fmtInt(computed.totals.colorsCount) + ' ألوان')) + '</td>' +
              '<td>' + fmtInt(computed.totals.targetUnitsSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.theriPacksSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.theriPiecesSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.brokenSingleSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.kafaaSingleSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.gradeSingleSum) + '</td>' +
              '<td>' + fmtInt(computed.totals.rawActualPieces) + '</td>' +
              '<td>' + fmtInt(computed.totals.actualTotalPieces) + '</td>' +
              '<td class="' + diffClass(computed.totals.shortageSum) + '">' + fmtSignedDiff(computed.totals.shortageSum) + '</td>' +
              '<td>المجموع<div class="p-sub">' + fmtPct(kpis.modelClosingPct) + '</div></td>' +
            '</tr>' +
          '</tfoot>' +
        '</table>';
    }

    var summaryBoxHtml =
      '<div class="print-summary-box" id="printTotalsSummaryBox">' +
        '<div class="print-summary-row">' +
          '<span>الكمية الأصلية: <strong>' + fmtInt(computed.totals.rawActualPieces) + '</strong></span>' +
          '<span>إجمالي TOTAL: <strong>' + fmtInt(computed.totals.actualTotalPieces) + '</strong></span>' +
          '<span>العدد المطلوب: <strong>' + fmtInt(computed.totals.targetUnitsSum) + '</strong>' + (isTranj ? ' (' + fmtInt(computed.totals.targetPiecesSum) + ' ق)' : '') + '</span>' +
          '<span>إجمالي النواقص: <strong class="' + diffClass(computed.totals.shortageSum) + '">' + fmtSignedDiff(computed.totals.shortageSum) + '</strong></span>' +
        '</div>' +
        '<div class="print-summary-sub">' +
          '<strong>خارج الباكينج (في إنتاج التشغيل فقط):</strong> ' +
          'عينات: ' + fmtInt(excl.samplesPieces) + ' | ديفوهات مكسر: ' + fmtInt(excl.defectBrokenPieces) + ' | ديفوهات درجة: ' + fmtInt(excl.defectGradePieces) + ' (الإجمالي: ' + fmtInt(excl.totalExcludedPieces) + ' ق)' +
          (card.notes ? ' · <strong>ملاحظات:</strong> ' + esc(card.notes) : '') +
        '</div>' +
      '</div>';

    // جدول التوقيعات الستة مطابق تمامًا لتخطيط Excel المرجعي (صفان × 3 خانات)
    var signoffsTableHtml =
      '<table class="print-signoffs-table" id="printPackingSignoffs">' +
        '<tbody>' +
          '<tr>' +
            '<th>داتا إنتري</th><td>' + esc(card.lastClosedBy || STATE.user.name) + '</td>' +
            '<th>مدير الصالة</th><td></td>' +
            '<th>مدير المصنع</th><td></td>' +
          '</tr>' +
          '<tr>' +
            '<th>تاريخ التقفيل</th><td class="' + (card.lastClosedAt ? 'mono' : '') + '">' + (card.lastClosedAt ? fmtDateTimeLocal(card.lastClosedAt) : 'تحت التشغيل') + '</td>' +
            '<th>مدير التعبئة</th><td></td>' +
            '<th>ادارة الهندسية</th><td></td>' +
          '</tr>' +
        '</tbody>' +
      '</table>';

    return '<div class="packing-print-doc" dir="rtl" data-print-doc-card-id="' + esc(card.cardId) + '" data-print-doc-type="' + esc(card.templateType) + '" data-print-photo-choice="' + esc(selectedSlot) + '">' +
      '<!-- أولًا: الترويسة + الجزء العلوي (بيانات الباكينج والموديل والنسب + الصورة المختارة بالحجم الكبير) -->' +
      '<div class="print-top-section" id="printTopSection">' +
        '<div class="print-header-bar">' +
          '<img src="./operations-assets/logo-ht.jpeg" alt="HT" class="print-logo" />' +
          '<div class="print-title-block">' +
            '<h1>Packing List</h1>' +
            '<div class="print-subtitle">' + esc(E.getTemplateLabel(card.templateType)) + ' — موديل #' + esc(card.shortCode) + '</div>' +
          '</div>' +
          '<img src="./operations-assets/logo-italiano.png" alt="ITALIANO" class="print-logo" />' +
        '</div>' +

        '<div class="print-hero-grid" id="printScreenTopGrid">' +
          '<table class="print-kv-table" id="printPackingMetaTable">' +
            '<tbody>' +
              '<tr><th>المصنع</th><td>' + esc(card.factory || '—') + '</td></tr>' +
              '<tr><th>البراند</th><td>' + esc(card.brand || '—') + '</td></tr>' +
              '<tr><th>رقم التشغيلة</th><td><strong class="print-ltr-val">' + esc(card.runNumber || '—') + '</strong></td></tr>' +
              '<tr><th>الرقم المختصر</th><td><strong>' + esc(card.shortCode) + '</strong></td></tr>' +
              '<tr><th>تاريخ التشغيل</th><td class="mono">' + esc(firstProdDate) + '</td></tr>' +
              '<tr><th>تاريخ آخر إنتاج</th><td class="mono">' + esc(lastProdDate) + '</td></tr>' +
              '<tr><th>اسم الموديل</th><td><strong>' + esc(card.modelName || '—') + '</strong></td></tr>' +
              '<tr><th>نوع الباكينج</th><td>' + esc(E.getTemplateLabel(card.templateType)) + (isTranj ? ' (×2)' : ' (×1)') + '</td></tr>' +
              '<tr><th>المقاس</th><td><strong class="print-ltr-val">' + esc(card.sizeRange || '—') + '</strong></td></tr>' +
              '<tr><th>الرشيو</th><td><strong>' + fmtInt(computed.ratio) + '</strong></td></tr>' +
              '<tr><th>الخامة</th><td>' + esc(card.fabric || '—') + '</td></tr>' +
              '<tr><th>عدد الألوان</th><td><strong>' + fmtInt(computed.totals.colorsCount) + '</strong></td></tr>' +
              '<tr><th>الموسم</th><td>' + esc(card.season || '—') + '</td></tr>' +
              '<tr><th>حالة التشغيلة</th><td>' + (isClosed ? 'مكتملة / مغلقة' : 'تحت التشغيل') + '</td></tr>' +
              '<tr><th>نسبة الثري</th><td><strong>' + fmtPct(kpis.theriPct) + '</strong></td></tr>' +
              '<tr><th>نسبة المكسر</th><td><strong>' + fmtPct(kpis.brokenPct) + '</strong></td></tr>' +
              '<tr><th>نسبة الكفاءة</th><td><strong>' + fmtPct(kpis.kafaaPct) + '</strong></td></tr>' +
              '<tr><th>نسبة الدرجة</th><td><strong>' + fmtPct(kpis.gradePct) + '</strong></td></tr>' +
              '<tr><th>تقفيل الموديل</th><td><strong>' + fmtPct(kpis.modelClosingPct) + '</strong></td></tr>' +
            '</tbody>' +
          '</table>' +
          heroPhotoHtml +
        '</div>' +
      '</div>' +

      '<!-- ثانيًا: جدول الباكينج مباشرة أسفل البيانات والصورة + الإجماليات + التوقيعات + تفصيل النواقص -->' +
      '<div class="print-bottom-section" id="printBottomSection">' +
        mainTableHtml +
        signoffsTableHtml +
        '<div class="print-footer-details-grid' + (lowerShortageHtml ? ' has-subtable' : '') + '">' +
          lowerShortageHtml +
          summaryBoxHtml +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function renderPackingPrintPreviewContent() {
    var ws = getCurrentWs();
    var targetId = PRINT_SESSION.cardId || ws.activeCardId;
    var card = ws.packingCards.find(function (c) { return c.cardId === targetId; });
    if (!card) return false;
    var reg = buildRegistryForWorkspace(ws);
    var computed = E.computePackingCardState(card, getPackingOpsPulls(), reg);
    var html = buildPackingPrintSheetHtml(card, computed, reg, PRINT_SESSION.photoChoice);

    var previewBody = document.getElementById('packingPrintPreviewBody');
    var printRoot = document.getElementById('packingPrintRoot');
    if (!previewBody || !printRoot) return false;

    previewBody.innerHTML = html;
    printRoot.innerHTML = html;
    hydrateMissingMediaImages(previewBody);
    hydrateMissingMediaImages(printRoot);
    return true;
  }

  function exportPackingCardPdf(cardId) {
    var ws = getCurrentWs();
    PRINT_SESSION.cardId = cardId || ws.activeCardId;
    PRINT_SESSION.photoChoice = PRINT_SESSION.photoChoice || 'modelPhoto';
    // أفقي A4: الجدول 13 عموداً — الأفقي يمنع قص الأرقام في ملف PDF
    applyPrintOrientation('landscape');
    if (!renderPackingPrintPreviewContent()) {
      alert('تعذّر تجهيز ملف PDF — لم يتم العثور على بطاقة الباكينج المطلوبة.');
      return;
    }
    var done = function () {
      window.removeEventListener('afterprint', done);
      applyPrintOrientation('portrait');
    };
    window.addEventListener('afterprint', done);
    setTimeout(function () { window.print(); }, 60);
  }

  function openPackingPrintPreview(cardId) {
    var ws = getCurrentWs();
    PRINT_SESSION.cardId = cardId || ws.activeCardId;
    var modal = document.getElementById('packingPrintPreviewModal');
    var orientSel = document.getElementById('printOrientationSelect');
    if (!modal) return;

    // مزامنة اختيار الصورة مع أزرار الاختيار داخل نافذة المعاينة
    var radios = document.querySelectorAll('input[name="printPhotoChoice"]');
    for (var i = 0; i < radios.length; i++) {
      radios[i].checked = (radios[i].value === PRINT_SESSION.photoChoice);
    }

    // الورقة A4 بالطول (Portrait) افتراضيًا لجميع أنواع الباكينج
    var defaultOrient = 'portrait';
    if (orientSel) orientSel.value = defaultOrient;
    applyPrintOrientation(defaultOrient);

    if (!renderPackingPrintPreviewContent()) return;
    modal.hidden = false;
  }

  function closePackingPrintPreview() {
    var modal = document.getElementById('packingPrintPreviewModal');
    if (modal) modal.hidden = true;
  }


  // =========================================================================
  //  SILIO_OPS PERMANENT SUPABASE PERSISTENCE & CUT SILIO SYNC BRIDGE
  // =========================================================================

  function canDo(actKey) {
    if (!ctx) return true;
    if (ctx.isAdmin && ctx.isAdmin()) return true;
    if (ctx.can) return !!ctx.can(actKey);
    return false;
  }

  function syncUserFromSilio() {
    if (!ctx || !ctx.S) return;
    STATE.user.id = ctx.S.uid || null;
    STATE.user.name = ctx.S.who || 'مستخدم سيليو';
    STATE.user.isAdmin = !!(ctx.isAdmin && ctx.isAdmin());
    if (STATE.user.isAdmin) STATE.user.role = 'admin';
    else if (ctx.S.role === 'e') STATE.user.role = 'data_entry';
    else STATE.user.role = 'viewer';

    var uInp = document.getElementById('userNameInput');
    if (uInp) {
      uInp.value = STATE.user.name;
      uInp.readOnly = true;
    }
    var rSel = document.getElementById('userRoleSelect');
    if (rSel) {
      rSel.value = STATE.user.role;
      rSel.disabled = true;
    }
    var wipeBtn = document.getElementById('openWipeAllModalBtn');
    if (wipeBtn) {
      wipeBtn.hidden = true; // مخفي في التشغيل اليومي منعًا لمسح بيانات Supabase بالخطأ
    }
  }

  // ---- Signed URL resolver for CUT SILIO private model-images Storage bucket ----
  var SILIO_SIGNED_URL_CACHE = Object.create(null);
  var SILIO_SIGNED_URL_INFLIGHT = Object.create(null);
  var SILIO_SIGNED_TTL_MS = 45 * 60 * 1000;

  function isDirectImageUrl(s) {
    if (typeof s !== 'string') return false;
    var t = s.trim();
    return /^(https?:|data:|blob:|\.?\/)/i.test(t);
  }

  function extractSilioImagePath(silioModel, slot) {
    if (!silioModel) return null;
    if (slot === 'cuttingOrder') {
      var p = silioModel.permitImg;
      if (typeof p === 'string' && p.trim()) return p.trim();
      if (p && typeof p === 'object') {
        var pv = p.main || p.full || p.url || null;
        if (typeof pv === 'string' && pv.trim()) return pv.trim();
      }
      return null;
    }
    var im = silioModel.img;
    if (typeof im === 'string' && im.trim()) return im.trim();
    if (im && typeof im === 'object') {
      var iv = im.main || im.full || im.top || im.bottom || im.url || null;
      if (typeof iv === 'string' && iv.trim()) return iv.trim();
    }
    if (typeof silioModel.mainImg === 'string' && silioModel.mainImg.trim()) return silioModel.mainImg.trim();
    if (typeof silioModel.topImg === 'string' && silioModel.topImg.trim()) return silioModel.topImg.trim();
    return null;
  }

  function getCachedSignedUrl(rawPath) {
    if (!rawPath) return null;
    if (isDirectImageUrl(rawPath)) return rawPath;
    var hit = SILIO_SIGNED_URL_CACHE[rawPath];
    if (hit && hit.url && (Date.now() - hit.ts) < SILIO_SIGNED_TTL_MS) return hit.url;
    return null;
  }

  function resolveSilioStorageUrl(rawPath, fallbackSeason, onResolved) {
    if (!rawPath || typeof rawPath !== 'string') return;
    var cached = getCachedSignedUrl(rawPath);
    if (cached) {
      if (onResolved) onResolved(cached);
      return;
    }
    if (!(ctx && ctx.BE && typeof ctx.BE.imgUrl === 'function')) return;
    var firstSeg = rawPath.split('/')[0];
    var pathSeason = (firstSeg === 'summer' || firstSeg === 'winter')
      ? firstSeg
      : (fallbackSeason || getActiveSeasonKey());

    if (!SILIO_SIGNED_URL_INFLIGHT[rawPath]) {
      SILIO_SIGNED_URL_INFLIGHT[rawPath] = ctx.BE.imgUrl(rawPath, { context: 'live', season: pathSeason })
        .then(function (signedUrl) {
          delete SILIO_SIGNED_URL_INFLIGHT[rawPath];
          if (signedUrl && typeof signedUrl === 'string') {
            SILIO_SIGNED_URL_CACHE[rawPath] = { url: signedUrl, ts: Date.now() };
            return signedUrl;
          }
          return null;
        })
        .catch(function (err) {
          delete SILIO_SIGNED_URL_INFLIGHT[rawPath];
          console.warn('Silio storage image sign failed for', rawPath, err);
          return null;
        });
    }
    SILIO_SIGNED_URL_INFLIGHT[rawPath].then(function (signedUrl) {
      if (signedUrl && onResolved) onResolved(signedUrl);
    });
  }

  // ---- Supabase Permanent Data Layer (operations_pulls / batches / packing_cards / audit_logs) ----

  function dbPullRowToEngineRecord(row) {
    var raw = (row && row.raw_data && typeof row.raw_data === 'object') ? Object.assign({}, row.raw_data) : {};
    var rec = Object.assign(raw, {
      id: row.id,
      docNo: raw.docNo || row.doc_no || '',
      docDate: raw.docDate || row.doc_date || '',
      warehouseRaw: raw.warehouseRaw || row.warehouse || '',
      shortCode: E.normalizeModelNumber(row.short_code || raw.shortCode || ''),
      itemNameRaw: raw.itemNameRaw || row.item_name || '',
      itemCodeRaw: raw.itemCodeRaw || row.item_code || '',
      groupRaw: raw.groupRaw || row.group_name || '',
      departmentRaw: raw.departmentRaw || row.department || '',
      issuedToRaw: raw.issuedToRaw || row.issued_to || '',
      colorRaw: raw.colorRaw || row.color_raw || row.color_normalized || '',
      sizeRaw: raw.sizeRaw || row.size_raw || row.size_normalized || '',
      qty: Number(row.qty != null ? row.qty : (raw.qty || 0)),
      piecesPerTheri: row.pieces_per_theri != null ? Number(row.pieces_per_theri) : (raw.piecesPerTheri != null ? Number(raw.piecesPerTheri) : null),
      totalPieces: Number(row.total_pieces != null ? row.total_pieces : (raw.totalPieces || 0)),
      postingStatus: row.posting_status === 'posted' ? 'posted' : 'pending',
      postingBatchId: row.posting_batch_id || null,
      postedAt: row.posted_at || null,
      postedBy: row.posted_by || null,
      dupSnoozedUntil: row.dup_snoozed_until ? Date.parse(row.dup_snoozed_until) : null,
      createdAt: row.created_at || raw.createdAt || null
    });
    if (!rec.notesRaw) {
      if (row.category_key === 'theri') rec.notesRaw = 'ثري';
      else if (row.category_key === 'broken') rec.notesRaw = 'مكسر';
      else if (row.category_key === 'kafaa') rec.notesRaw = 'كفاءة';
      else if (row.category_key === 'grade') rec.notesRaw = 'درجة';
      else if (row.category_key === 'samples') rec.notesRaw = 'عينات';
      else if (row.category_key === 'defect_broken') rec.notesRaw = 'ديفوهات مكسر';
      else if (row.category_key === 'defect_grade') rec.notesRaw = 'ديفوهات درجة';
      else rec.notesRaw = row.category_label || '';
    }
    return rec;
  }

  function enginePullToDbRow(rec, season) {
    var enr = E.enrichPullRecords([rec])[0] || rec;
    return {
      id: enr.id,
      season: season,
      doc_no: enr.docNo || enr.docNoNormalized || null,
      doc_date: enr.docDate || enr.docDateNormalized || null,
      warehouse: enr.warehouseRaw || enr.warehouseNormalized || null,
      short_code: E.normalizeModelNumber(enr.shortCode || enr.modelNumberNormalized || ''),
      item_name: enr.itemNameRaw || enr.itemNameNormalized || null,
      item_code: enr.itemCodeRaw || null,
      group_name: enr.groupRaw || enr.groupNormalized || null,
      department: enr.departmentRaw || enr.departmentNormalized || null,
      issued_to: enr.issuedToRaw || enr.issuedToNormalized || null,
      color_raw: enr.colorRaw || null,
      color_normalized: enr.colorNormalized || null,
      size_raw: enr.sizeRaw || null,
      size_normalized: enr.sizeNormalized || null,
      qty: Number(enr.qty) || 0,
      pieces_per_theri: enr.piecesPerTheri != null ? Number(enr.piecesPerTheri) : null,
      total_pieces: Number(enr.totalPieces) || 0,
      category_key: enr.categoryKey || 'other',
      category_label: enr.categoryLabel || null,
      piece_role: enr.pieceRole || null,
      piece_role_label: enr.pieceRoleLabel || null,
      structure_confidence: enr.structureConfidence || 'exact',
      posting_status: 'pending',
      raw_data: enr,
      updated_at: new Date().toISOString()
    };
  }

  function persistPendingPullsToSupabase(records) {
    if (!Array.isArray(records) || records.length === 0) return Promise.resolve();
    if (!(ctx && ctx.BE && ctx.BE.sb)) {
      return Promise.reject(new Error('الاتصال بقاعدة البيانات Supabase غير جاهز.'));
    }
    var season = getActiveSeasonKey();
    var rows = records.map(function (r) { return enginePullToDbRow(r, season); });
    return clearDeletedRecordsMarks(rows.map(function (r) { return r.id; })).then(function () {
      return ctx.BE.sb.from('operations_pulls')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
    }).then(function (r) {
      if (r && r.error) throw new Error(r.error.message || 'خطأ في حفظ سحب السيستم');
    });
  }

  // ===== سجل الحذف الدائم: يضمن بقاء المحذوف مخفيًا بعد التحديث وعلى كل الأجهزة حتى تتم إضافته من جديد =====
  // scope: 'ops' = مخفي من شيت إنتاج التشغيل فقط، 'all' = مخفي من كل الشيتات (سحب + تشغيل + باكينج)
  function persistDeletedRecords(ids, scope) {
    ids = (ids || []).filter(Boolean);
    if (ids.length === 0) return Promise.resolve();
    if (!(ctx && ctx.BE && ctx.BE.sb)) return Promise.resolve();
    var season = getActiveSeasonKey();
    var rows = ids.map(function (id) { return { season: season, record_id: String(id), scope: (scope === 'all' || scope === 'pulls' || scope === 'log') ? scope : 'ops' }; });
    return ctx.BE.sb.from('operations_deleted_records')
      .upsert(rows, { onConflict: 'season,record_id' })
      .then(function (r) {
        if (r && r.error) console.warn('operations_deleted_records:', r.error.message);
      }, function (e) { console.warn('operations_deleted_records:', e); });
  }

  function clearDeletedRecordsMarks(ids) {
    ids = (ids || []).filter(Boolean);
    if (ids.length === 0) return Promise.resolve();
    if (!(ctx && ctx.BE && ctx.BE.sb)) return Promise.resolve();
    var season = getActiveSeasonKey();
    return ctx.BE.sb.from('operations_deleted_records')
      .delete().eq('season', season).in('record_id', ids.map(String))
      .then(function (r) {
        if (r && r.error) console.warn('operations_deleted_records clear:', r.error.message);
      }, function (e) { console.warn('operations_deleted_records clear:', e); });
  }

  function deletePendingPullsFromSupabase(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return Promise.resolve();
    if (!(ctx && ctx.BE && ctx.BE.sb)) {
      return Promise.reject(new Error('الاتصال بقاعدة البيانات Supabase غير جاهز.'));
    }
    var season = getActiveSeasonKey();
    return ctx.BE.sb.from('operations_pulls')
      .delete()
      .eq('season', season)
      .eq('posting_status', 'pending')
      .in('id', ids)
      .then(function (r) {
        if (r && r.error) throw new Error(r.error.message || 'خطأ في حذف السجلات المعلقة');
      });
  }

  function buildColorTargetsFromRowsAB(tmpl, rowsA, rowsB) {
    var aList = Array.isArray(rowsA) ? rowsA.filter(function (r) { return r && (r.color || r.req); }) : [];
    var bList = Array.isArray(rowsB) ? rowsB.filter(function (r) { return r && (r.color || r.req); }) : [];
    var targets = {};
    if (tmpl === 'tranj') {
      var maxLen = Math.max(aList.length, bList.length);
      for (var i = 0; i < maxLen; i++) {
        var cA = aList[i] && aList[i].color ? String(aList[i].color).trim() : '';
        var cB = bList[i] && bList[i].color ? String(bList[i].color).trim() : '';
        var keyColor = (cA && cB) ? (cA + '/' + cB) : (cA || cB);
        var reqVal = Number((aList[i] && aList[i].req) || (bList[i] && bList[i].req) || 0);
        if (!isFinite(reqVal) || reqVal < 0) reqVal = 0;
        if (keyColor) {
          targets[keyColor] = Object.prototype.hasOwnProperty.call(targets, keyColor)
            ? Number(targets[keyColor] || 0) + reqVal
            : reqVal;
        }
      }
    } else {
      var srcRows = aList.length > 0 ? aList : (tmpl === 'pants' ? bList : []);
      srcRows.forEach(function (r) {
        var c = r && r.color ? String(r.color).trim() : '';
        if (!c) return;
        var q = Number(r.req);
        if (!isFinite(q) || q < 0) q = 0;
        targets[c] = Object.prototype.hasOwnProperty.call(targets, c)
          ? Number(targets[c] || 0) + q
          : q;
      });
    }
    return targets;
  }

  // إعادة الفتح صارت تُحفظ في قاعدة البيانات. للبطاقات القديمة التي فُتحت قبل الحفظ
  // نستنتج «آخر إعادة فتح» من سجل الأقفال، فلا تختفي من «الموديلات المعلقة» بعد أي تحديث.
  function lastReopenStampFromLog(log) {
    if (!Array.isArray(log)) return { at: null, by: null };
    var at = null, by = null, lastCloseAt = null;
    log.forEach(function (l) {
      if (!l || !l.at) return;
      if (l.action === 'reopen') { at = l.at; by = l.userName || by; }
      else if (l.action === 'close') { lastCloseAt = l.at; }
    });
    if (!at) return { at: null, by: null };
    if (lastCloseAt && String(lastCloseAt) > String(at)) return { at: null, by: null };
    return { at: at, by: by };
  }

  function dbCardRowToEngineCard(row) {
    var det = (row && row.details && typeof row.details === 'object') ? row.details : {};
    var tmpl = row.template_type || 'tshirt';
    var targetsFromAB = buildColorTargetsFromRowsAB(tmpl, row.rows_a, row.rows_b);
    var colorTargets = Object.keys(targetsFromAB).length > 0
      ? targetsFromAB
      : (det.colorTargets && typeof det.colorTargets === 'object' ? Object.assign({}, det.colorTargets) : {});

    var customImages = {};
    var imgs = (row.images && typeof row.images === 'object') ? row.images : {};
    if (imgs.customModelPhoto) {
      customImages.modelPhoto = { url: imgs.customModelPhoto, fileName: 'remote-model-photo', sourceOrigin: 'custom_packing' };
    }
    if (imgs.customCuttingOrder) {
      customImages.cuttingOrder = { url: imgs.customCuttingOrder, fileName: 'remote-cutting-order', sourceOrigin: 'custom_packing' };
    }

    var __reopenStamp = lastReopenStampFromLog(det.lockLog);
    var __reopenAt = det.lastReopenedAt || __reopenStamp.at || null;
    var __reopenBy = det.lastReopenedBy || __reopenStamp.by || null;
    return {
      cardId: row.id,
      id: row.id,
      shortCode: E.normalizeModelNumber(row.short_code),
      templateType: tmpl,
      filterByTemplate: !!det.filterByTemplate,
      isManualExternalCard: !!det.isManualExternalCard,
      runNumber: row.run_number || row.short_code || '',
      factory: det.factory || 'اسبانية',
      brand: det.brand || 'ITALIANO',
      modelName: row.model_name || ('موديل ' + row.short_code),
      sizeRange: det.sizeRange || (tmpl === 'tranj' ? '12/14/16/18' : 'M>3XL'),
      ratio: E.parseCardRatio(row.ratio),
      fabric: det.fabric || '',
      season: det.seasonLabel || (row.season === 'winter' ? 'الشتوي' : 'الصيفي'),
      notes: det.notes || '',
      warehouseFilter: row.warehouse_filter || null,
      status: row.status === 'closed' ? 'closed' : 'open',
      lastClosedAt: row.closed_at || null,
      lastClosedBy: row.closed_by_name || null,
      colorTargets: colorTargets,
      committedBuckets: (row.committed_buckets && typeof row.committed_buckets === 'object') ? row.committed_buckets : {},
      committedExcluded: det.committedExcluded || { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: Array.isArray(det.committedAuditNotes) ? det.committedAuditNotes : [],
      consumedRecordIds: Array.isArray(row.consumed_record_ids) ? row.consumed_record_ids : [],
      linkedKafaaRecordIds: Array.isArray(row.linked_kafaa_record_ids) ? row.linked_kafaa_record_ids : [],
      closedPendingIds: Array.isArray(det.closedPendingIds) ? det.closedPendingIds : [],
      ignoredClosedRecordIds: Array.isArray(det.ignoredClosedRecordIds) ? det.ignoredClosedRecordIds : [],
      manualEdits: (row.manual_edits && typeof row.manual_edits === 'object' && Object.keys(row.manual_edits).length > 0)
        ? row.manual_edits
        : undefined,
      customImages: customImages,
      images: imgs,
      lockLog: Array.isArray(det.lockLog) ? det.lockLog : [],
      lastReopenedAt: __reopenAt,
      alarmHiddenForClosedAt: det.alarmHiddenForClosedAt || null,
      surplusWarnedColors: (det.surplusWarnedColors && typeof det.surplusWarnedColors === 'object') ? det.surplusWarnedColors : {},
      lastReopenedBy: __reopenBy
    };
  }

  // حذف إنتاج موديل يصفّر باكينجه: لا تبقى أرقام محفوظة بعد زوال مصدرها.
  // تبقى الأهداف المطلوبة (تهيئة) ويُصفَّر كل ما جاء من الإنتاج، وتعود البطاقة مفتوحة تنتظر إنتاجًا جديدًا.
  function resetPackingCardsForDeletedRecordIds(recordIds) {
    try {
      if (!Array.isArray(recordIds) || recordIds.length === 0) return 0;
      var ws = getCurrentWs();
      if (!ws || !Array.isArray(ws.packingCards) || ws.packingCards.length === 0) return 0;
      var pool = getRawEnrichedPulls();
      var byId = Object.create(null);
      for (var i = 0; i < pool.length; i++) { if (pool[i] && pool[i].id) byId[pool[i].id] = pool[i]; }
      var codes = Object.create(null);
      recordIds.forEach(function (id) {
        var rec = byId[id];
        if (rec && rec.shortCode) codes[String(rec.shortCode)] = true;
      });
      var keys = Object.keys(codes);
      if (keys.length === 0) return 0;
      var changed = [];
      ws.packingCards.forEach(function (card) {
        if (!card || keys.indexOf(String(card.shortCode)) === -1) return;
        card.committedBuckets = {};
        card.committedExcluded = { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 };
        card.committedAuditNotes = [];
        card.consumedRecordIds = [];
        card.consumedRecordAllocations = {};
        card.closedPendingIds = [];
        card.ignoredClosedRecordIds = [];
        card.status = 'open';
        card.lastClosedAt = null;
        card.lastClosedBy = null;
        card.lastReopenedAt = null;
        card.lastReopenedBy = null;
        card.lockLog = (Array.isArray(card.lockLog) ? card.lockLog : []).concat([{
          id: 'reset-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
          action: 'close',
          actionLabel: 'تصفير الباكينج بعد حذف الإنتاج',
          at: new Date().toISOString(),
          userName: (STATE.user && STATE.user.name) || 'مستخدم سيليو',
          role: (STATE.user && STATE.user.role) || 'data_entry'
        }]);
        if (STATE.lastClosedNoticeCardId === card.cardId) STATE.lastClosedNoticeCardId = null;
        if (ctx && ctx.BE && ctx.BE.sb) {
          try { persistPackingCardToSupabase(card).catch(function () {}); } catch (_) {}
        }
        try { syncSilioModelDoneFromPacking(card.shortCode, false); } catch (_) {}
        changed.push(card.shortCode);
      });
      if (changed.length === 0) return 0;
      saveState();
      STATE.packingDeleteNotice = {
        type: 'ok',
        text: 'تم حذف إنتاج الموديل ' + changed.join('، ') + ' وتصفير باكينجه بالكامل. الباكينج مفتوح الآن وينتظر إنتاجًا جديدًا.'
      };
      if (opsRootEl && opsRootEl.children.length > 0) renderAll();
      return changed.length;
    } catch (e) { return 0; }
  }

  // تصدير بطاقة باكينج: كانت الأزرار تنادي دوالًا غير موجودة فلا تفعل شيئًا.
  function findPackingCardById(cardId) {
    var ws = getCurrentWs();
    var list = (ws && ws.packingCards) || [];
    for (var i = 0; i < list.length; i++) { if (list[i] && list[i].cardId === cardId) return list[i]; }
    return null;
  }

  function exportPackingCardToExcel(cardId) {
    var card = findPackingCardById(cardId);
    if (!card) { alert('لم يتم العثور على بطاقة الباكينج.'); return; }
    var ws = getCurrentWs();
    var st;
    try { st = E.computePackingCardState(card, getEnrichedOpsPulls(), buildRegistryForWorkspace(ws)); }
    catch (e) { alert('تعذر تجهيز بيانات التصدير: ' + ((e && e.message) || e)); return; }
    var rows = [];
    rows.push(['رقم الموديل', card.shortCode]);
    rows.push(['اسم الموديل', card.modelName || '']);
    rows.push(['نوع الباكينج', E.getTemplateLabel(card.templateType)]);
    rows.push(['الحالة', card.status === 'closed' ? 'مغلق' : 'مفتوح']);
    rows.push(['تشغيلة', card.runNumber || '']);
    rows.push([]);
    rows.push(['اللون', 'المطلوب (قطع)', 'الإنتاج الفعلي (قطع)', 'النواقص']);
    (st.rows || []).forEach(function (r) {
      rows.push([r.color, r.targetPieces, r.colorTotalPieces, r.shortage]);
    });
    rows.push([]);
    rows.push(['إجمالي المطلوب', (st.totals || {}).targetPiecesSum, 'إجمالي الفعلي', (st.totals || {}).actualTotalPieces, 'إجمالي النواقص', (st.totals || {}).shortageSum]);
    var csv = '\ufeff' + rows.map(function (r) {
      return r.map(function (v) { return '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
    try {
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'packing-' + (card.shortCode || 'card') + '.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (_) {} }, 3000);
      if (ctx && ctx.toast) ctx.toast('تم تصدير باكينج الموديل #' + card.shortCode + ' إلى ملف Excel/CSV.');
    } catch (e2) {
      alert('تعذر إنشاء ملف التصدير: ' + ((e2 && e2.message) || e2));
    }
  }

  function exportPackingCardPdf(cardId) {
    var card = findPackingCardById(cardId);
    if (!card) { alert('لم يتم العثور على بطاقة الباكينج.'); return; }
    var ws = getCurrentWs();
    ws.activeCardId = card.cardId;
    var btn = document.querySelector('[data-print-card-id="' + card.cardId + '"]');
    if (btn) { btn.click(); return; }
    if (STATE.activeTab !== 'packing') STATE.activeTab = 'packing';
    saveState();
    renderAll();
    var btn2 = document.querySelector('#printPackingCardBtn, [data-print-card-id="' + card.cardId + '"]');
    if (btn2) { btn2.click(); return; }
    alert('تعذر فتح معاينة الطباعة لهذه البطاقة.');
  }

  // حذف إنتاج موديل يزيل سجلات السحب نفسها من «سحب السيستم» أيضًا، لا من إنتاج التشغيل فقط،
  // فتنخفض إجماليات التاب الأول ويعود الباكينج صفرًا كما يطلب المستخدم.
  // الحذف من «إنتاج التشغيل» صار حذفًا فعليًا من قاعدة البيانات (بلا نسخ مخفية):
  // تُحذف الحركة من operations_pulls، ويُصفَّر الباكينج، وتُمسح علاماتها القديمة إن وُجدت.
  function removeProductionRecordsEverywhere(recordIds) {
    if (!Array.isArray(recordIds) || recordIds.length === 0) return 0;
    var ws = getCurrentWs();
    if (!ws) return 0;
    var sKey = getActiveSeasonKey();
    var sb = (ctx && ctx.BE && ctx.BE.sb) ? ctx.BE.sb : null;
    if (!sb) { alert('تعذر الاتصال بقاعدة البيانات. لم يتم الحذف.'); return 0; }
    var set = Object.create(null);
    recordIds.forEach(function (id) { if (id) set[id] = true; });
    var chunks = [];
    for (var i = 0; i < recordIds.length; i += 200) chunks.push(recordIds.slice(i, i + 200));
    var before = (ws.pulls || []).length;
    Promise.all(chunks.map(function (ch) {
      return sb.from('operations_pulls').delete().eq('season', sKey).in('id', ch).then(
        function (r) { return r; },
        function (e) { return { error: { message: String(e) } }; }
      );
    })).then(function (results) {
      var bad = null;
      results.forEach(function (r) { if (r && r.error) bad = r.error; });
      if (bad) {
        alert('فشل حذف الإنتاج من قاعدة البيانات: ' + ((bad && bad.message) || bad) + ' — لم يتغيّر شيء.');
        try { loadSeasonFromSupabase(sKey); } catch (e) {}
        return;
      }
      try {
        resetPackingCardsForDeletedRecordIds(recordIds);
        ws.pulls = (ws.pulls || []).filter(function (r) { return !(r && set[r.id]); });
        saveState();
        renderAll();
        if (STATE.opsNotice) {
          STATE.opsNotice.text = STATE.opsNotice.text + ' وحُذفت الحركة من «سحب السيستم» ومن الباكينج.';
        }
      } catch (e) {}
      chunks.forEach(function (ch) {
        sb.from('operations_deleted_records').delete().eq('season', sKey).in('record_id', ch);
      });
    }, function (e) {
      alert('فشل حذف الإنتاج: ' + e + ' — لم يتغيّر شيء.');
    });
    return before;
  }

  function persistPackingCardToSupabase(card) {
    if (!card) return Promise.resolve();
    if (!(ctx && ctx.BE && ctx.BE.sb)) {
      return Promise.reject(new Error('الاتصال بقاعدة البيانات Supabase غير جاهز.'));
    }
    var season = getActiveSeasonKey();
    var cardId = card.cardId || card.id || ('card_' + E.normalizeModelNumber(card.shortCode) + '_' + (card.templateType || 'tshirt'));
    card.cardId = cardId;
    card.id = cardId;
    var imgs = Object.assign({}, card.images || {});
    if (card.customImages && card.customImages.modelPhoto && card.customImages.modelPhoto.url) {
      imgs.customModelPhoto = card.customImages.modelPhoto.url;
    }
    if (card.customImages && card.customImages.cuttingOrder && card.customImages.cuttingOrder.url) {
      imgs.customCuttingOrder = card.customImages.cuttingOrder.url;
    }

    var row = {
      id: cardId,
      season: season,
      short_code: E.normalizeModelNumber(card.shortCode),
      model_name: card.modelName || ('موديل ' + card.shortCode),
      template_type: card.templateType || 'tshirt',
      run_number: card.runNumber || card.shortCode || '',
      ratio: E.parseCardRatio(card.ratio),
      warehouse_filter: card.warehouseFilter || null,
      status: card.status === 'closed' ? 'closed' : 'open',
      closed_at: card.status === 'closed' ? (card.lastClosedAt || new Date().toISOString()) : null,
      closed_by: card.status === 'closed' ? (STATE.user.id || null) : null,
      closed_by_name: card.status === 'closed' ? (card.lastClosedBy || STATE.user.name || null) : null,
      source_sheet: card.isManualExternalCard ? 'manual_external' : 'silio_shortage_models',
      is_standalone_kafaa: card.templateType === 'kafaa',
      manual_edits: card.manualEdits || {},
      committed_buckets: card.committedBuckets || {},
      consumed_record_ids: Array.isArray(card.consumedRecordIds) ? card.consumedRecordIds : [],
      linked_kafaa_record_ids: Array.isArray(card.linkedKafaaRecordIds) ? card.linkedKafaaRecordIds : [],
      images: imgs,
      details: {
        factory: card.factory || 'اسبانية',
        brand: card.brand || 'ITALIANO',
        sizeRange: card.sizeRange || '',
        fabric: card.fabric || '',
        seasonLabel: card.season || '',
        notes: card.notes || '',
        filterByTemplate: !!card.filterByTemplate,
        isManualExternalCard: !!card.isManualExternalCard,
        colorTargets: card.colorTargets || {},
        committedExcluded: card.committedExcluded || { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
        committedAuditNotes: Array.isArray(card.committedAuditNotes) ? card.committedAuditNotes : [],
        closedPendingIds: Array.isArray(card.closedPendingIds) ? card.closedPendingIds : [],
        ignoredClosedRecordIds: Array.isArray(card.ignoredClosedRecordIds) ? card.ignoredClosedRecordIds : [],
        lastReopenedAt: card.lastReopenedAt || null,
        lastReopenedBy: card.lastReopenedBy || null,
        alarmHiddenForClosedAt: card.alarmHiddenForClosedAt || null,
        surplusWarnedColors: card.surplusWarnedColors || {},
        lockLog: Array.isArray(card.lockLog) ? card.lockLog : []
      },
      updated_at: new Date().toISOString()
    };

    function doUpsert(rw) {
      return ctx.BE.sb.from('operations_packing_cards').upsert(rw, { onConflict: 'season,id' });
    }
    return doUpsert(row).then(function (r) {
      if (r && r.error) {
        var msg = String(r.error.message || '');
        // نفس رقم البطاقة موجود في موسم آخر (الفهرس الفريد على id وحده): نحفظ هذه البطاقة برقم خاص بموسمها
        // بدون المساس بصف الموسم الآخر. إعادة الحفظ بعد ذلك تحدّث ولا تُنشئ.
        if (r.error.code === '23505' || /ops_cards_id_idx|duplicate key/i.test(msg)) {
          var oldId = row.id;
          var newId = oldId + '_' + season;
          if (/_(summer|winter)$/.test(oldId)) throw new Error(msg);
          var row2 = Object.assign({}, row, { id: newId });
          return doUpsert(row2).then(function (r2) {
            if (r2 && r2.error) throw new Error(r2.error.message || 'فشل حفظ بطاقة الباكينج');
            card.cardId = newId;
            card.id = newId;
            var wsF = getCurrentWs();
            if (wsF && wsF.activeCardId === oldId) wsF.activeCardId = newId;
          });
        }
        throw new Error(msg || 'فشل حفظ بطاقة الباكينج');
      }
    });
  }

  function deletePackingCardsFromSupabase(cardIds) {
    if (!Array.isArray(cardIds) || cardIds.length === 0) return Promise.resolve();
    if (!(ctx && ctx.BE && ctx.BE.sb)) return Promise.resolve();
    var season = getActiveSeasonKey();
    return ctx.BE.sb.from('operations_packing_cards')
      .delete()
      .eq('season', season)
      .in('id', cardIds)
      .then(function (r) {
        if (r && r.error) throw new Error(r.error.message || 'فشل حذف بطاقات الباكينج');
      });
  }

  function syncSilioModelDoneFromPacking(shortCode, isClosed) {
    if (!(ctx && ctx.S && Array.isArray(ctx.S.models) && ctx.col)) return Promise.resolve();
    var normCode = E.normalizeModelNumber(shortCode);
    var match = ctx.S.models.find(function (m) {
      return m && E.normalizeModelNumber(m.code) === normCode;
    });
    if (!match || !match._id) return Promise.resolve();
    var patch = isClosed
      ? { done: true, reopen: false, doneAt: new Date().toISOString() }
      : { done: false, reopen: true };
    return ctx.col('models').doc(match._id).update(patch).catch(function (err) {
      console.warn('Silio model done status sync note:', err);
    });
  }

  // قراءة كاملة متعددة الصفحات: واجهة قاعدة البيانات ترجع 1000 صف كحد أقصى،
  // وكانت علامات الحذف تُقرأ ناقصة فيعود المحذوف بعد إعادة الفتح.
  function fetchAllSeasonRows(table, cols, sKey, orderCol) {
    var pageSize = 1000, from = 0, acc = [];
    function step() {
      var qy = ctx.BE.sb.from(table).select(cols).eq('season', sKey);
      if (orderCol) qy = qy.order(orderCol, { ascending: true });
      qy = qy.range(from, from + pageSize - 1);
      return qy.then(function (r) {
        if (r && r.error) return { error: r.error, data: acc };
        var rows = (r && r.data) || [];
        acc = acc.concat(rows);
        if (rows.length < pageSize) return { data: acc };
        from += pageSize;
        if (from > 500000) return { data: acc };
        return step();
      }, function (e) { return { error: e, data: acc }; });
    }
    return step();
  }

  function loadSeasonFromSupabase(season) {
    var sKey = (season === 'winter' || season === 'summer') ? season : getActiveSeasonKey();
    STATE.activeWorkspace = sKey;
    if (!STATE.workspaces[sKey]) STATE.workspaces[sKey] = createEmptySeasonWs();
    if (!(ctx && ctx.BE && ctx.BE.sb && ctx.S && ctx.S.uid)) {
      return Promise.resolve();
    }
    opsLoadingFromDb = true;
    var sb = ctx.BE.sb;
    return Promise.all([
      fetchAllSeasonRows('operations_pulls', '*', sKey, 'created_at'),
      fetchAllSeasonRows('operations_batches', '*', sKey, 'posted_at'),
      fetchAllSeasonRows('operations_packing_cards', '*', sKey, 'created_at'),
      sb.from('operations_audit_logs').select('*').eq('season', sKey).order('created_at', { ascending: false }).limit(200),
      fetchAllSeasonRows('operations_deleted_records', 'record_id,scope', sKey, null)
    ]).then(function (results) {
      opsLoadingFromDb = false;
      var ws = STATE.workspaces[sKey] || createEmptySeasonWs();
      var prevActiveId = ws.activeCardId;

      var pullsRes = results[0];
      var batchesRes = results[1];
      var cardsRes = results[2];
      var logsRes = results[3];

      if (pullsRes && !pullsRes.error && Array.isArray(pullsRes.data)) {
        ws.pulls = pullsRes.data.map(dbPullRowToEngineRecord);
        var snoozeMap = Object.create(null);
        ws.pulls.forEach(function (r) {
          if (r && r.dupSnoozedUntil && r.dupSnoozedUntil > Date.now()) snoozeMap[r.id] = r.dupSnoozedUntil;
        });
        var prevSnooze = (ws.dupSnoozed && typeof ws.dupSnoozed === 'object') ? ws.dupSnoozed : {};
        Object.keys(prevSnooze).forEach(function (id) {
          if (!snoozeMap[id] && prevSnooze[id] > Date.now()) snoozeMap[id] = prevSnooze[id];
        });
        ws.dupSnoozed = snoozeMap;
      }
      var delRes = results[4];
      var delLogs = Object.create(null);
      if (delRes && !delRes.error && Array.isArray(delRes.data)) {
        var delAll = Object.create(null);
        var opsDel = Array.isArray(ws.opsDeletedRecordIds) ? ws.opsDeletedRecordIds.slice() : [];
        var hiddenPulls = Array.isArray(ws.pullsHiddenIds) ? ws.pullsHiddenIds.slice() : [];
        delRes.data.forEach(function (d) {
          if (!d || !d.record_id) return;
          if (d.scope === 'all') { delAll[d.record_id] = true; if (opsDel.indexOf(d.record_id) === -1) opsDel.push(d.record_id); }
          else if (d.scope === 'pulls') { if (hiddenPulls.indexOf(d.record_id) === -1) hiddenPulls.push(d.record_id); }
          else if (d.scope === 'log') delLogs[d.record_id] = true;
          else { delAll[d.record_id] = true; if (opsDel.indexOf(d.record_id) === -1) opsDel.push(d.record_id); }
        });
        ws.pullsHiddenIds = hiddenPulls;
        ws.pulls = (ws.pulls || []).filter(function (r) { return !(r && delAll[r.id]); });
        ws.opsDeletedRecordIds = opsDel;
      }
      if (batchesRes && !batchesRes.error && Array.isArray(batchesRes.data)) {
        ws.postingBatches = batchesRes.data.map(function (b) {
          return {
            batchId: b.id,
            id: b.id,
            batchNumber: b.batch_number,
            postedAt: b.posted_at,
            postedDay: E.toLocalDateKey(b.posted_at),
            postedByUuid: b.posted_by || null,
            postedBy: b.posted_by_name || b.posted_by || '',
            postedByName: b.posted_by_name,
            userName: b.posted_by_name,
            status: b.is_rolled_back ? 'rolled_back' : 'posted',
            rolledBackAt: b.rolled_back_at || null,
            rolledBackBy: b.rolled_back_by || null,
            rolledBackByName: b.rolled_back_by_name || null,
            recordIds: Array.isArray(b.record_ids) ? b.record_ids : [],
            recordsCount: Number(b.records_count) || 0,
            qtySum: Number(b.qty_sum) || 0,
            piecesSum: Number(b.total_pieces) || 0,
            totalUnifiedSum: Number(b.total_unified) || 0
          };
        });
      }
      if (cardsRes && !cardsRes.error && Array.isArray(cardsRes.data)) {
        ws.packingCards = cardsRes.data.map(dbCardRowToEngineCard);
        if (prevActiveId && ws.packingCards.some(function (c) { return c.cardId === prevActiveId; })) {
          ws.activeCardId = prevActiveId;
        } else if (ws.packingCards.length > 0) {
          var firstOpen = ws.packingCards.find(function (c) { return c.status !== 'closed'; });
          ws.activeCardId = (firstOpen || ws.packingCards[0]).cardId;
        } else {
          ws.activeCardId = null;
        }
      }
      if (logsRes && !logsRes.error && Array.isArray(logsRes.data)) {
        ws.postingAuditLog = logsRes.data.map(function (lg) {
          var det = (lg.details && typeof lg.details === 'object') ? lg.details : {};
          return {
            id: lg.id,
            at: lg.created_at,
            timestamp: lg.created_at,
            action: lg.event_type === 'batch_rollback' ? 'rollback' : 'post',
            event_type: lg.event_type,
            actionLabel: lg.event_type === 'batch_rollback' ? 'إلغاء آخر ترحيل' : 'ترحيل شغل',
            userName: lg.performed_by_name || '—',
            recordsCount: Number(det.records_count || det.records_rolled_back || 0),
            piecesSum: Number(det.total_pieces || 0),
            batch_id: lg.batch_id || null,
            details: det
          };
        });
      }
      if (Object.keys(delLogs).length > 0) {
        ws.postingAuditLog = (ws.postingAuditLog || []).filter(function (lg) { return !(lg && delLogs[lg.id]); });
      }
      STATE.workspaces[sKey] = ws;
      if (ctx && ctx.S && Array.isArray(ctx.S.models) && ctx.S.models.length > 0) {
        syncFromSilioModels(ctx.S.models, { skipRemoteRpc: true });
      }
    }).catch(function (err) {
      opsLoadingFromDb = false;
      console.warn('Operations Supabase load error:', err);
      STATE.dailyNotice = { type: 'err', text: 'تعذر تحميل بيانات التشغيل من Supabase: ' + ((err && err.message) || err) };
    });
  }

  // ---- شبكة أمان: فحص دوري رخيص (عدد الصفوف) لو حدثت أي فجوة في المزامنة الفورية ----
  var opsPollTimer = null, opsPollGap = 60000, opsRealtimeDropped = false;
  function stopOpsPoll() { if (opsPollTimer) { clearInterval(opsPollTimer); opsPollTimer = null; } }
  function startOpsPoll(scheduleRefresh, gapMs) {
    if (opsPollTimer && opsPollGap === gapMs) return;
    stopOpsPoll();
    opsPollGap = gapMs || 60000;
    var last = null;
    var tick = function () {
      if (document.body.getAttribute('data-mod') !== 'operations') return;
      var sKey = getActiveSeasonKey();
      Promise.all([
        ctx.BE.sb.from('operations_pulls').select('id', { count: 'exact', head: true }).eq('season', sKey),
        ctx.BE.sb.from('operations_batches').select('id', { count: 'exact', head: true }).eq('season', sKey),
        ctx.BE.sb.from('operations_packing_cards').select('id', { count: 'exact', head: true }).eq('season', sKey)
      ]).then(function (rs) {
        var sig = rs.map(function (r) { return (r && !r.error && r.count != null) ? r.count : 'x'; }).join('|');
        if (last !== null && sig !== last && sig.indexOf('x') === -1) { scheduleRefresh(); }
        last = sig;
      }).catch(function () {});
    };
    tick();
    opsPollTimer = setInterval(tick, opsPollGap);
  }

  function subscribeOpsRealtime(season) {
    if (!(ctx && ctx.BE && ctx.BE.sb && typeof ctx.BE.sb.channel === 'function')) return;
    var sKey = (season === 'winter' || season === 'summer') ? season : getActiveSeasonKey();
    if (opsRealtimeChannel && opsRealtimeSeason === sKey) return;
    if (opsRealtimeChannel) {
      try { ctx.BE.sb.removeChannel(opsRealtimeChannel); } catch (_) {}
      opsRealtimeChannel = null;
    }
    opsRealtimeSeason = sKey;
    var scheduleRefresh = function () {
      clearTimeout(opsRealtimeTimer);
      opsRealtimeTimer = setTimeout(function () {
        if (opsRootEl && opsRootEl.children.length > 0 && document.body.getAttribute('data-mod') === 'operations') {
          loadSeasonFromSupabase(getActiveSeasonKey()).then(function () { renderAll(); });
        }
      }, 350);
    };
    opsRealtimeChannel = ctx.BE.sb
      .channel('silio_ops_rt_' + sKey)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operations_pulls', filter: 'season=eq.' + sKey }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operations_batches', filter: 'season=eq.' + sKey }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'operations_packing_cards', filter: 'season=eq.' + sKey }, scheduleRefresh)
      .subscribe(function (status) {
        try {
          if (status === 'SUBSCRIBED') {
            if (opsRealtimeDropped) { opsRealtimeDropped = false; scheduleRefresh(); }
            startOpsPoll(scheduleRefresh, 60000);
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            opsRealtimeDropped = true;
            startOpsPoll(scheduleRefresh, 15000);
          }
        } catch (_) {}
      });
  }

  // ---- CUT SILIO Model -> Packing Card Sync (Tranj + Tshirt + Pants + Images) ----

  function mapSilioModelToPackingCard(silioModel, existingCard) {
    if (!silioModel) return null;
    var code = E.normalizeModelNumber(silioModel.code);
    if (!code) return null;

    var kind = silioModel.kind || '';
    var typeText = silioModel.type || '';
    var tmpl = 'tshirt';
    if (kind === 'set' || typeText.indexOf('ترنج') !== -1) tmpl = 'tranj';
    else if (kind === 'pants' || typeText.indexOf('بنطلون') !== -1 || typeText.indexOf('شروال') !== -1) tmpl = 'pants';

    var cardId = (existingCard && (existingCard.cardId || existingCard.id)) || ('card_' + code + '_' + tmpl);
    var ratio = (existingCard && existingCard.ratio) ? Number(existingCard.ratio) : (tmpl === 'tranj' ? 4 : 5);

    // Rebuild colorTargets faithfully for ALL 3 templates (Tranj A/B order + Tshirt + Pants)
    var colorTargets = buildColorTargetsFromRowsAB(tmpl, silioModel.A, silioModel.B);

    var imgModelPath = extractSilioImagePath(silioModel, 'modelPhoto');
    var imgPermitPath = extractSilioImagePath(silioModel, 'cuttingOrder');

    if (existingCard) {
      var updated = Object.assign({}, existingCard);
      updated.cardId = cardId;
      updated.id = cardId;
      if (existingCard.templateType !== 'kafaa') {
        updated.templateType = tmpl;
      }
      updated.modelName = typeText || existingCard.modelName || ('موديل ' + code);
      if (silioModel.fabric !== undefined) updated.fabric = silioModel.fabric || '';
      updated.season = silioModel.season || (ctx && ctx.seasonName ? ctx.seasonName() : (existingCard.season || 'الصيفي'));
      if (Object.keys(colorTargets).length > 0) {
        updated.colorTargets = colorTargets;
      }
      updated.images = Object.assign({}, existingCard.images || {}, {
        inheritedModelPhotoPath: imgModelPath || null,
        inheritedCuttingOrderPath: imgPermitPath || null
      });
      // CRITICAL: NEVER auto-close a Packing Card from silioModel.done! Status comes ONLY from Operations DB!
      return updated;
    }

    return {
      cardId: cardId,
      id: cardId,
      shortCode: code,
      templateType: tmpl,
      filterByTemplate: false,
      runNumber: code,
      factory: 'اسبانية',
      brand: 'ITALIANO',
      modelName: typeText || ('موديل ' + code),
      sizeRange: tmpl === 'tranj' ? '12/14/16/18' : 'M>3XL',
      ratio: ratio,
      fabric: silioModel.fabric || '',
      season: silioModel.season || (ctx && ctx.seasonName ? ctx.seasonName() : 'الصيفي'),
      notes: '',
      status: 'open', // ALWAYS open until explicitly closed in Operations!
      colorTargets: colorTargets,
      committedBuckets: {},
      committedExcluded: { samplesPieces: 0, defectBrokenPieces: 0, defectGradePieces: 0, recordsCount: 0 },
      committedAuditNotes: [],
      consumedRecordIds: [],
      linkedKafaaRecordIds: [],
      closedPendingIds: [],
      ignoredClosedRecordIds: [],
      customImages: {},
      images: {
        inheritedModelPhotoPath: imgModelPath || null,
        inheritedCuttingOrderPath: imgPermitPath || null
      },
      lockLog: []
    };
  }

  function applyResolvedRegistryImage(ws, code, slot, rawPath, signedUrl) {
    if (!ws || !code || !signedUrl) return;
    var updatedAny = false;
    ['shortageModels', 'completedModels'].forEach(function (lk) {
      var arr = ws[lk];
      if (!Array.isArray(arr)) return;
      for (var i = 0; i < arr.length; i++) {
        if (E.normalizeModelNumber(arr[i] && arr[i].shortCode) === code) {
          arr[i].images = arr[i].images || {};
          arr[i].images[slot] = {
            url: signedUrl,
            storagePath: rawPath,
            fileName: (slot === 'cuttingOrder' ? 'permit-' : 'model-') + code,
            sourceOrigin: 'model_card'
          };
          updatedAny = true;
        }
      }
    });
    if (updatedAny && opsRootEl && opsRootEl.children.length > 0) {
      if (STATE.activeTab === 'packing') renderPacking();
      var pm = document.getElementById('packingPrintPreviewModal');
      if (pm && !pm.hidden) renderPackingPrintPreviewContent();
    }
  }

  function syncSilioRegistryModel(ws, silioModel) {
    if (!ws || !silioModel || !silioModel.code) return;
    var code = E.normalizeModelNumber(silioModel.code);
    if (!code) return;
    // حالة الموديل في سجل التشغيل مرتبطة بحالة الباكينج الحقيقية (مغلق فقط بعد الإغلاق الفعلي للباكينج)
    var matchingCard = (ws.packingCards || []).find(function (c) {
      return c && E.normalizeModelNumber(c.shortCode) === code && c.templateType !== 'kafaa';
    });
    var isPackingClosed = !!(matchingCard && matchingCard.status === 'closed');
    var listKey = isPackingClosed ? 'completedModels' : 'shortageModels';
    var otherKey = isPackingClosed ? 'shortageModels' : 'completedModels';
    ws[listKey] = Array.isArray(ws[listKey]) ? ws[listKey] : [];
    ws[otherKey] = Array.isArray(ws[otherKey]) ? ws[otherKey].filter(function (m) {
      return E.normalizeModelNumber(m && m.shortCode) !== code;
    }) : [];
    var existing = ws[listKey].find(function (m) { return E.normalizeModelNumber(m && m.shortCode) === code; });
    var imgs = (existing && existing.images) ? Object.assign({}, existing.images) : {};
    var curSeason = getActiveSeasonKey();

    var slots = [
      { key: 'modelPhoto', path: extractSilioImagePath(silioModel, 'modelPhoto') },
      { key: 'cuttingOrder', path: extractSilioImagePath(silioModel, 'cuttingOrder') }
    ];

    slots.forEach(function (sl) {
      if (!sl.path) {
        if (imgs[sl.key] && imgs[sl.key].sourceOrigin === 'model_card') {
          delete imgs[sl.key];
        }
        return;
      }
      var readyUrl = getCachedSignedUrl(sl.path);
      if (readyUrl) {
        imgs[sl.key] = {
          url: readyUrl,
          storagePath: sl.path,
          fileName: (sl.key === 'cuttingOrder' ? 'permit-' : 'model-') + code,
          sourceOrigin: 'model_card'
        };
      } else {
        if (!(imgs[sl.key] && imgs[sl.key].storagePath === sl.path && isDirectImageUrl(imgs[sl.key].url))) {
          delete imgs[sl.key];
        }
        resolveSilioStorageUrl(sl.path, curSeason, function (signedUrl) {
          applyResolvedRegistryImage(getCurrentWs(), code, sl.key, sl.path, signedUrl);
        });
      }
    });

    var entry = {
      shortCode: code,
      modelName: silioModel.type || ('موديل ' + code),
      note: isPackingClosed ? 'باكينج مغلق ومكتمل' : 'معلق تحت التشغيل حتى إغلاق الباكينج',
      images: imgs
    };
    if (existing) Object.assign(existing, entry);
    else ws[listKey].push(entry);
  }

  function hydrateSilioModelImages() {
    if (ctx && ctx.S && Array.isArray(ctx.S.models) && ctx.S.models.length > 0) {
      var ws = getCurrentWs();
      ctx.S.models.forEach(function (sm) {
        if (sm && sm.code) syncSilioRegistryModel(ws, sm);
      });
    }
  }

  function syncFromSilioModels(silioModelsList, opts) {
    if (!Array.isArray(silioModelsList) || silioModelsList.length === 0) return 0;
    var ws = getCurrentWs();
    if (!Array.isArray(ws.packingCards)) ws.packingCards = [];
    var syncedCount = 0;
    var skipRemote = !!(opts && opts.skipRemoteRpc);

    silioModelsList.forEach(function (sm) {
      if (!sm || !sm.code) return;
      var normCode = E.normalizeModelNumber(sm.code);
      if (!normCode) return;

      var existingIdx = -1;
      for (var i = 0; i < ws.packingCards.length; i++) {
        if (E.normalizeModelNumber(ws.packingCards[i].shortCode) === normCode && ws.packingCards[i].templateType !== 'kafaa') {
          existingIdx = i;
          break;
        }
      }
      if (existingIdx !== -1) {
        ws.packingCards[existingIdx] = mapSilioModelToPackingCard(sm, ws.packingCards[existingIdx]);
      } else {
        var newCard = mapSilioModelToPackingCard(sm, null);
        if (newCard) {
          ws.packingCards.unshift(newCard);
          if (!ws.activeCardId) ws.activeCardId = newCard.cardId;
          syncedCount++;
          if (!skipRemote && ctx && ctx.BE && typeof ctx.BE.opsSyncModelCard === 'function' && canDo('ops.packing.edit')) {
            try {
              ctx.BE.opsSyncModelCard(getActiveSeasonKey(), sm.code, sm).catch(function () {});
            } catch (_) {}
          }
        }
      }
      syncSilioRegistryModel(ws, sm);
    });

    return syncedCount;
  }

  function syncModelFromSilio(silioModel) {
    if (!silioModel || !silioModel.code) return Promise.resolve(0);
    var count = syncFromSilioModels([silioModel], { skipRemoteRpc: true });
    if (ctx && ctx.BE && typeof ctx.BE.opsSyncModelCard === 'function') {
      try {
        ctx.BE.opsSyncModelCard(getActiveSeasonKey(), silioModel.code, silioModel).catch(function () {});
      } catch (_) {}
    }
    if (opsRootEl && opsRootEl.children.length > 0) renderAll();
    if (count > 0) { try { setTimeout(function () { postNowAfterSave(null, null); }, 1500); } catch (_) {} }
    return Promise.resolve(count);
  }

  // Cutting completion in CUT SILIO does NOT auto-close Packing Card!
  function onModelDone(silioModel) {
    if (!silioModel || !silioModel.code) return;
    var ws = getCurrentWs();
    syncSilioRegistryModel(ws, silioModel);
    if (opsRootEl && opsRootEl.children.length > 0) renderAll();
  }

  function onModelReopened(silioModel) {
    if (!silioModel || !silioModel.code) return;
    var ws = getCurrentWs();
    syncSilioRegistryModel(ws, silioModel);
    if (opsRootEl && opsRootEl.children.length > 0) renderAll();
  }

  function bindPrintPreviewControlsOnce() {
    var orientSel = document.getElementById('printOrientationSelect');
    if (orientSel && !orientSel._opsBound) {
      orientSel._opsBound = true;
      orientSel.addEventListener('change', function () {
        applyPrintOrientation(orientSel.value);
      });
    }
    var photoRadios = document.querySelectorAll('#operations-root input[name="printPhotoChoice"]');
    for (var pr = 0; pr < photoRadios.length; pr++) {
      if (!photoRadios[pr]._opsBound) {
        photoRadios[pr]._opsBound = true;
        photoRadios[pr].addEventListener('change', function (ev) {
          PRINT_SESSION.photoChoice = ev.target.value === 'cuttingOrder' ? 'cuttingOrder' : 'modelPhoto';
          renderPackingPrintPreviewContent();
        });
      }
    }
  }

  function switchTab(tabName) {
    if (VALID_TABS.indexOf(tabName) === -1) return;
    STATE.activeTab = tabName;
    saveState();
    renderAll();
  }

  var OPS = {
    mount: function (container, silioCtx) {
      if (boundCtx) {
        ctx = Object.create(boundCtx);
        if (silioCtx && typeof silioCtx === 'object') {
          Object.keys(silioCtx).forEach(function (k) {
            if (!(k in boundCtx)) ctx[k] = silioCtx[k];
          });
        }
      } else if (silioCtx) {
        ctx = silioCtx;
      }
      if (!container) return;
      opsRootEl = container;
      if (container.children.length === 0) {
        container.innerHTML = SHELL_HTML;
      }
      loadSavedTheme();
      attachEvents();
      bindPrintPreviewControlsOnce();
      syncUserFromSilio();

      if (!seasonHookBound && ctx && ctx.BE && typeof ctx.BE.onSeason === 'function') {
        seasonHookBound = true;
        ctx.BE.onSeason(function (newSeason) {
          STATE.activeWorkspace = (newSeason === 'winter' || newSeason === 'summer') ? newSeason : 'summer';
          subscribeOpsRealtime(STATE.activeWorkspace);
          loadSeasonFromSupabase(STATE.activeWorkspace).then(function () {
            if (opsRootEl && opsRootEl.children.length > 0) renderAll();
          });
        });
      }

      var curSeason = getActiveSeasonKey();
      subscribeOpsRealtime(curSeason);
      renderAll();
      loadSeasonFromSupabase(curSeason).then(function () {
        hydrateSilioModelImages();
        renderAll();
      });
    },

    unmount: function () {
      stopActiveCameraStream();
    },

    onLogout: function () {
      OPS.unmount();
      if (opsRealtimeChannel && ctx && ctx.BE && ctx.BE.sb) {
        try { ctx.BE.sb.removeChannel(opsRealtimeChannel); } catch (_) {}
      }
      opsRealtimeChannel = null;
      opsRealtimeSeason = null;
      STATE.activeTab = 'pulls';
      STATE.workspaces.summer = createEmptySeasonWs();
      STATE.workspaces.winter = createEmptySeasonWs();
    },

    bind: function (silioCtx) {
      boundCtx = silioCtx;
      ctx = silioCtx;
    },

    onModelDeleted: function (modelCode) {
      if (!modelCode) return;
      var code = E.normalizeModelNumber(modelCode);
      if (!code) return;
      var ws = getCurrentWs();
      ws.shortageModels = (ws.shortageModels || []).filter(function (m) {
        return E.normalizeModelNumber(m && m.shortCode) !== code;
      });
      if (opsRootEl && opsRootEl.children.length > 0) renderAll();
    },

    refreshFromCatalog: function (modelsList) {
      var cnt = syncFromSilioModels(modelsList);
      if (opsRootEl && opsRootEl.children.length > 0) renderAll();
      return cnt;
    },

    reloadFromDatabase: function () {
      return loadSeasonFromSupabase(getActiveSeasonKey()).then(function () {
        hydrateSilioModelImages();
        if (opsRootEl && opsRootEl.children.length > 0) renderAll();
      });
    },

    buildPackingPrintHtml: buildPackingPrintSheetHtml,
    syncModelFromSilio: syncModelFromSilio,
    syncFromSilioModels: syncFromSilioModels,
    onModelDone: onModelDone,
    onModelReopened: onModelReopened,
    switchTab: switchTab,
    // صور نواقص الموديلات (للبحث بالصورة من VISION SCAN)
    getShortageImages: function () {
      var out = [];
      ((getCurrentWs() || {}).shortageModels || []).forEach(function (m) {
        var imgs = (m && m.images) || {};
        Object.keys(imgs).forEach(function (slot) {
          var im = imgs[slot];
          if (im && im.url) out.push({ shortCode: m.shortCode, modelName: m.modelName || '', slot: slot, url: im.url });
        });
      });
      return out;
    },
    getState: function () { return STATE; }
  };

  global.SILIO_OPS = OPS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
