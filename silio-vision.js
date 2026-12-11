/* =====================================================================
   سيليو — نظام VISION SCAN المستقل (المرحلة الرابعة)
   • واجهة عربية RTL مستقلة بصريًا ووظيفيًا عن CUT SILIO.
   • الكاميرا (getUserMedia عند الطلب فقط) + رفع الصور (JPEG/PNG/WebP <= 5 MiB + Magic Bytes).
   • الربط الحصري بدالة vision-scan عبر جلسة Supabase (JWT) دون أي أسرار أو مفاتيح في المتصفح.
   • إدارة كاملة لدورة الحياة: إيقاف الكاميرا، AbortController، منع النتائج القديمة، انتهاء صلاحية الروابط الموقّعة.
   ===================================================================== */
(function () {
  'use strict';

  var MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB
  var MAX_MULTIPART_VARIANT_BUDGET = 1400 * 1024; // سقف محافظ للنسخ المحسّنة والمناطق المكبّرة المرفقة بجانب الأصل
  var SCAN_MAX_ATTEMPTS = 3; // المحاولة الأولى + محاولتا إعادة تلقائيتان
  var SCAN_RETRY_BACKOFF_MS = [750, 1600]; // انتظار متزايد بين المحاولات التلقائية
  var SCAN_ATTEMPT_TIMEOUT_MS = 34000; // مهلة انتظار كل محاولة قبل اعتبارها منتهية المهلة
  var SCAN_MAX_TOTAL_MS = 90000; // حد زمني إجمالي لجميع المحاولات التلقائية
  var SCAN_MIN_ATTEMPT_BUDGET_MS = 3500; // أقل وقت متبقٍ لبدء محاولة مجدية داخل السقف الكلي
  var SCAN_SERVER_MARGIN_MS = 1500; // هامش أمان بين مهلة المتصفح وميزانية الخادم
  var SCAN_SERVER_MAX_BUDGET_MS = 30000; // سقف ميزانية الخادم المتوافق مع Edge Function
  var FORCE_RETRY_LIMIT = 3;
  var FORCE_SYNC_STORAGE_PREFIX = 'silio_vision_force_sync_v1:';
  var ALLOWED_MIMES = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  var ALLOWED_EXTS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

  function makeScanUuid() {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch (_) {}
    return 'scan-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function isRetryableScanFailure(err) {
    if (!err || err.aborted) return false;
    if (err.retryable === false) return false;
    if (
      err.code === 'not_configured' ||
      err.code === 'invalid_response' ||
      err.code === 'gemini_not_configured' ||
      err.code === 'gemini_auth_error' ||
      err.code === 'gemini_bad_response' ||
      err.code === 'gemini_request_rejected' ||
      err.code === 'model_unavailable' ||
      err.code === 'unsupported_media_type' ||
      err.code === 'payload_too_large'
    ) {
      return false;
    }
    var st = Number(err.status || 0);
    if (st === 0 || err.code === 'network') return true;
    if (st === 408 || st === 429 || st === 500 || st === 502 || st === 504) return true;
    if (st === 503 && err.code !== 'gemini_not_configured') return true;
    return false;
  }

  function shortRetryCause(err) {
    if (!err) return 'عطل مؤقت';
    var st = Number(err.status || 0);
    if (st === 0 || err.code === 'network') return 'تعذّر الاتصال بالشبكة';
    if (st === 408 || st === 504 || err.code === 'gemini_timeout') return 'انتهت مهلة الاستجابة (' + (st || 504) + ')';
    if (st === 429 || err.code === 'gemini_rate_limited') return 'ازدحام الطلبات (429)';
    if (st === 500 || st === 502 || st === 503) return 'عطل مؤقت في الخادم (' + st + ')';
    return 'عطل مؤقت';
  }

  var FIELD_LABELS = {
    model_code: 'رقم الموديل',
    product_type: 'نوع الموديل',
    kind: 'التصنيف',
    fabric: 'الخامة',
    colors: 'الألوان',
    quantities: 'الكميات',
    season_hint: 'الموسم',
    readable: 'وضوح الصورة'
  };

  var ERROR_CODE_LABELS = {
    gemini_not_configured: 'محرك الذكاء الاصطناعي (Gemini) غير مفعّل بعد على الخادم',
    gemini_timeout: 'انتهت مهلة الاتصال بمحرك الفحص (Gemini)',
    gemini_rate_limited: 'تم تجاوز حد طلبات محرك الفحص مؤقتًا',
    gemini_auth_error: 'تعذّرت المصادقة مع محرك الفحص على الخادم',
    gemini_bad_response: 'تعذّرت قراءة استجابة محرك الفحص بصيغة صالحة',
    gemini_unavailable: 'خدمة Gemini غير متاحة مؤقتًا',
    payload_too_large: 'حجم الصورة يتجاوز الحد الأقصى (5 MiB)',
    unsupported_media_type: 'نوع الصورة غير مدعوم (JPEG/PNG/WebP فقط)',
    unauthorized: 'الجلسة غير صالحة أو منتهية',
    forbidden: 'غير مصرّح بتنفيذ هذه العملية'
  };

  var VISION_SVG =
    '<svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
      '<defs>' +
        '<linearGradient id="vsEmApp" x1="10" y1="10" x2="70" y2="70" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#34d399"/>' +
          '<stop offset="55%" stop-color="#10b981"/>' +
          '<stop offset="100%" stop-color="#06b6d4"/>' +
        '</linearGradient>' +
        '<linearGradient id="vsBeamApp" x1="16" y1="40" x2="64" y2="40" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#22d3ee" stop-opacity="0"/>' +
          '<stop offset="50%" stop-color="#5eead4" stop-opacity="1"/>' +
          '<stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/>' +
        '</linearGradient>' +
      '</defs>' +
      '<path d="M13 25V16C13 14.3 14.3 13 16 13H25" stroke="url(#vsEmApp)" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M55 13H64C65.7 13 67 14.3 67 16V25" stroke="url(#vsEmApp)" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M13 55V64C13 65.7 14.3 67 16 67H25" stroke="url(#vsEmApp)" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M55 67H64C65.7 67 67 65.7 67 64V55" stroke="url(#vsEmApp)" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="40" cy="40" r="21" stroke="#22d3ee" stroke-opacity="0.38" stroke-width="1.5" stroke-dasharray="5 3.5"/>' +
      '<circle cx="40" cy="40" r="16.5" fill="#06252c" fill-opacity="0.65" stroke="url(#vsEmApp)" stroke-opacity="0.55" stroke-width="1.2"/>' +
      '<path d="M33.5 28.5L26.5 32.5L29.5 38L32.5 36.2V51.5H47.5V36.2L50.5 38L53.5 32.5L46.5 28.5C45 31 42.8 32.2 40 32.2C37.2 32.2 35 31 33.5 28.5Z" fill="#10b981" fill-opacity="0.28" stroke="#a7f3d0" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<rect x="17" y="38.8" width="46" height="2.4" rx="1.2" fill="url(#vsBeamApp)"/>' +
      '<circle cx="40" cy="40" r="2.2" fill="#ecfeff"/>' +
    '</svg>';

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  function fmtBytes(n) {
    var b = Number(n) || 0;
    if (b >= 1024 * 1024) return (b / (1024 * 1024)).toFixed(2) + ' MiB';
    if (b >= 1024) return Math.round(b / 1024) + ' KiB';
    return b + ' B';
  }

  function seasonLabel(s) {
    if (s === 'summer') return 'الصيفي';
    if (s === 'winter') return 'الشتوي';
    return s ? String(s) : '—';
  }

  function kindLabel(k) {
    if (k === 'set') return 'طقم / ترنج';
    if (k === 'one') return 'قطعة واحدة';
    if (k === 'shirt') return 'تيشيرت / قطعة علوية';
    if (k === 'pants') return 'بنطلون / قطعة سفلية';
    if (k === 'other') return 'أخرى';
    return k ? String(k) : '—';
  }

  function modeLabel(m) {
    if (m === 'garment') return 'قطعة ملابس';
    if (m === 'permit') return 'إذن قص / تيكت';
    return m ? String(m) : '—';
  }

  function statusLabel(st) {
    if (st === 'matched') return { text: 'تم التطابق', cls: 'vs-pill--ok' };
    if (st === 'uncertain') return { text: 'غير مؤكد', cls: 'vs-pill--warn' };
    if (st === 'no_match') return { text: 'لا يوجد تطابق', cls: 'vs-pill--warn' };
    if (st === 'error') return { text: 'خطأ', cls: 'vs-pill--bad' };
    return { text: String(st || '—'), cls: 'vs-pill--info' };
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      return d.toLocaleString('ar-EG', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (_) {
      return String(iso);
    }
  }

  function detectMagicBytes(u8) {
    if (!u8 || u8.length < 4) return null;
    if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) {
      return { mime: 'image/jpeg', ext: 'jpg', label: 'JPEG' };
    }
    if (
      u8.length >= 8 &&
      u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47 &&
      u8[4] === 0x0d && u8[5] === 0x0a && u8[6] === 0x1a && u8[7] === 0x0a
    ) {
      return { mime: 'image/png', ext: 'png', label: 'PNG' };
    }
    if (
      u8.length >= 12 &&
      u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 &&
      u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50
    ) {
      return { mime: 'image/webp', ext: 'webp', label: 'WebP' };
    }
    return null;
  }

  function tokenRole(k) {
    try {
      var p = String(k || '').split('.')[1];
      if (!p) return null;
      return JSON.parse(atob(p.replace(/-/g, '+').replace(/_/g, '/'))).role || null;
    } catch (_) {
      return null;
    }
  }

  // ---------------- الحالة الداخلية المعزولة ----------------
  var S_VIS = {
    mounted: false,
    rootEl: null,
    ctx: null,
    mountEpoch: 0,
    mode: 'garment', // 'garment' | 'permit'

    // الكاميرا
    cameraSupported: false,
    cameraActive: false,
    cameraBusy: false,
    facingMode: 'environment', // 'environment' | 'user'
    stream: null,
    camReqToken: 0,
    cameraError: '',

    // الصورة المحددة والمعاينة (في الذاكرة فقط — لا تُرفع تلقائيًا)
    selectedFile: null,
    selectedMeta: null, // { name, size, mime, label, source: 'upload'|'camera' }
    previewUrl: null,
    preprocessedCache: null, // { fileRef, mode, bundle }
    preprocessSummary: null,
    captureError: '',
    pickSeq: 0,

    // الفحص وإعادة المحاولة التلقائية
    scanning: false,
    scanStepText: '',
    scanPhase: '', // 'preprocessing' | 'analyzing' | 'retrying_wait' | 'retrying' | 'failed'
    scanAttempt: 0,
    scanMaxAttempts: SCAN_MAX_ATTEMPTS,
    scanRetryNote: '',
    scanRetryableFailure: false,
    scanRetryTimer: null,
    scanSeq: 0,
    scanAbort: null,
    scanError: '',
    scanErrorStatus: 0,
    scanResult: null, // استجابة الخادم المتحقَّق من بنيتها

    // الروابط الموقّعة القصيرة الأجل (في الذاكرة فقط، لا تُخزَّن أبدًا بشكل دائم)
    signedUrls: {}, // path -> { signedUrl, expiresIn, expiresAt }
    signedTimer: null,
    signedExpiredNotice: false,
    refreshingUrls: false,
    urlAbort: null,
    urlSeq: 0,
    lightboxPath: null,
    lightboxLabel: '',

    // حالة الخادم والكتالوج
    statusLoading: false,
    statusSeq: 0,
    statusAbort: null,
    statusData: null,
    statusError: '',

    // سجل الفحوصات
    historyLoading: false,
    historySeq: 0,
    historyAbort: null,
    historyLogs: [],
    historyError: '',
    historyDeletingId: '',
    historyDeleteAbort: null,
    historyConfirm: null,
    historyScope: 'mine',

    // الفهرسة (للمدير فقط — لا تعمل تلقائيًا)
    indexing: false,
    indexSeq: 0,
    indexAbort: null,
    indexResult: null,
    indexError: '',
    forceCursor: null,
    lastForceStorageKey: '',
    syncSession: null
  };

  function emptyForceSession() {
    return {
      active: false,
      cursor: null,
      catalogDone: false,
      totalSlots: 0,
      retryLimit: FORCE_RETRY_LIMIT,
      succeededKeys: [],
      fallbackSucceededTotal: 0,
      retryQueue: [],
      permanentFailed: [],
      unprocessedRemaining: 0,
      lastBatchResult: null,
      updatedAt: 0
    };
  }
  S_VIS.syncSession = emptyForceSession();

  function forceSlotKey(it) {
    if (!it || !it.season || !it.model_id || !it.image_slot) return '';
    return String(it.season) + ':' + String(it.model_id) + ':' + String(it.image_slot);
  }

  function sanitizeSyncCursor(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var s = raw.afterSeason === 'summer' || raw.afterSeason === 'winter' ? raw.afterSeason : '';
    var m = typeof raw.afterModelId === 'string' ? raw.afterModelId.trim() : '';
    var sl = raw.afterSlot === 'main' || raw.afterSlot === 'top' || raw.afterSlot === 'bottom' || raw.afterSlot === 'permit' ? raw.afterSlot : '';
    if (!s || !m || !sl) return null;
    return { afterSeason: s, afterModelId: m, afterSlot: sl };
  }

  function sanitizeRetryItemList(arr, includeMax) {
    if (!Array.isArray(arr)) return [];
    var out = [];
    var seen = {};
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it || typeof it !== 'object') continue;
      var s = it.season === 'summer' || it.season === 'winter' ? it.season : '';
      var m = typeof it.model_id === 'string' ? it.model_id.trim() : '';
      var sl = it.image_slot === 'main' || it.image_slot === 'top' || it.image_slot === 'bottom' || it.image_slot === 'permit' ? it.image_slot : '';
      if (!s || !m || !sl) continue;
      var k = s + ':' + m + ':' + sl;
      if (seen[k]) continue;
      seen[k] = true;
      var att = Number.isFinite(Number(it.attempts)) ? Math.max(0, Math.floor(Number(it.attempts))) : 1;
      var row = {
        season: s,
        model_id: m,
        image_slot: sl,
        attempts: att,
        error: typeof it.error === 'string' ? it.error : 'index_item_failed'
      };
      if (includeMax) {
        row.maxAttempts = Number.isFinite(Number(it.maxAttempts)) ? Math.max(1, Math.floor(Number(it.maxAttempts))) : FORCE_RETRY_LIMIT;
      }
      out.push(row);
    }
    return out;
  }

  function currentForceStorageKey() {
    if (!isAdminNow()) return '';
    var c = S_VIS.ctx;
    var uid = c && c.S && c.S.uid ? String(c.S.uid).trim() : '';
    if (!uid) return '';
    return FORCE_SYNC_STORAGE_PREFIX + uid;
  }

  function saveForceSyncSession() {
    var key = currentForceStorageKey();
    if (!key) return;
    S_VIS.lastForceStorageKey = key;
    try {
      if (typeof localStorage === 'undefined') return;
      var sess = S_VIS.syncSession;
      if (!sess || (!sess.active && (!sess.permanentFailed || !sess.permanentFailed.length) && !sess.lastBatchResult)) {
        localStorage.removeItem(key);
        return;
      }
      localStorage.setItem(key, JSON.stringify({
        active: Boolean(sess.active),
        cursor: sanitizeSyncCursor(sess.cursor),
        catalogDone: Boolean(sess.catalogDone),
        totalSlots: Number(sess.totalSlots || 0),
        retryLimit: Number(sess.retryLimit || FORCE_RETRY_LIMIT),
        succeededKeys: Array.isArray(sess.succeededKeys) ? sess.succeededKeys.slice(0, 5000) : [],
        fallbackSucceededTotal: Number(sess.fallbackSucceededTotal || 0),
        retryQueue: sanitizeRetryItemList(sess.retryQueue, false),
        permanentFailed: sanitizeRetryItemList(sess.permanentFailed, true),
        unprocessedRemaining: Number(sess.unprocessedRemaining || 0),
        lastBatchResult: sess.lastBatchResult || null,
        updatedAt: Date.now()
      }));
    } catch (_) {
      // تجاهل أخطاء الحصة أو التخزين المقيد بصمت
    }
  }

  function restoreForceSyncSession() {
    var key = currentForceStorageKey();
    S_VIS.syncSession = emptyForceSession();
    S_VIS.forceCursor = null;
    if (!key) return;
    S_VIS.lastForceStorageKey = key;
    try {
      if (typeof localStorage === 'undefined') return;
      var raw = localStorage.getItem(key);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      var sess = emptyForceSession();
      sess.cursor = sanitizeSyncCursor(parsed.cursor);
      sess.catalogDone = Boolean(parsed.catalogDone);
      sess.totalSlots = Math.max(0, Math.floor(Number(parsed.totalSlots) || 0));
      sess.retryLimit = Math.max(1, Math.min(10, Math.floor(Number(parsed.retryLimit) || FORCE_RETRY_LIMIT)));
      sess.succeededKeys = Array.isArray(parsed.succeededKeys)
        ? parsed.succeededKeys.filter(function (x) { return typeof x === 'string' && x.length > 0; }).slice(0, 5000)
        : [];
      sess.fallbackSucceededTotal = Math.max(0, Math.floor(Number(parsed.fallbackSucceededTotal) || 0));
      sess.retryQueue = sanitizeRetryItemList(parsed.retryQueue, false);
      sess.permanentFailed = sanitizeRetryItemList(parsed.permanentFailed, true);
      sess.unprocessedRemaining = Math.max(0, Math.floor(Number(parsed.unprocessedRemaining) || 0));
      sess.active = Boolean(parsed.active) && (sess.unprocessedRemaining > 0 || sess.retryQueue.length > 0 || Boolean(sess.cursor));
      sess.lastBatchResult = parsed.lastBatchResult && typeof parsed.lastBatchResult === 'object' ? parsed.lastBatchResult : null;
      sess.updatedAt = Number(parsed.updatedAt || 0);
      S_VIS.syncSession = sess;
      S_VIS.forceCursor = sess.cursor;
      if (sess.lastBatchResult) {
        S_VIS.indexResult = sess.lastBatchResult;
      }
    } catch (_) {
      S_VIS.syncSession = emptyForceSession();
      S_VIS.forceCursor = null;
    }
  }

  function clearStoredForceSyncSession() {
    try {
      if (typeof localStorage === 'undefined') return;
      if (S_VIS.lastForceStorageKey) {
        localStorage.removeItem(S_VIS.lastForceStorageKey);
      }
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && k.indexOf(FORCE_SYNC_STORAGE_PREFIX) === 0) {
          localStorage.removeItem(k);
        }
      }
    } catch (_) {}
    S_VIS.lastForceStorageKey = '';
  }

  function isAllowedNow() {
    var c = S_VIS.ctx;
    if (!c || !c.S || !c.S.uid) return false;
    if (c.S.tplWait && !(c.isAdmin && c.isAdmin())) return false;
    return Boolean(c.canVision && c.canVision());
  }

  function isAdminNow() {
    var c = S_VIS.ctx;
    if (!c || !c.isAdmin || !c.isAdmin()) return false;
    if (S_VIS.statusData && S_VIS.statusData.isAdmin === false) return false;
    return true;
  }

  function hasCameraApi() {
    return Boolean(
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    );
  }

  function edgeConfig() {
    var cfg = window.SILIO_CONFIG || {};
    var url = String(cfg.SUPABASE_URL || '').trim().replace(/\/$/, '');
    var anon = String(cfg.SUPABASE_ANON_KEY || '').trim();
    if (!url || !anon) {
      return { ok: false, message: 'إعدادات الاتصال بـ Supabase غير مكتملة.' };
    }
    if (/service_role|^sb_secret_/i.test(anon) || tokenRole(anon) === 'service_role') {
      return { ok: false, message: 'مفتاح الإعدادات غير آمن — يجب استخدام المفتاح العام (anon/publishable) فقط.' };
    }
    return {
      ok: true,
      endpoint: url + '/functions/v1/vision-scan',
      anonKey: anon
    };
  }

  async function getLiveJwt() {
    try {
      var sb = window.sb;
      if (sb && sb.auth && typeof sb.auth.getSession === 'function') {
        var r = await sb.auth.getSession();
        var tok = r && r.data && r.data.session && r.data.session.access_token;
        if (tok && typeof tok === 'string') return tok;
      }
    } catch (_) {
      // سيعالج كغياب جلسة أدناه
    }
    return null;
  }

  function mapHttpError(status, payload) {
    var serverCode = String((payload && payload.error) || '').trim();
    var serverMsg = String((payload && payload.message) || '').trim();

    if (status === 401) {
      return 'انتهت صلاحية جلسة الدخول (401) — يرجى تسجيل الدخول مرة أخرى.';
    }
    if (status === 403) {
      return serverMsg || 'غير مصرّح لك بتنفيذ هذه العملية في نظام VISION SCAN (403). تواصل مع مدير النظام.';
    }
    if (status === 413) {
      return 'حجم الصورة يتجاوز الحد الأقصى المسموح على الخادم وهو 5 MiB (413).';
    }
    if (status === 415) {
      return 'صيغة الصورة غير مدعومة أو غير صالحة — يُسمح فقط بصور JPEG وPNG وWebP (415).';
    }
    if (status === 429) {
      return serverMsg || 'تم تجاوز حد طلبات محرك الفحص مؤقتًا (429) — انتظر لحظات ثم أعد المحاولة.';
    }
    if (status === 502) {
      if (serverCode === 'gemini_auth_error') {
        return serverMsg || 'تعذّرت المصادقة مع خدمة Gemini — مفتاح الخادم غير صالح أو مرفوض (502).';
      }
      if (serverCode === 'model_unavailable') {
        return serverMsg || 'نموذج Gemini المحدد غير متاح على الخادم لهذا المفتاح (502).';
      }
      if (serverCode === 'gemini_request_rejected') {
        return serverMsg || 'رفض محرك Gemini الطلب — تحقق من صيغة الصورة ثم أعد المحاولة (502).';
      }
      if (serverCode === 'gemini_network_error') {
        return serverMsg || 'تعذّر الاتصال بخدمة Gemini من الخادم (502) — أعد المحاولة بعد قليل.';
      }
      return serverMsg || 'تعذّرت قراءة استجابة محرك الفحص (Gemini) مؤقتًا (502) — أعد المحاولة بعد قليل.';
    }
    if (status === 408) {
      return 'انتهت مهلة انتظار الاستجابة من الخادم (408) — يرجى إعادة المحاولة.';
    }
    if (status === 503) {
      if (serverCode === 'gemini_not_configured' && serverMsg) return serverMsg + ' (503)';
      if (serverCode === 'gemini_not_configured') {
        return 'خدمة الفحص غير متاحة حاليًا أو محرك Gemini غير مفعّل بعد على الخادم (503).';
      }
      return serverMsg || 'خدمة الفحص مشغولة أو غير متاحة مؤقتًا (503) — يمكن إعادة المحاولة بعد لحظات.';
    }
    if (status === 504) {
      return serverMsg || 'انتهت مهلة الاتصال بمحرك الفحص (504) — حاول مرة أخرى بعد قليل.';
    }
    if (status === 400) {
      return serverMsg || 'بيانات الطلب غير صالحة (400).';
    }
    if (status >= 500) {
      return serverMsg || ('حدث خطأ غير متوقع في خادم الفحص (' + status + ') — حاول مرة أخرى.');
    }
    return serverMsg || ('فشل الطلب برمز حالة (' + status + ').');
  }

  async function callVisionEdge(opts) {
    var cfg = edgeConfig();
    if (!cfg.ok) {
      var cfgErr = new Error(cfg.message);
      cfgErr.status = 0;
      cfgErr.code = 'not_configured';
      throw cfgErr;
    }

    var jwt = await getLiveJwt();
    if (!jwt) {
      var authErr = new Error(mapHttpError(401, null));
      authErr.status = 401;
      authErr.code = 'unauthorized';
      throw authErr;
    }

    var headers = {
      Authorization: 'Bearer ' + jwt,
      apikey: cfg.anonKey
    };
    var body;
    if (opts.formData) {
      body = opts.formData;
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.json || {});
    }

    var reqCtrl = new AbortController();
    var timedOut = false;
    var timeoutTimer = null;
    var onExtAbort = function () {
      try { reqCtrl.abort(); } catch (_) {}
    };
    if (opts.signal) {
      if (opts.signal.aborted) reqCtrl.abort();
      else opts.signal.addEventListener('abort', onExtAbort, { once: true });
    }
    if (opts.timeoutMs && opts.timeoutMs > 0) {
      timeoutTimer = setTimeout(function () {
        timedOut = true;
        try { reqCtrl.abort(); } catch (_) {}
      }, opts.timeoutMs);
    }

    var res;
    try {
      res = await fetch(cfg.endpoint, {
        method: 'POST',
        headers: headers,
        body: body,
        signal: reqCtrl.signal
      });
    } catch (e) {
      if (opts.signal && opts.signal.aborted) {
        var ab = new Error('aborted');
        ab.aborted = true;
        throw ab;
      }
      if (timedOut || (e && e.name === 'TimeoutError')) {
        var tmErr = new Error('انتهت مهلة الاتصال بمحرك الفحص (408) — يرجى إعادة المحاولة.');
        tmErr.status = 408;
        tmErr.code = 'gemini_timeout';
        throw tmErr;
      }
      if (e && e.name === 'AbortError') {
        var ab2 = new Error('aborted');
        ab2.aborted = true;
        throw ab2;
      }
      var netErr = new Error('تعذّر الاتصال بخادم VISION SCAN — تحقق من الاتصال بالإنترنت أو من تفعيل الدالة.');
      netErr.status = 0;
      netErr.code = 'network';
      throw netErr;
    } finally {
      if (timeoutTimer) {
        try { clearTimeout(timeoutTimer); } catch (_) {}
      }
      if (opts.signal) {
        try { opts.signal.removeEventListener('abort', onExtAbort); } catch (_) {}
      }
    }

    var payload = null;
    try {
      payload = await res.json();
    } catch (_) {
      payload = null;
    }

    if (!res.ok) {
      var httpErr = new Error(mapHttpError(res.status, payload));
      httpErr.status = res.status;
      httpErr.code = (payload && payload.error) || ('http_' + res.status);
      httpErr.retryable = payload && typeof payload.retryable === 'boolean' ? payload.retryable : null;
      throw httpErr;
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || payload.ok !== true) {
      var badErr = new Error('استجابة غير صالحة من خادم VISION SCAN — لم يتم تأكيد العملية.');
      badErr.status = 502;
      badErr.code = 'invalid_response';
      throw badErr;
    }
    return payload;
  }

  function validateScanPayload(mode, data) {
    if (!data || data.ok !== true) return false;
    if (data.mode !== mode) return false;
    if (typeof data.confident !== 'boolean') return false;
    if (typeof data.status !== 'string') return false;
    if (!Array.isArray(data.matches)) return false;
    if (mode === 'permit' && (!data.extracted || typeof data.extracted !== 'object')) return false;
    return true;
  }

  // ---------------- إدارة الروابط الموقّعة القصيرة الأجل ----------------
  function clearSignedUrls() {
    if (S_VIS.signedTimer) {
      clearTimeout(S_VIS.signedTimer);
      S_VIS.signedTimer = null;
    }
    S_VIS.signedUrls = {};
    S_VIS.signedExpiredNotice = false;
    S_VIS.lightboxPath = null;
    S_VIS.lightboxLabel = '';
  }

  function scheduleSignedExpirySweep() {
    if (S_VIS.signedTimer) {
      clearTimeout(S_VIS.signedTimer);
      S_VIS.signedTimer = null;
    }
    var now = Date.now();
    var soonest = Infinity;
    var keys = Object.keys(S_VIS.signedUrls);
    for (var i = 0; i < keys.length; i++) {
      var rec = S_VIS.signedUrls[keys[i]];
      if (rec && rec.expiresAt && rec.expiresAt < soonest) soonest = rec.expiresAt;
    }
    if (!isFinite(soonest)) return;
    var delay = Math.max(50, soonest - now + 20);
    S_VIS.signedTimer = setTimeout(function () {
      purgeExpiredSignedUrls();
    }, delay);
  }

  function storeSignedUrls(rawMap) {
    clearSignedUrls();
    if (!rawMap || typeof rawMap !== 'object') return;
    var now = Date.now();
    Object.keys(rawMap).forEach(function (path) {
      var entry = rawMap[path];
      if (!entry || typeof entry.signedUrl !== 'string' || !entry.signedUrl.trim()) return;
      var ttlSec = Number(entry.expiresIn);
      if (!isFinite(ttlSec) || ttlSec <= 0) ttlSec = 300;
      var safetyMs = ttlSec <= 10 ? 0 : 2000;
      S_VIS.signedUrls[path] = {
        signedUrl: entry.signedUrl,
        expiresIn: ttlSec,
        expiresAt: now + Math.max(250, ttlSec * 1000 - safetyMs)
      };
    });
    scheduleSignedExpirySweep();
  }

  function getFreshSignedUrl(logicalPath) {
    if (!logicalPath) return null;
    var rec = S_VIS.signedUrls[logicalPath];
    if (!rec || !rec.signedUrl) return null;
    if (Date.now() >= rec.expiresAt) {
      delete S_VIS.signedUrls[logicalPath];
      return null;
    }
    return rec.signedUrl;
  }

  function purgeExpiredSignedUrls() {
    var now = Date.now();
    var expiredAny = false;
    Object.keys(S_VIS.signedUrls).forEach(function (p) {
      if (!S_VIS.signedUrls[p] || now >= S_VIS.signedUrls[p].expiresAt) {
        delete S_VIS.signedUrls[p];
        expiredAny = true;
      }
    });
    if (expiredAny) {
      S_VIS.signedExpiredNotice = true;
      if (S_VIS.lightboxPath && !getFreshSignedUrl(S_VIS.lightboxPath)) {
        S_VIS.lightboxPath = null;
        S_VIS.lightboxLabel = '';
      }
      if (S_VIS.mounted) {
        renderResultPanel();
        renderLightbox();
      }
    }
    scheduleSignedExpirySweep();
  }

  function collectResultImagePaths(res) {
    if (!res || !Array.isArray(res.matches)) return [];
    var paths = [], seen = {};
    res.matches.forEach(function (m) {
      var im = (m && m.images) || {};
      ['main', 'top', 'bottom', 'permit'].forEach(function (k) {
        var p = im[k];
        if (typeof p === 'string' && p.trim() && !seen[p]) {
          seen[p] = 1;
          paths.push(p);
        }
      });
    });
    return paths;
  }

  async function refreshExpiredSignedUrls() {
    if (!S_VIS.mounted || !S_VIS.scanResult || S_VIS.refreshingUrls) return;
    var paths = collectResultImagePaths(S_VIS.scanResult);
    if (!paths.length) return;

    abortChannel('urlAbort');
    var ctrl = new AbortController();
    S_VIS.urlAbort = ctrl;
    var seq = ++S_VIS.urlSeq;
    var epoch = S_VIS.mountEpoch;
    S_VIS.refreshingUrls = true;
    renderResultPanel();

    try {
      var data = await callVisionEdge({
        json: { action: 'resolve-image-urls', paths: paths },
        signal: ctrl.signal
      });
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.urlSeq) return;
      if (data.urls && typeof data.urls === 'object') {
        storeSignedUrls(data.urls);
      }
    } catch (e) {
      if (e && e.aborted) return;
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.urlSeq) return;
      if (S_VIS.ctx && S_VIS.ctx.toast) S_VIS.ctx.toast(e.message || 'تعذّر تحديث روابط الصور');
    } finally {
      if (S_VIS.urlAbort === ctrl) S_VIS.urlAbort = null;
      if (S_VIS.mounted && epoch === S_VIS.mountEpoch && seq === S_VIS.urlSeq) {
        S_VIS.refreshingUrls = false;
        renderResultPanel();
      }
    }
  }

  // ---------------- إدارة AbortController والموارد ----------------
  function clearRetryTimer() {
    if (S_VIS.scanRetryTimer) {
      try { clearTimeout(S_VIS.scanRetryTimer); } catch (_) {}
      S_VIS.scanRetryTimer = null;
    }
  }

  function abortChannel(key) {
    if (S_VIS[key]) {
      try { S_VIS[key].abort(); } catch (_) {}
      S_VIS[key] = null;
    }
  }

  function abortAllRequests() {
    clearRetryTimer();
    abortChannel('scanAbort');
    abortChannel('statusAbort');
    abortChannel('historyAbort');
    abortChannel('historyDeleteAbort');
    abortChannel('indexAbort');
    abortChannel('urlAbort');
  }

  function clearStagedImage(keepError) {
    S_VIS.pickSeq++;
    if (S_VIS.previewUrl) {
      try { URL.revokeObjectURL(S_VIS.previewUrl); } catch (_) {}
      S_VIS.previewUrl = null;
    }
    S_VIS.selectedFile = null;
    S_VIS.selectedMeta = null;
    S_VIS.preprocessedCache = null;
    S_VIS.preprocessSummary = null;
    if (!keepError) S_VIS.captureError = '';
  }

  // ---------------- إدارة الكاميرا (عند الطلب فقط + إيقاف فوري) ----------------
  function stopCamera(silent) {
    S_VIS.camReqToken++;
    S_VIS.cameraBusy = false;
    var st = S_VIS.stream;
    S_VIS.stream = null;
    S_VIS.cameraActive = false;

    if (st && typeof st.getTracks === 'function') {
      st.getTracks().forEach(function (track) {
        try { track.stop(); } catch (_) {}
      });
    }
    if (S_VIS.rootEl) {
      var vid = S_VIS.rootEl.querySelector('#vs-video');
      if (vid) {
        try { vid.pause(); } catch (_) {}
        try { vid.srcObject = null; } catch (_) {}
      }
    }
    if (!silent && S_VIS.mounted) {
      renderCapturePanel();
    }
  }

  function mapCameraError(e) {
    var name = String((e && e.name) || '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return 'تم رفض إذن الكاميرا — يمكنك السماح بالكاميرا من إعدادات المتصفح أو رفع صورة من الجهاز.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'لم يتم العثور على كاميرا متصلة بهذا الجهاز — يمكنك رفع صورة من الجهاز.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'الكاميرا مستخدمة حاليًا بواسطة تطبيق آخر — أغلق التطبيق الآخر ثم أعد المحاولة.';
    }
    if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
      return 'تعذّر فتح الكاميرا المطلوبة على هذا الجهاز — جرّب تبديل الكاميرا أو رفع صورة.';
    }
    return 'تعذّر تشغيل الكاميرا — يمكنك استخدام خيار رفع صورة من الجهاز.';
  }

  async function startCamera() {
    if (!S_VIS.mounted || !isAllowedNow()) return;
    S_VIS.cameraError = '';
    S_VIS.captureError = '';

    if (!hasCameraApi()) {
      S_VIS.cameraSupported = false;
      S_VIS.cameraError = 'الكاميرا غير متوفرة في هذا المتصفح أو الجهاز — يمكنك رفع صورة من الجهاز.';
      renderCapturePanel();
      return;
    }

    stopCamera(true);
    var myToken = ++S_VIS.camReqToken;
    var myEpoch = S_VIS.mountEpoch;
    S_VIS.cameraBusy = true;
    renderCapturePanel();

    var stream = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: S_VIS.facingMode } },
          audio: false
        });
      } catch (err1) {
        if (err1 && (err1.name === 'OverconstrainedError' || err1.name === 'ConstraintNotSatisfiedError')) {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw err1;
        }
      }

      // إذا غادر المستخدم أو أوقف الكاميرا أثناء انتظار الإذن: نوقف المسارات فورًا
      if (!S_VIS.mounted || myEpoch !== S_VIS.mountEpoch || myToken !== S_VIS.camReqToken) {
        if (stream && typeof stream.getTracks === 'function') {
          stream.getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} });
        }
        return;
      }

      S_VIS.stream = stream;
      S_VIS.cameraActive = true;
      S_VIS.cameraBusy = false;
      renderCapturePanel();

      var vid = S_VIS.rootEl && S_VIS.rootEl.querySelector('#vs-video');
      if (vid) {
        vid.srcObject = stream;
        if (typeof vid.play === 'function') {
          try { await vid.play(); } catch (_) {}
        }
      }
    } catch (e) {
      if (!S_VIS.mounted || myEpoch !== S_VIS.mountEpoch || myToken !== S_VIS.camReqToken) return;
      S_VIS.cameraBusy = false;
      S_VIS.cameraActive = false;
      S_VIS.stream = null;
      S_VIS.cameraError = mapCameraError(e);
      renderCapturePanel();
    }
  }

  async function toggleCameraFacing() {
    S_VIS.facingMode = S_VIS.facingMode === 'environment' ? 'user' : 'environment';
    if (S_VIS.cameraActive) {
      await startCamera();
    } else if (S_VIS.mounted) {
      renderCapturePanel();
    }
  }

  async function captureCameraPhoto() {
    if (!S_VIS.mounted || !S_VIS.cameraActive || !S_VIS.rootEl) return;
    var vid = S_VIS.rootEl.querySelector('#vs-video');
    if (!vid) return;

    var w = Number(vid.videoWidth) || 640;
    var h = Number(vid.videoHeight) || 480;
    var maxSide = 1800;
    var scale = Math.min(1, maxSide / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * scale));
    var ch = Math.max(1, Math.round(h * scale));

    var canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    var g = canvas.getContext('2d');
    if (!g) {
      S_VIS.cameraError = 'تعذّر التقاط الصورة من الكاميرا في هذا المتصفح.';
      renderCapturePanel();
      return;
    }
    try {
      g.drawImage(vid, 0, 0, cw, ch);
    } catch (_) {
      S_VIS.cameraError = 'الكاميرا لم تجهز إطار الصورة بعد — انتظر لحظة ثم أعد الالتقاط.';
      renderCapturePanel();
      return;
    }

    var ep = S_VIS.mountEpoch;
    var ct = S_VIS.camReqToken;
    var staleCapture = function () {
      return !S_VIS.mounted || ep !== S_VIS.mountEpoch || ct !== S_VIS.camReqToken || !isAllowedNow();
    };

    var toBlob = function (q) {
      return new Promise(function (resolve) {
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob(function (b) { resolve(b); }, 'image/jpeg', q);
        } else {
          resolve(null);
        }
      });
    };

    var blob = await toBlob(0.9);
    if (staleCapture()) return;
    if (blob && blob.size > MAX_IMAGE_BYTES) {
      blob = await toBlob(0.76);
      if (staleCapture()) return;
    }
    if (!blob || blob.size <= 0) {
      S_VIS.cameraError = 'تعذّر إنشاء صورة صالحة من الكاميرا.';
      renderCapturePanel();
      return;
    }
    if (blob.size > MAX_IMAGE_BYTES) {
      S_VIS.captureError = 'حجم الصورة الملتقطة تجاوز 5 MiB — حاول مجددًا.';
      renderCapturePanel();
      return;
    }

    var fileName = 'vision-capture-' + Date.now() + '.jpg';
    var file = typeof File !== 'undefined'
      ? new File([blob], fileName, { type: 'image/jpeg' })
      : blob;

    // إيقاف مسارات الكاميرا بعد الالتقاط، وعرض المعاينة دون بدء الفحص تلقائيًا
    stopCamera(true);
    stageValidFile(file, {
      name: fileName,
      size: blob.size,
      mime: 'image/jpeg',
      label: 'JPEG',
      source: 'camera'
    });
  }

  // ---------------- التحقق الصارم من الملفات المرفوعة ----------------
  function stageValidFile(file, meta) {
    // إلغاء أي فحص جارٍ ومسح نتائج الصورة السابقة لمنع عرض نتائج قديمة بجانب صورة جديدة
    if (S_VIS.scanning || S_VIS.scanResult || S_VIS.scanError) {
      S_VIS.scanSeq++;
      clearRetryTimer();
      abortChannel('scanAbort');
      S_VIS.scanning = false;
      S_VIS.scanStepText = '';
      S_VIS.scanPhase = '';
      S_VIS.scanAttempt = 0;
      S_VIS.scanRetryNote = '';
      S_VIS.scanRetryableFailure = false;
      S_VIS.scanResult = null;
      clearSignedUrls();
    }
    clearStagedImage(false);
    S_VIS.selectedFile = file;
    S_VIS.selectedMeta = meta;
    S_VIS.previewUrl = URL.createObjectURL(file);
    S_VIS.captureError = '';
    S_VIS.cameraError = '';
    S_VIS.scanError = '';
    S_VIS.scanErrorStatus = 0;
    S_VIS.scanPhase = '';
    S_VIS.scanAttempt = 0;
    S_VIS.scanRetryNote = '';
    S_VIS.scanRetryableFailure = false;
    renderCapturePanel();
    renderScanControls();
    renderResultPanel();
  }

  async function handleFilePicked(file) {
    if (!file || !S_VIS.mounted) return;
    S_VIS.captureError = '';
    S_VIS.cameraError = '';

    if (file.size <= 0) {
      S_VIS.captureError = 'الملف المختار فارغ — يرجى اختيار صورة صالحة.';
      renderCapturePanel();
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      S_VIS.captureError = 'حجم الصورة يتجاوز الحد الأقصى المسموح (5 MiB). الحجم الحالي: ' + fmtBytes(file.size) + '.';
      renderCapturePanel();
      return;
    }

    var rawMime = String(file.type || '').trim().toLowerCase().split(';')[0];
    var rawName = String(file.name || '').trim();
    var extMatch = rawName.toLowerCase().match(/\.([a-z0-9]{1,8})$/);
    var ext = extMatch ? extMatch[1] : '';

    if (rawMime && rawMime !== 'application/octet-stream' && !ALLOWED_MIMES[rawMime]) {
      S_VIS.captureError = 'صيغة الملف غير مدعومة — يُسمح فقط بصور JPEG وPNG وWebP.';
      renderCapturePanel();
      return;
    }
    if (ext && !ALLOWED_EXTS[ext]) {
      S_VIS.captureError = 'امتداد الملف غير مدعوم — يُسمح فقط بصور JPEG وPNG وWebP.';
      renderCapturePanel();
      return;
    }

    var ep = S_VIS.mountEpoch;
    var pSeq = ++S_VIS.pickSeq;
    var headerBytes = null;
    try {
      var headBuf = await file.slice(0, 12).arrayBuffer();
      headerBytes = new Uint8Array(headBuf);
    } catch (_) {
      headerBytes = null;
    }
    if (!S_VIS.mounted || ep !== S_VIS.mountEpoch || pSeq !== S_VIS.pickSeq || !isAllowedNow()) return;

    var detected = detectMagicBytes(headerBytes);
    if (!detected) {
      S_VIS.captureError = 'محتوى الملف ليس صورة صالحة — يُسمح فقط بصور JPEG وPNG وWebP.';
      renderCapturePanel();
      return;
    }
    if (rawMime && rawMime !== 'application/octet-stream') {
      var normMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      if (normMime !== detected.mime) {
        S_VIS.captureError = 'نوع الملف المعلن لا يطابق محتوى الصورة الفعلي — اختر صورة JPEG أو PNG أو WebP صالحة.';
        renderCapturePanel();
        return;
      }
    }
    if (ext) {
      var normExt = ext === 'jpeg' ? 'jpg' : ext;
      if (normExt !== detected.ext) {
        S_VIS.captureError = 'امتداد الملف لا يطابق نوع الصورة الفعلي — اختر صورة صالحة.';
        renderCapturePanel();
        return;
      }
    }

    stopCamera(true);
    // حفظ الصورة للمعاينة فقط — لا يتم إرسال أي طلب تلقائيًا عند الاختيار
    stageValidFile(file, {
      name: rawName || ('image.' + detected.ext),
      size: file.size,
      mime: detected.mime,
      label: detected.label,
      source: 'upload'
    });
  }

  // ---------------- عمليات الخادم (status / history / scan / sync-index) ----------------
  async function loadStatus() {
    if (!S_VIS.mounted || !isAllowedNow()) return;
    abortChannel('statusAbort');
    var ctrl = new AbortController();
    S_VIS.statusAbort = ctrl;
    var seq = ++S_VIS.statusSeq;
    var epoch = S_VIS.mountEpoch;
    S_VIS.statusLoading = true;
    S_VIS.statusError = '';
    renderStatusStrip();
    renderAdminPanel(true);

    try {
      var data = await callVisionEdge({
        json: { action: 'status' },
        signal: ctrl.signal
      });
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.statusSeq) return;
      if (typeof data.ready !== 'boolean' || !data.catalog || typeof data.catalog !== 'object') {
        throw new Error('استجابة حالة الخدمة غير مكتملة.');
      }
      S_VIS.statusData = data;
      S_VIS.statusError = '';
    } catch (e) {
      if (e && e.aborted) return;
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.statusSeq) return;
      S_VIS.statusError = e.message || 'تعذّر قراءة حالة محرك الفحص.';
    } finally {
      if (S_VIS.statusAbort === ctrl) S_VIS.statusAbort = null;
      if (S_VIS.mounted && epoch === S_VIS.mountEpoch && seq === S_VIS.statusSeq) {
        S_VIS.statusLoading = false;
        renderStatusStrip();
        renderAdminPanel(true);
      }
    }
  }

  async function loadHistory() {
    if (!S_VIS.mounted || !isAllowedNow()) return;
    abortChannel('historyAbort');
    var ctrl = new AbortController();
    S_VIS.historyAbort = ctrl;
    var seq = ++S_VIS.historySeq;
    var epoch = S_VIS.mountEpoch;
    var showAll = S_VIS.historyScope === 'all' && isAdminNow();
    S_VIS.historyLoading = true;
    S_VIS.historyError = '';
    renderHistoryPanel();

    try {
      var data = await callVisionEdge({
        json: { action: 'history', limit: 25, mineOnly: !showAll },
        signal: ctrl.signal
      });
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.historySeq) return;
      if (!Array.isArray(data.logs)) {
        throw new Error('استجابة سجل الفحوصات غير صالحة.');
      }
      var curUid = S_VIS.ctx && S_VIS.ctx.S && S_VIS.ctx.S.uid;
      // حماية مزدوجة: الخادم يقيد غير المدير بسجلاته، والواجهة تعرض سجلات المستخدم الحالي فقط إلا للمدير عند تفعيل وضع جميع المستخدمين
      S_VIS.historyLogs = data.logs.filter(function (row) {
        if (!row || typeof row !== 'object') return false;
        if (!showAll && curUid && row.user_id && row.user_id !== curUid) return false;
        return true;
      });
      S_VIS.historyError = '';
    } catch (e) {
      if (e && e.aborted) return;
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.historySeq) return;
      S_VIS.historyError = e.message || 'تعذّر تحميل سجل الفحوصات.';
    } finally {
      if (S_VIS.historyAbort === ctrl) S_VIS.historyAbort = null;
      if (S_VIS.mounted && epoch === S_VIS.mountEpoch && seq === S_VIS.historySeq) {
        S_VIS.historyLoading = false;
        renderHistoryPanel();
      }
    }
  }

  function promptDeleteHistoryItem(logId) {
    if (!S_VIS.mounted || !isAllowedNow() || S_VIS.historyDeletingId) return;
    var cleanId = String(logId || '').trim();
    if (!cleanId) return;
    var row = null;
    for (var i = 0; i < S_VIS.historyLogs.length; i++) {
      if (S_VIS.historyLogs[i] && S_VIS.historyLogs[i].id === cleanId) {
        row = S_VIS.historyLogs[i];
        break;
      }
    }
    S_VIS.historyConfirm = {
      type: 'single',
      id: cleanId,
      summary: row ? formatHistorySummary(row) : cleanId
    };
    S_VIS.historyError = '';
    renderHistoryPanel();
  }

  function promptClearHistory() {
    if (!S_VIS.mounted || !isAllowedNow() || S_VIS.historyDeletingId) return;
    if (!S_VIS.historyLogs.length) return;
    S_VIS.historyConfirm = {
      type: 'clear',
      count: S_VIS.historyLogs.length,
      scope: (S_VIS.historyScope === 'all' && isAdminNow()) ? 'all' : 'mine'
    };
    S_VIS.historyError = '';
    renderHistoryPanel();
  }

  function cancelHistoryDeleteConfirm() {
    if (!S_VIS.mounted) return;
    S_VIS.historyConfirm = null;
    renderHistoryPanel();
  }

  function toggleHistoryScope() {
    if (!S_VIS.mounted || !isAllowedNow() || !isAdminNow() || S_VIS.historyLoading || S_VIS.historyDeletingId) return;
    S_VIS.historyScope = S_VIS.historyScope === 'all' ? 'mine' : 'all';
    S_VIS.historyConfirm = null;
    loadHistory();
  }

  async function executeConfirmedHistoryDelete() {
    if (!S_VIS.mounted || !isAllowedNow() || S_VIS.historyDeletingId) return;
    var conf = S_VIS.historyConfirm;
    if (!conf || (conf.type !== 'single' && conf.type !== 'clear')) return;

    abortChannel('historyDeleteAbort');
    var ctrl = new AbortController();
    S_VIS.historyDeleteAbort = ctrl;
    var epoch = S_VIS.mountEpoch;
    var isSingle = conf.type === 'single';
    var targetId = isSingle ? conf.id : '__all__';
    var clearScope = conf.scope === 'all' && isAdminNow() ? 'all' : 'mine';

    S_VIS.historyDeletingId = targetId;
    S_VIS.historyError = '';
    renderHistoryPanel();

    try {
      var reqJson = isSingle
        ? { action: 'delete-history-item', id: conf.id, confirm: true }
        : { action: 'clear-history', scope: clearScope, confirm: true };

      await callVisionEdge({
        json: reqJson,
        signal: ctrl.signal
      });
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch) return;

      if (isSingle) {
        S_VIS.historyLogs = S_VIS.historyLogs.filter(function (r) {
          return r && r.id !== conf.id;
        });
      } else {
        S_VIS.historyLogs = [];
      }
      S_VIS.historyConfirm = null;
      S_VIS.historyDeletingId = '';
      S_VIS.historyError = '';
      renderHistoryPanel();
    } catch (e) {
      if (e && e.aborted) return;
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch) return;
      S_VIS.historyConfirm = null;
      S_VIS.historyDeletingId = '';
      S_VIS.historyError = (e && e.message) || 'تعذّر حذف سجل الفحص.';
      renderHistoryPanel();
    } finally {
      if (S_VIS.historyDeleteAbort === ctrl) S_VIS.historyDeleteAbort = null;
    }
  }

  // ---------------- تحسين الصور التلقائي واكتشاف مناطق النص (في الذاكرة فقط) ----------------
  function clampByte(v) {
    return v < 0 ? 0 : (v > 255 ? 255 : Math.round(v));
  }

  function decodeImageFileForPreprocess(file, maxDim) {
    if (!file || typeof document === 'undefined' || !document.createElement) {
      return Promise.resolve(null);
    }
    var toCanvas = function (srcW, srcH, drawFn) {
      if (!srcW || !srcH || srcW < 16 || srcH < 16) return null;
      var scale = Math.min(1, maxDim / Math.max(srcW, srcH));
      var w = Math.max(16, Math.round(srcW * scale));
      var h = Math.max(16, Math.round(srcH * scale));
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      drawFn(ctx, w, h);
      return { canvas: canvas, ctx: ctx, origWidth: srcW, origHeight: srcH, width: w, height: h };
    };

    if (typeof createImageBitmap === 'function') {
      return createImageBitmap(file).then(function (bmp) {
        try {
          return toCanvas(bmp.width, bmp.height, function (ctx, w, h) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(bmp, 0, 0, w, h);
          });
        } finally {
          try { if (bmp && typeof bmp.close === 'function') bmp.close(); } catch (_) {}
        }
      }).catch(function () {
        return decodeViaImgElement(file, toCanvas);
      });
    }
    return decodeViaImgElement(file, toCanvas);
  }

  function decodeViaImgElement(file, toCanvas) {
    if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return Promise.resolve(null);
    }
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width || 0;
          var h = img.naturalHeight || img.height || 0;
          resolve(toCanvas(w, h, function (ctx, cw, ch) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, cw, ch);
          }));
        } catch (_) {
          resolve(null);
        } finally {
          try { URL.revokeObjectURL(url); } catch (_) {}
        }
      };
      img.onerror = function () {
        try { URL.revokeObjectURL(url); } catch (_) {}
        resolve(null);
      };
      img.src = url;
    });
  }

  function canvasToJpegFile(canvas, filename, quality) {
    return new Promise(function (resolve) {
      if (!canvas || typeof canvas.toBlob !== 'function') {
        resolve(null);
        return;
      }
      try {
        canvas.toBlob(function (blob) {
          if (!blob || !blob.size) {
            resolve(null);
            return;
          }
          try {
            if (typeof File !== 'undefined') {
              resolve(new File([blob], filename, { type: 'image/jpeg' }));
              return;
            }
          } catch (_) {}
          resolve(blob);
        }, 'image/jpeg', quality);
      } catch (_) {
        resolve(null);
      }
    });
  }

  function analyzeCanvasStats(canvas) {
    var w = canvas.width;
    var h = canvas.height;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var img = ctx.getImageData(0, 0, w, h);
    var d = img.data;
    var step = (w * h > 420000) ? 2 : 1;
    var hist = new Uint32Array(256);
    var sumL = 0;
    var sumL2 = 0;
    var sumEdge = 0;
    var sumNoise = 0;
    var sumSat = 0;
    var count = 0;
    var edgeCount = 0;

    for (var y = 1; y < h - 1; y += step) {
      for (var x = 1; x < w - 1; x += step) {
        var i = (y * w + x) * 4;
        var r = d[i], g = d[i + 1], b = d[i + 2];
        var l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        var cl = l < 0 ? 0 : (l > 255 ? 255 : l);
        hist[cl]++;
        sumL += l;
        sumL2 += l * l;
        var maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        var minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        sumSat += maxC > 0 ? ((maxC - minC) / maxC) : 0;
        count++;

        var ir = (y * w + (x + 1)) * 4;
        var il = (y * w + (x - 1)) * 4;
        var idn = ((y + 1) * w + x) * 4;
        var iup = ((y - 1) * w + x) * 4;
        var lr = 0.299 * d[ir] + 0.587 * d[ir + 1] + 0.114 * d[ir + 2];
        var ll = 0.299 * d[il] + 0.587 * d[il + 1] + 0.114 * d[il + 2];
        var ldn = 0.299 * d[idn] + 0.587 * d[idn + 1] + 0.114 * d[idn + 2];
        var lup = 0.299 * d[iup] + 0.587 * d[iup + 1] + 0.114 * d[iup + 2];
        var grad = (Math.abs(lr - ll) + Math.abs(ldn - lup)) * 0.5;
        var lap = Math.abs(l - 0.25 * (lr + ll + ldn + lup));
        sumEdge += grad;
        sumNoise += lap;
        edgeCount++;
      }
    }

    if (!count) {
      return { meanLuma: 128, stdLuma: 32, p02Luma: 20, p98Luma: 235, p005Luma: 12, p998Luma: 245, contrastSpan: 215, edgeEnergy: 12, noiseEst: 4, saturationMean: 0.2 };
    }
    var meanL = sumL / count;
    var variance = Math.max(0, (sumL2 / count) - (meanL * meanL));
    var stdL = Math.sqrt(variance);
    var pct = function (q) {
      var target = Math.floor(count * q);
      var acc = 0;
      for (var k = 0; k < 256; k++) {
        acc += hist[k];
        if (acc >= target) return k;
      }
      return 255;
    };
    var p005 = pct(0.005);
    var p02 = pct(0.02);
    var p98 = pct(0.98);
    var p998 = pct(0.998);
    return {
      meanLuma: Math.round(meanL * 10) / 10,
      stdLuma: Math.round(stdL * 10) / 10,
      p02Luma: p02,
      p98Luma: p98,
      p005Luma: p005,
      p998Luma: p998,
      contrastSpan: Math.max(1, p98 - p02),
      edgeEnergy: edgeCount ? Math.round((sumEdge / edgeCount) * 100) / 100 : 0,
      noiseEst: edgeCount ? Math.round((sumNoise / edgeCount) * 100) / 100 : 0,
      saturationMean: Math.round((sumSat / count) * 1000) / 1000
    };
  }

  function scoreVariantStats(stats, mode) {
    if (!stats) return 0;
    var contrastScore = Math.min(1, stats.contrastSpan / 185);
    var idealLuma = mode === 'permit' ? 148 : 128;
    var exposureScore = Math.max(0, 1 - Math.abs(stats.meanLuma - idealLuma) / 110);
    var sharpnessScore = Math.min(1, stats.edgeEnergy / (mode === 'permit' ? 24 : 18));
    var noisePenalty = Math.min(0.4, Math.max(0, (stats.noiseEst - 14) / 35));
    return Math.round(((contrastScore * 0.34 + exposureScore * 0.28 + sharpnessScore * 0.38) - noisePenalty) * 1000) / 1000;
  }

  function buildDownsampledLuma(canvas, targetMaxW) {
    var sw = Math.min(targetMaxW, canvas.width);
    var sh = Math.max(24, Math.round(canvas.height * (sw / canvas.width)));
    var tmp = document.createElement('canvas');
    tmp.width = sw;
    tmp.height = sh;
    var tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.drawImage(canvas, 0, 0, sw, sh);
    var px = tctx.getImageData(0, 0, sw, sh).data;
    var luma = new Float32Array(sw * sh);
    for (var i = 0; i < sw * sh; i++) {
      var k = i * 4;
      luma[i] = 0.299 * px[k] + 0.587 * px[k + 1] + 0.114 * px[k + 2];
    }
    return { w: sw, h: sh, luma: luma };
  }

  function detectSkewAngleDeg(canvas) {
    var small = buildDownsampledLuma(canvas, 180);
    var w = small.w, h = small.h, lum = small.luma;
    var pts = [];
    for (var y = 2; y < h - 2; y += 2) {
      for (var x = 2; x < w - 2; x += 2) {
        var idx = y * w + x;
        var gy = Math.abs(lum[(y + 1) * w + x] - lum[(y - 1) * w + x]);
        if (gy > 18) pts.push(x - w * 0.5, y - h * 0.5, gy);
      }
    }
    if (pts.length < 90) return 0;

    var evalAngle = function (deg) {
      var rad = deg * Math.PI / 180;
      var s = Math.sin(rad);
      var c = Math.cos(rad);
      var bins = new Float64Array(h);
      for (var p = 0; p < pts.length; p += 3) {
        var ry = Math.round((-pts[p] * s + pts[p + 1] * c) + h * 0.5);
        if (ry >= 0 && ry < h) bins[ry] += pts[p + 2];
      }
      var varSum = 0;
      for (var b = 1; b < h; b++) {
        var diff = bins[b] - bins[b - 1];
        varSum += diff * diff;
      }
      return varSum;
    };

    var bestAngle = 0;
    var bestScore = evalAngle(0);
    for (var a = -10; a <= 10; a += 1) {
      var sc = evalAngle(a);
      if (sc > bestScore) {
        bestScore = sc;
        bestAngle = a;
      }
    }
    var refineStart = bestAngle - 0.75;
    var refineEnd = bestAngle + 0.75;
    for (var f = refineStart; f <= refineEnd + 0.01; f += 0.25) {
      var sc2 = evalAngle(f);
      if (sc2 > bestScore) {
        bestScore = sc2;
        bestAngle = f;
      }
    }
    var zeroScore = evalAngle(0);
    if (Math.abs(bestAngle) < 1.2 || bestScore < zeroScore * 1.06) return 0;
    return Math.round(bestAngle * 100) / 100;
  }

  function sampleCanvasBorderRgb(srcCanvas) {
    var w = srcCanvas.width;
    var h = srcCanvas.height;
    var ctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || w < 8 || h < 8) return 'rgb(244,244,244)';
    var topPx = ctx.getImageData(0, 0, w, 1).data;
    var botPx = ctx.getImageData(0, h - 1, w, 1).data;
    var leftPx = ctx.getImageData(0, 0, 1, h).data;
    var rightPx = ctx.getImageData(w - 1, 0, 1, h).data;
    var samples = [];
    var stepX = Math.max(1, Math.floor(w / 32));
    for (var x = 0; x < w; x += stepX) {
      var kx = x * 4;
      samples.push([topPx[kx], topPx[kx + 1], topPx[kx + 2], 0.299 * topPx[kx] + 0.587 * topPx[kx + 1] + 0.114 * topPx[kx + 2]]);
      samples.push([botPx[kx], botPx[kx + 1], botPx[kx + 2], 0.299 * botPx[kx] + 0.587 * botPx[kx + 1] + 0.114 * botPx[kx + 2]]);
    }
    var stepY = Math.max(1, Math.floor(h / 32));
    for (var y = stepY; y < h - stepY; y += stepY) {
      var ky = y * 4;
      samples.push([leftPx[ky], leftPx[ky + 1], leftPx[ky + 2], 0.299 * leftPx[ky] + 0.587 * leftPx[ky + 1] + 0.114 * leftPx[ky + 2]]);
      samples.push([rightPx[ky], rightPx[ky + 1], rightPx[ky + 2], 0.299 * rightPx[ky] + 0.587 * rightPx[ky + 1] + 0.114 * rightPx[ky + 2]]);
    }
    if (!samples.length) return 'rgb(244,244,244)';
    // استخدام الوسيط اللوني حسب السطوع بدل المتوسط الحسابي حتى لا يلوّث طرف قطعة الملابس الزوايا الفارغة عند التدوير
    samples.sort(function (a, b) { return a[3] - b[3]; });
    var med = samples[Math.floor(samples.length * 0.5)];
    return 'rgb(' + med[0] + ',' + med[1] + ',' + med[2] + ')';
  }

  function rotateCanvasSafely(srcCanvas, deg, bgRgb) {
    if (Math.abs(deg) < 1.2) return srcCanvas;
    var w = srcCanvas.width;
    var h = srcCanvas.height;
    var snap = Math.round(deg);
    if (snap === 90 || snap === -90) {
      var rOut = document.createElement('canvas');
      rOut.width = h;
      rOut.height = w;
      var rCtx = rOut.getContext('2d', { willReadFrequently: true });
      rCtx.translate(rOut.width / 2, rOut.height / 2);
      rCtx.rotate(snap * Math.PI / 180);
      rCtx.imageSmoothingEnabled = false;
      rCtx.drawImage(srcCanvas, -w / 2, -h / 2);
      return rOut;
    }
    var rad = deg * Math.PI / 180;
    var absC = Math.abs(Math.cos(rad));
    var absS = Math.abs(Math.sin(rad));
    var nw = Math.min(2000, Math.round(w * absC + h * absS));
    var nh = Math.min(2000, Math.round(h * absC + w * absS));
    var out = document.createElement('canvas');
    out.width = nw;
    out.height = nh;
    var ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = bgRgb || sampleCanvasBorderRgb(srcCanvas);
    ctx.fillRect(0, 0, nw, nh);
    ctx.translate(nw / 2, nh / 2);
    ctx.rotate(rad);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(srcCanvas, -w / 2, -h / 2);
    return out;
  }

  function detectPermitDocumentBounds(srcCanvas) {
    var small = buildDownsampledLuma(srcCanvas, 180);
    var w = small.w, h = small.h, lum = small.luma;
    var sx = srcCanvas.width / w;
    var sy = srcCanvas.height / h;

    // 1) تقدير لون الخلفية المحيطة من وسيط الحافة الخارجية
    var borderVals = [];
    for (var bx = 0; bx < w; bx++) {
      borderVals.push(lum[bx], lum[(h - 1) * w + bx]);
    }
    for (var by = 1; by < h - 1; by++) {
      borderVals.push(lum[by * w], lum[by * w + (w - 1)]);
    }
    borderVals.sort(function (a, b) { return a - b; });
    var bgMed = borderVals[Math.floor(borderVals.length * 0.5)] || 120;

    var brightMask = new Uint8Array(w * h);
    var brightThr = Math.max(105, Math.min(210, bgMed + 22));
    var totalBright = 0;

    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (lum[y * w + x] >= brightThr) {
          brightMask[y * w + x] = 1;
          totalBright++;
        }
      }
    }

    var paperFrac = totalBright / (w * h);
    var minX = 0, maxX = w - 1, minY = 0, maxY = h - 1;
    var foundPaperBounds = false;
    var boundSource = 'full';

    // استخراج أكبر مكوّن متصل للورقة الساطعة (مع جسر 1px للخطوط الجدولية الرفيعة) لتجاهل اللمعات والأجسام الفاتحة المتفرقة
    if (paperFrac >= 0.08 && paperFrac <= 0.96 && bgMed < brightThr - 12) {
      var connMask = new Uint8Array(w * h);
      for (var dy0 = 0; dy0 < h; dy0++) {
        for (var dx0 = 0; dx0 < w; dx0++) {
          var idx0 = dy0 * w + dx0;
          if (brightMask[idx0]) {
            connMask[idx0] = 1;
            continue;
          }
          var hasH = dx0 > 0 && dx0 < w - 1 && brightMask[idx0 - 1] && brightMask[idx0 + 1];
          var hasV = dy0 > 0 && dy0 < h - 1 && brightMask[idx0 - w] && brightMask[idx0 + w];
          if (hasH || hasV) connMask[idx0] = 1;
        }
      }

      var visited = new Uint8Array(w * h);
      var queue = new Int32Array(w * h);
      var bestArea = 0;
      var bestMinX = 0, bestMaxX = 0, bestMinY = 0, bestMaxY = 0;

      for (var sy0 = 0; sy0 < h; sy0++) {
        for (var sx0 = 0; sx0 < w; sx0++) {
          var startIdx = sy0 * w + sx0;
          if (!connMask[startIdx] || visited[startIdx]) continue;
          var qHead = 0, qTail = 0;
          queue[qTail++] = startIdx;
          visited[startIdx] = 1;
          var cArea = 0;
          var cMinX = w, cMaxX = -1, cMinY = h, cMaxY = -1;
          while (qHead < qTail) {
            var cur = queue[qHead++];
            var cy = Math.floor(cur / w);
            var cx = cur - cy * w;
            if (brightMask[cur]) {
              cArea++;
              if (cx < cMinX) cMinX = cx;
              if (cx > cMaxX) cMaxX = cx;
              if (cy < cMinY) cMinY = cy;
              if (cy > cMaxY) cMaxY = cy;
            }
            if (cx > 0 && connMask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[qTail++] = cur - 1; }
            if (cx < w - 1 && connMask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[qTail++] = cur + 1; }
            if (cy > 0 && connMask[cur - w] && !visited[cur - w]) { visited[cur - w] = 1; queue[qTail++] = cur - w; }
            if (cy < h - 1 && connMask[cur + w] && !visited[cur + w]) { visited[cur + w] = 1; queue[qTail++] = cur + w; }
          }
          if (cArea > bestArea && cMaxX >= cMinX && cMaxY >= cMinY) {
            bestArea = cArea;
            bestMinX = cMinX; bestMaxX = cMaxX; bestMinY = cMinY; bestMaxY = cMaxY;
          }
        }
      }

      var compFrac = bestArea / (w * h);
      if (
        compFrac >= 0.08 &&
        compFrac <= 0.96 &&
        (bestMaxX - bestMinX) >= w * 0.22 &&
        (bestMaxY - bestMinY) >= h * 0.2
      ) {
        minX = bestMinX; maxX = bestMaxX; minY = bestMinY; maxY = bestMaxY;
        foundPaperBounds = true;
        boundSource = 'paper';
      }
    }

    // 2) بديل عند الخلفيات الفاتحة أو الورقة التي تملأ كامل الإطار: حدود منطقة النص والتباين الكثيف
    if (!foundPaperBounds) {
      var rowTrans = new Float32Array(h);
      var colTrans = new Float32Array(w);
      var maxRT = 0, maxCT = 0;
      for (var ry = 1; ry < h - 1; ry++) {
        var rt = 0;
        for (var rx = 1; rx < w - 1; rx++) {
          if (Math.abs(lum[ry * w + rx] - lum[ry * w + (rx - 1)]) > 18) rt++;
        }
        rowTrans[ry] = rt;
        if (rt > maxRT) maxRT = rt;
      }
      for (var cx2 = 1; cx2 < w - 1; cx2++) {
        var ct = 0;
        for (var cy2 = 1; cy2 < h - 1; cy2++) {
          if (Math.abs(lum[cy2 * w + cx2] - lum[(cy2 - 1) * w + cx2]) > 18) ct++;
        }
        colTrans[cx2] = ct;
        if (ct > maxCT) maxCT = ct;
      }
      if (maxRT >= 4 && maxCT >= 4) {
        var tMinY = -1, tMaxY = -1, tMinX = -1, tMaxX = -1;
        for (var ty = 0; ty < h; ty++) {
          if (rowTrans[ty] >= Math.max(3, maxRT * 0.16)) {
            if (tMinY < 0) tMinY = ty;
            tMaxY = ty;
          }
        }
        for (var tx = 0; tx < w; tx++) {
          if (colTrans[tx] >= Math.max(3, maxCT * 0.16)) {
            if (tMinX < 0) tMinX = tx;
            tMaxX = tx;
          }
        }
        if (tMinX >= 0 && tMinY >= 0 && (tMaxX - tMinX) >= w * 0.22 && (tMaxY - tMinY) >= h * 0.18) {
          minX = tMinX; maxX = tMaxX; minY = tMinY; maxY = tMaxY;
          foundPaperBounds = true;
          boundSource = 'text';
        }
      }
    }

    if (!foundPaperBounds) {
      return { x: 0, y: 0, w: srcCanvas.width, h: srcCanvas.height, detected: false, source: 'full', small: small, smallBox: null };
    }
    var padX = Math.max(4, Math.round(srcCanvas.width * 0.02));
    var padY = Math.max(4, Math.round(srcCanvas.height * 0.02));
    var outX = Math.max(0, Math.round(minX * sx) - padX);
    var outY = Math.max(0, Math.round(minY * sy) - padY);
    var outMaxX = Math.min(srcCanvas.width, Math.round((maxX + 1) * sx) + padX);
    var outMaxY = Math.min(srcCanvas.height, Math.round((maxY + 1) * sy) + padY);
    return {
      x: outX,
      y: outY,
      w: Math.max(64, outMaxX - outX),
      h: Math.max(64, outMaxY - outY),
      detected: true,
      source: boundSource,
      small: small,
      smallBox: { minX: minX, maxX: maxX, minY: minY, maxY: maxY }
    };
  }

  function resolvePermitRightAngleSign(srcCanvas, bounds) {
    // تحليل عالي الدقة (حتى 360px) للتمييز الصحيح بين التدوير مع عقارب الساعة (+90 -> يحتاج -90) وعكسها (-90 -> يحتاج +90)
    var hi = buildDownsampledLuma(srcCanvas, 360);
    var w = hi.w, h = hi.h, lum = hi.luma;
    var bx0 = 0, bx1 = w - 1, by0 = 0, by1 = h - 1;
    if (bounds && bounds.source === 'paper' && bounds.small && bounds.smallBox) {
      var scaleX = w / bounds.small.w;
      var scaleY = h / bounds.small.h;
      bx0 = Math.max(0, Math.min(w - 16, Math.round(bounds.smallBox.minX * scaleX)));
      bx1 = Math.max(bx0 + 15, Math.min(w - 1, Math.round(bounds.smallBox.maxX * scaleX)));
      by0 = Math.max(0, Math.min(h - 16, Math.round(bounds.smallBox.minY * scaleY)));
      by1 = Math.max(by0 + 15, Math.min(h - 1, Math.round(bounds.smallBox.maxY * scaleY)));
    }
    var bw = Math.max(16, bx1 - bx0 + 1);
    var bh = Math.max(16, by1 - by0 + 1);

    var sumL = 0, cnt = 0;
    for (var y = by0; y <= by1; y++) {
      for (var x = bx0; x <= bx1; x++) {
        sumL += lum[y * w + x];
        cnt++;
      }
    }
    var meanL = cnt ? sumL / cnt : 180;
    var inkThr = Math.max(35, meanL - 18);

    var colInk = new Float32Array(bw);
    for (var y2 = by0; y2 <= by1; y2++) {
      for (var x2 = bx0; x2 <= bx1; x2++) {
        if (lum[y2 * w + x2] < inkThr) colInk[x2 - bx0]++;
      }
    }
    var meanCol = 0;
    for (var cx = 0; cx < bw; cx++) {
      colInk[cx] /= bh;
      meanCol += colInk[cx];
    }
    meanCol /= bw;

    var onT = Math.max(0.025, meanCol * 1.05);
    var offT = Math.max(0.008, meanCol * 0.35);
    var bands = [];
    var inB = false, s0 = 0;
    for (var bx = 0; bx < bw; bx++) {
      if (!inB && colInk[bx] >= onT) {
        inB = true;
        s0 = bx;
      } else if (inB && (colInk[bx] <= offT || bx === bw - 1)) {
        var s1 = colInk[bx] <= offT ? bx - 1 : bx;
        inB = false;
        if (s1 - s0 >= 3) {
          var mid = (s0 + s1) * 0.5;
          var halfW = Math.max(1, (s1 - s0) * 0.5);
          var sumOffset = 0;
          var inkCount = 0;
          var yMin = bh, yMax = -1;
          for (var ry = by0; ry <= by1; ry++) {
            var rowHas = false;
            for (var rx = s0; rx <= s1; rx++) {
              if (lum[ry * w + (bx0 + rx)] < inkThr) {
                rowHas = true;
                inkCount++;
                // > 0 عندما يتركز الحبر (خط الأساس/الجزء السفلي للحروف) نحو اليسار (تدوير +90 مع عقارب الساعة)
                sumOffset += (mid - rx) / halfW;
              }
            }
            if (rowHas) {
              var relY = ry - by0;
              if (relY < yMin) yMin = relY;
              if (relY > yMax) yMax = relY;
            }
          }
          if (inkCount > 0 && yMax > yMin && (yMax - yMin) < bh * 0.94) {
            bands.push({
              x0: s0,
              x1: s1,
              width: s1 - s0 + 1,
              yMin: yMin,
              yMax: yMax,
              centroidBias: sumOffset / inkCount,
              inkCount: inkCount
            });
          }
        }
      }
    }

    if (bands.length < 2) return -90;

    // 1) إشارة غير معتمدة على لغة النص: انحياز خط الأساس (للعربية والإنجليزية الصغيرة) + هامش أعلى/أسفل الورقة + سُمك سطر الترويسة
    var sumWeightedCentroid = 0;
    var totalBandInk = 0;
    for (var bi = 0; bi < bands.length; bi++) {
      sumWeightedCentroid += bands[bi].centroidBias * bands[bi].inkCount;
      totalBandInk += bands[bi].inkCount;
    }
    var baselineBias = totalBandInk > 0 ? (sumWeightedCentroid / totalBandInk) : 0;

    var firstB = bands[0];
    var lastB = bands[bands.length - 1];
    var leftMargin = firstB.x0 / bw;
    var rightMargin = (bw - 1 - lastB.x1) / bw;
    var marginBias = leftMargin - rightMargin; // > 0 => الترويسة أقرب لليمين والهامش الفارغ يسارًا (+90 CW)
    var widthBias = (lastB.width - firstB.width) / Math.max(1, lastB.width + firstB.width);

    var scriptIndependentScore = (baselineBias * 1.4) + (marginBias * 2.2) + (widthBias * 1.6);
    if (Math.abs(scriptIndependentScore) >= 0.08) {
      return scriptIndependentScore > 0 ? -90 : 90;
    }

    // 2) حاسم تعادل للنصوص الإنجليزية الكبيرة المتماثلة تمامًا (ALL-CAPS): محاذاة بداية السطور (LTR)
    var calcStd = function (vals) {
      var m = 0, s = 0;
      for (var i = 0; i < vals.length; i++) m += vals[i];
      m /= Math.max(1, vals.length);
      for (var j = 0; j < vals.length; j++) s += (vals[j] - m) * (vals[j] - m);
      return Math.sqrt(s / Math.max(1, vals.length));
    };
    var yMins = [], yMaxs = [];
    var minYAll = bh, maxYAll = 0;
    for (var k = 0; k < bands.length; k++) {
      yMins.push(bands[k].yMin);
      yMaxs.push(bands[k].yMax);
      if (bands[k].yMin < minYAll) minYAll = bands[k].yMin;
      if (bands[k].yMax > maxYAll) maxYAll = bands[k].yMax;
    }
    var topStd = calcStd(yMins) / bh;
    var botStd = calcStd(yMaxs) / bh;
    var topMarginY = minYAll / bh;
    var botMarginY = (bh - 1 - maxYAll) / bh;
    var ltrAlignBias = (botStd - topStd) + (botMarginY - topMarginY) * 0.5;
    return ltrAlignBias >= 0 ? -90 : 90;
  }

  function detectPermitRightAngleDeg(srcCanvas) {
    var bounds = detectPermitDocumentBounds(srcCanvas);
    var small = bounds.small;
    var w = small.w, h = small.h, lum = small.luma;
    var bx0 = bounds.detected && bounds.smallBox ? bounds.smallBox.minX : Math.floor(w * 0.05);
    var bx1 = bounds.detected && bounds.smallBox ? bounds.smallBox.maxX : Math.ceil(w * 0.95);
    var by0 = bounds.detected && bounds.smallBox ? bounds.smallBox.minY : Math.floor(h * 0.05);
    var by1 = bounds.detected && bounds.smallBox ? bounds.smallBox.maxY : Math.ceil(h * 0.95);
    var bw = Math.max(16, bx1 - bx0 + 1);
    var bh = Math.max(16, by1 - by0 + 1);

    // حساب كثافة الحبر والتباينات السطرية أفقيًا مقابل عموديًا (بحد حساسية يناسب تصغير JPEG)
    var sumL = 0, cnt = 0;
    for (var y = by0; y <= by1; y++) {
      for (var x = bx0; x <= bx1; x++) {
        sumL += lum[y * w + x];
        cnt++;
      }
    }
    var meanL = cnt ? sumL / cnt : 160;
    var inkThr = Math.max(35, meanL - 16);

    var rowInk = new Float32Array(bh);
    var colInk = new Float32Array(bw);

    for (var y2 = by0; y2 <= by1; y2++) {
      var rCnt = 0;
      for (var x2 = bx0; x2 <= bx1; x2++) {
        var v = lum[y2 * w + x2];
        if (v < inkThr) {
          rCnt++;
          colInk[x2 - bx0]++;
        }
      }
      rowInk[y2 - by0] = rCnt / bw;
    }
    for (var cx = 0; cx < bw; cx++) colInk[cx] /= bh;

    var calcProfile = function (arr) {
      var m = 0, vSum = 0, maxV = 0;
      for (var i = 0; i < arr.length; i++) {
        m += arr[i];
        if (arr[i] > maxV) maxV = arr[i];
      }
      m /= Math.max(1, arr.length);
      for (var i2 = 0; i2 < arr.length; i2++) {
        var d = arr[i2] - m;
        vSum += d * d;
      }
      var cv = m > 0.002 ? Math.sqrt(vSum / arr.length) / m : 0;
      var bands = 0, inBand = false;
      var onThr = Math.max(0.03, m * 1.15);
      var offThr = Math.max(0.01, m * 0.45);
      for (var k = 0; k < arr.length; k++) {
        if (!inBand && arr[k] >= onThr) { bands++; inBand = true; }
        else if (inBand && arr[k] <= offThr) { inBand = false; }
      }
      return { bands: bands, cv: cv, max: maxV };
    };

    var rp = calcProfile(rowInk);
    var cp = calcProfile(colInk);
    // النص المدور 90 درجة يصنع تذبذبًا سطريًا وقمم حبر عمودية واضحة (cv + max + bands) مقارنة بالاتجاه الأفقي
    if (
      cp.bands >= 3 &&
      cp.cv >= 0.78 &&
      cp.cv >= rp.cv * 1.55 &&
      cp.max >= Math.max(0.26, rp.max * 1.4)
    ) {
      return resolvePermitRightAngleSign(srcCanvas, bounds);
    }
    return 0;
  }

  function tryCorrectDocumentPerspective(srcCanvas) {
    var bounds = detectPermitDocumentBounds(srcCanvas);
    var small = bounds.small;
    var w = small.w, h = small.h, lum = small.luma;
    var docTopY = bounds.smallBox ? bounds.smallBox.minY : Math.round(h * 0.04);
    var docBotY = bounds.smallBox ? bounds.smallBox.maxY : Math.round(h * 0.96);
    var docSpanH = Math.max(16, docBotY - docTopY);
    var yTopFrac = Math.min(0.88, Math.max(0.05, (docTopY + docSpanH * 0.14) / h));
    var yBotFrac = Math.min(0.95, Math.max(yTopFrac + 0.25, (docTopY + docSpanH * 0.86) / h));

    var rowSpan = function (yFrac) {
      var y0 = Math.max(1, Math.min(h - 2, Math.round(yFrac * h)));
      var rowSum = 0;
      for (var x = 0; x < w; x++) rowSum += lum[y0 * w + x];
      var meanRow = rowSum / w;
      var thr = Math.max(95, meanRow + 12);
      var left = -1, right = -1;
      for (var lx = 0; lx < Math.floor(w * 0.55); lx++) {
        if (lum[y0 * w + lx] >= thr && lum[y0 * w + lx + 1] >= thr) {
          left = lx;
          break;
        }
      }
      for (var rx = w - 1; rx > Math.ceil(w * 0.45); rx--) {
        if (lum[y0 * w + rx] >= thr && lum[y0 * w + rx - 1] >= thr) {
          right = rx;
          break;
        }
      }
      return { left: left, right: right, y: y0 };
    };
    var topSpan = rowSpan(yTopFrac);
    var botSpan = rowSpan(yBotFrac);
    if (topSpan.left < 0 || botSpan.left < 0 || topSpan.right < 0 || botSpan.right < 0) {
      return { canvas: srcCanvas, perspectiveApplied: false };
    }
    var topW = topSpan.right - topSpan.left;
    var botW = botSpan.right - botSpan.left;
    if (topW < w * 0.28 || botW < w * 0.28) {
      return { canvas: srcCanvas, perspectiveApplied: false };
    }
    var ratio = Math.abs(topW - botW) / Math.max(topW, botW);
    var shift = (Math.abs(topSpan.left - botSpan.left) + Math.abs(topSpan.right - botSpan.right)) / w;
    if (ratio < 0.06 && shift < 0.06) {
      return { canvas: srcCanvas, perspectiveApplied: false };
    }
    if (ratio > 0.42) {
      return { canvas: srcCanvas, perspectiveApplied: false };
    }

    var sx = srcCanvas.width / w;
    var sy = srcCanvas.height / h;
    var dySample = Math.max(1, botSpan.y - topSpan.y);
    var slopeL = (botSpan.left - topSpan.left) / dySample;
    var slopeR = (botSpan.right - topSpan.right) / dySample;
    var padTopY = Math.max(0, docTopY - 2);
    var padBotY = Math.min(h - 1, docBotY + 2);
    var extTopLeft = topSpan.left + slopeL * (padTopY - topSpan.y);
    var extTopRight = topSpan.right + slopeR * (padTopY - topSpan.y);
    var extBotLeft = botSpan.left + slopeL * (padBotY - botSpan.y);
    var extBotRight = botSpan.right + slopeR * (padBotY - botSpan.y);

    var tl = { x: Math.max(0, Math.min(srcCanvas.width - 40, (extTopLeft - 3) * sx)), y: Math.max(0, padTopY * sy) };
    var tr = { x: Math.min(srcCanvas.width - 1, Math.max(tl.x + 40, (extTopRight + 3) * sx)), y: tl.y };
    var bl = { x: Math.max(0, Math.min(srcCanvas.width - 40, (extBotLeft - 3) * sx)), y: Math.min(srcCanvas.height - 1, padBotY * sy) };
    var br = { x: Math.min(srcCanvas.width - 1, Math.max(bl.x + 40, (extBotRight + 3) * sx)), y: bl.y };

    var dstW = Math.max(120, Math.round(Math.max(tr.x - tl.x, br.x - bl.x)));
    var dstH = Math.max(120, Math.round(bl.y - tl.y));
    var out = document.createElement('canvas');
    out.width = dstW;
    out.height = dstH;
    var octx = out.getContext('2d', { willReadFrequently: true });
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, dstW, dstH);

    var strips = Math.min(dstH, 160);
    for (var s = 0; s < strips; s++) {
      var v0 = s / strips;
      var v1 = (s + 1) / strips;
      var sxL = tl.x + (bl.x - tl.x) * v0;
      var sxR = tr.x + (br.x - tr.x) * v0;
      var sy0 = tl.y + (bl.y - tl.y) * v0;
      var syH = Math.max(1, (bl.y - tl.y) * (v1 - v0) + 1);
      var dy0 = Math.floor(dstH * v0);
      var dyH = Math.max(1, Math.ceil(dstH * (v1 - v0)) + 1);
      octx.drawImage(srcCanvas, sxL, sy0, Math.max(2, sxR - sxL), syH, 0, dy0, dstW, dyH);
    }
    return { canvas: out, perspectiveApplied: true };
  }

  function applyColorPreservingLuminanceEnhance(srcCanvas, stats, detailMode) {
    var w = srcCanvas.width;
    var h = srcCanvas.height;
    var sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    var srcData = sctx.getImageData(0, 0, w, h);
    var s = srcData.data;

    var out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    var octx = out.getContext('2d', { willReadFrequently: true });
    var outImg = octx.createImageData(w, h);
    var d = outImg.data;

    var lumaBuf = new Float32Array(w * h);
    var meanL = stats ? stats.meanLuma : 128;
    var p02 = stats ? Math.min(stats.p02Luma, stats.p005Luma != null ? stats.p005Luma : stats.p02Luma) : 10;
    var p98 = stats ? Math.max(stats.p98Luma, stats.p998Luma != null ? stats.p998Luma : stats.p98Luma) : 245;
    var span = Math.max(24, p98 - p02);
    var gamma = meanL < 75 ? 0.9 : (meanL < 102 ? 0.94 : (meanL > 188 ? 1.12 : 1.0));
    var stretchMix = (stats && stats.contrastSpan < 140) ? (detailMode ? 0.65 : 0.45) : (detailMode ? 0.42 : 0.25);

    for (var p = 0; p < w * h; p++) {
      var idx = p * 4;
      var lum = 0.299 * s[idx] + 0.587 * s[idx + 1] + 0.114 * s[idx + 2];
      var stretched = ((lum - p02) * 255) / span;
      if (stretched < 0) stretched = 0;
      if (stretched > 255) stretched = 255;
      var adj = lum * (1 - stretchMix) + stretched * stretchMix;
      if (gamma !== 1.0) {
        adj = 255 * Math.pow(Math.max(0, Math.min(1, adj / 255)), gamma);
      }
      lumaBuf[p] = adj;
    }

    var highNoise = stats && stats.noiseEst > 22;
    var sharpAmt = detailMode ? 0.5 : 0.42;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var i = y * w + x;
        var baseL = lumaBuf[i];
        var newL = baseL;
        if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
          var blurL = 0.2 * baseL + 0.2 * (lumaBuf[i - 1] + lumaBuf[i + 1] + lumaBuf[i - w] + lumaBuf[i + w]);
          if (highNoise) {
            // تقليل التشويش بلطف فقط عندما يكون الاختلاف صغيرًا (يحفظ الحواف)
            newL = Math.abs(baseL - blurL) < 12 ? (baseL * 0.55 + blurL * 0.45) : baseL;
          }
          newL = newL + (newL - blurL) * sharpAmt;
        }
        newL = newL < 0 ? 0 : (newL > 255 ? 255 : newL);
        var px = i * 4;
        var rOrig = s[px], gOrig = s[px + 1], bOrig = s[px + 2];
        var origL = 0.299 * rOrig + 0.587 * gOrig + 0.114 * bOrig;
        // الحفاظ الصارم على نسبة RGB الأصلية ومنع تشبع أي قناة لمنع انزياح Hue في الألوان الساطعة
        var ratio = origL > 4 ? (newL / origL) : 1;
        if (ratio < 0.72) ratio = 0.72;
        if (ratio > 1.48) ratio = 1.48;
        var maxChan = rOrig > gOrig ? (rOrig > bOrig ? rOrig : bOrig) : (gOrig > bOrig ? gOrig : bOrig);
        if (maxChan > 0 && ratio > 1) {
          var headroomCap = 255 / maxChan;
          if (ratio > headroomCap) ratio = headroomCap;
        }
        var addFlat = origL <= 4 ? (newL - origL) * 0.35 : 0;
        d[px] = clampByte(rOrig * ratio + addFlat);
        d[px + 1] = clampByte(gOrig * ratio + addFlat);
        d[px + 2] = clampByte(bOrig * ratio + addFlat);
        d[px + 3] = 255;
      }
    }
    octx.putImageData(outImg, 0, 0);
    return out;
  }

  function buildPermitEnhancedVariants(deskewedCanvas, stats) {
    var w = deskewedCanvas.width;
    var h = deskewedCanvas.height;
    var sctx = deskewedCanvas.getContext('2d', { willReadFrequently: true });
    var src = sctx.getImageData(0, 0, w, h).data;

    // 1) حساب إحصاءات محلية لشبكة 4x4 لتوحيد الإضاءة غير المتساوية (CLAHE-lite على السطوع)
    var gx = 4, gy = 4;
    var cellW = Math.max(8, Math.ceil(w / gx));
    var cellH = Math.max(8, Math.ceil(h / gy));
    var cellLow = new Float32Array(gx * gy);
    var cellHigh = new Float32Array(gx * gy);
    for (var cy = 0; cy < gy; cy++) {
      for (var cx = 0; cx < gx; cx++) {
        var hist = new Uint32Array(256);
        var cnt = 0;
        var x0 = cx * cellW, x1 = Math.min(w, (cx + 1) * cellW);
        var y0 = cy * cellH, y1 = Math.min(h, (cy + 1) * cellH);
        for (var y = y0; y < y1; y += 2) {
          for (var x = x0; x < x1; x += 2) {
            var p = (y * w + x) * 4;
            var l = clampByte(0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2]);
            hist[l]++;
            cnt++;
          }
        }
        var lo = 0, hi = 255, acc = 0, acc2 = 0;
        var tLo = Math.floor(cnt * 0.03), tHi = Math.floor(cnt * 0.97);
        for (var b = 0; b < 256; b++) { acc += hist[b]; if (acc >= tLo) { lo = b; break; } }
        for (var b2 = 0; b2 < 256; b2++) { acc2 += hist[b2]; if (acc2 >= tHi) { hi = b2; break; } }
        if (hi - lo < 45) {
          lo = Math.max(0, stats ? stats.p02Luma : lo);
          hi = Math.min(255, Math.max(lo + 48, stats ? stats.p98Luma : hi));
        }
        cellLow[cy * gx + cx] = lo;
        cellHigh[cy * gx + cx] = hi;
      }
    }

    var lumaNorm = new Float32Array(w * h);
    for (var py = 0; py < h; py++) {
      var fy = ((py + 0.5) / h) * (gy - 1);
      var iy0 = Math.floor(fy), iy1 = Math.min(gy - 1, iy0 + 1);
      var wy = fy - iy0;
      for (var px = 0; px < w; px++) {
        var fx = ((px + 0.5) / w) * (gx - 1);
        var ix0 = Math.floor(fx), ix1 = Math.min(gx - 1, ix0 + 1);
        var wx = fx - ix0;
        var loInterp = (cellLow[iy0 * gx + ix0] * (1 - wx) + cellLow[iy0 * gx + ix1] * wx) * (1 - wy) +
                       (cellLow[iy1 * gx + ix0] * (1 - wx) + cellLow[iy1 * gx + ix1] * wx) * wy;
        var hiInterp = (cellHigh[iy0 * gx + ix0] * (1 - wx) + cellHigh[iy0 * gx + ix1] * wx) * (1 - wy) +
                       (cellHigh[iy1 * gx + ix0] * (1 - wx) + cellHigh[iy1 * gx + ix1] * wx) * wy;
        var i = (py * w + px) * 4;
        var ol = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
        var nl = ((ol - loInterp) * 255) / Math.max(40, hiInterp - loInterp);
        lumaNorm[py * w + px] = nl < 0 ? 0 : (nl > 255 ? 255 : nl);
      }
    }

    // بناء نسخة CLAHE-lite + Sharpen ونسخة High-Contrast Ink لقراءة الحبر الخفيف والظلال
    var c1 = document.createElement('canvas'); c1.width = w; c1.height = h;
    var ctx1 = c1.getContext('2d', { willReadFrequently: true });
    var img1 = ctx1.createImageData(w, h); var d1 = img1.data;

    var c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
    var ctx2 = c2.getContext('2d', { willReadFrequently: true });
    var img2 = ctx2.createImageData(w, h); var d2 = img2.data;

    for (var y2 = 0; y2 < h; y2++) {
      for (var x2 = 0; x2 < w; x2++) {
        var k = y2 * w + x2;
        var idx4 = k * 4;
        var nlVal = lumaNorm[k];
        var sharpVal = nlVal;
        var bgBlur = nlVal;
        if (x2 > 0 && x2 < w - 1 && y2 > 0 && y2 < h - 1) {
          bgBlur = 0.2 * nlVal + 0.2 * (lumaNorm[k - 1] + lumaNorm[k + 1] + lumaNorm[k - w] + lumaNorm[k + w]);
          var den = Math.abs(nlVal - bgBlur) < 10 ? (nlVal * 0.5 + bgBlur * 0.5) : nlVal;
          sharpVal = clampByte(den + (den - bgBlur) * 0.45);
        } else {
          sharpVal = clampByte(nlVal);
        }
        var ol2 = 0.299 * src[idx4] + 0.587 * src[idx4 + 1] + 0.114 * src[idx4 + 2];
        var rt = ol2 > 3 ? (sharpVal / ol2) : 1;
        if (rt < 0.55) rt = 0.55;
        if (rt > 1.85) rt = 1.85;
        d1[idx4] = clampByte(src[idx4] * rt);
        d1[idx4 + 1] = clampByte(src[idx4 + 1] * rt);
        d1[idx4 + 2] = clampByte(src[idx4 + 2] * rt);
        d1[idx4 + 3] = 255;

        // تعزيز تباين الحبر الداكن مقابل الخلفية الفاتحة لقراءة الأرقام الضعيفة
        var inkCurve = sharpVal < 135 ? Math.max(0, sharpVal * 0.72) : Math.min(255, 135 + (sharpVal - 135) * 1.32);
        var inkGray = clampByte(inkCurve);
        d2[idx4] = inkGray;
        d2[idx4 + 1] = inkGray;
        d2[idx4 + 2] = inkGray;
        d2[idx4 + 3] = 255;
      }
    }
    ctx1.putImageData(img1, 0, 0);
    ctx2.putImageData(img2, 0, 0);
    return { claheCanvas: c1, inkCanvas: c2 };
  }

  function detectPermitTextRegions(deskewedCanvas, claheCanvas) {
    var src = claheCanvas || deskewedCanvas;
    var w = src.width;
    var h = src.height;
    if (w < 80 || h < 80) return [];

    // تحديد مستطيل الورقة الفعلي أولًا لتحديد مناطق النص نسبةً للورقة وليس لإطار الكاميرا الكامل
    var doc = detectPermitDocumentBounds(deskewedCanvas || src);
    var dx = Math.max(0, Math.min(w - 60, doc.x));
    var dy = Math.max(0, Math.min(h - 60, doc.y));
    var dw = Math.max(60, Math.min(w - dx, doc.w));
    var dh = Math.max(60, Math.min(h - dy, doc.h));

    var ctx = src.getContext('2d', { willReadFrequently: true });
    var px = ctx.getImageData(0, 0, w, h).data;
    var rowDensity = new Float32Array(h);
    var stepX = Math.max(1, Math.floor(dw / 120));
    var xScanStart = dx + Math.round(dw * 0.02);
    var xScanEnd = Math.min(w - 1, dx + dw - Math.round(dw * 0.02));
    for (var y = dy; y < dy + dh; y += 2) {
      var rowTrans = 0;
      var prevL = 255;
      for (var x = xScanStart; x < xScanEnd; x += stepX) {
        var idx = (y * w + x) * 4;
        var l = 0.299 * px[idx] + 0.587 * px[idx + 1] + 0.114 * px[idx + 2];
        if (Math.abs(l - prevL) > 20) rowTrans++;
        prevL = l;
      }
      rowDensity[y] = rowTrans;
      if (y + 1 < dy + dh) rowDensity[y + 1] = rowTrans;
    }

    var findBusyBand = function (yStartFrac, yEndFrac, minHeightFrac) {
      var y0 = dy + Math.floor(dh * yStartFrac);
      var y1 = Math.min(dy + dh - 1, dy + Math.ceil(dh * yEndFrac));
      var firstBusy = -1, lastBusy = -1;
      var maxD = 0;
      for (var yy = y0; yy <= y1; yy++) {
        if (rowDensity[yy] > maxD) maxD = rowDensity[yy];
      }
      var thr = Math.max(2, maxD * 0.2);
      for (var yy2 = y0; yy2 <= y1; yy2++) {
        if (rowDensity[yy2] >= thr) {
          if (firstBusy < 0) firstBusy = yy2;
          lastBusy = yy2;
        }
      }
      var pad = Math.round(dh * 0.045);
      var sy = firstBusy >= 0 ? Math.max(y0, firstBusy - pad) : y0;
      var ey = lastBusy >= 0 ? Math.min(y1, lastBusy + pad) : y1;
      if (ey - sy < dh * minHeightFrac) {
        sy = y0;
        ey = y1;
      }
      var transSum = 0;
      var busyRows = 0;
      for (var yt = sy; yt <= ey; yt += 2) {
        if (rowDensity[yt] >= 2) busyRows++;
        transSum += rowDensity[yt];
      }
      return {
        x: Math.max(0, dx + Math.round(dw * 0.015)),
        y: sy,
        rw: Math.max(40, Math.round(dw * 0.97)),
        rh: Math.max(36, ey - sy),
        hasText: busyRows >= 2 && transSum >= 6 && maxD >= 2
      };
    };

    var makeUpscaledCrop = function (box, scaleFactor) {
      var cw = Math.min(1800, Math.max(96, Math.round(box.rw * scaleFactor)));
      var ch = Math.min(1200, Math.max(64, Math.round(box.rh * scaleFactor)));
      var c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      var cctx = c.getContext('2d', { willReadFrequently: true });
      cctx.fillStyle = '#ffffff';
      cctx.fillRect(0, 0, cw, ch);
      cctx.imageSmoothingEnabled = true;
      cctx.imageSmoothingQuality = 'high';
      cctx.drawImage(src, box.x, box.y, box.rw, box.rh, 0, 0, cw, ch);
      return c;
    };

    var headerBox = findBusyBand(0.0, 0.44, 0.22);
    var tableBox = findBusyBand(0.28, 0.84, 0.24);
    var footerBox = findBusyBand(0.54, 1.0, 0.22);

    var candidates = [
      { label: 'header_code', box: headerBox, scale: 1.75 },
      { label: 'qty_table', box: tableBox, scale: 1.65 },
      { label: 'details_meta', box: footerBox, scale: 1.6 }
    ];
    var out = [];
    for (var ci = 0; ci < candidates.length; ci++) {
      var cand = candidates[ci];
      // استبعاد أي منطقة فارغة لا تحتوي نصًا أو أرقامًا كافية، حتى عندما تغطي الورقة أكثر من 90% من الإطار
      if (!cand.box.hasText) continue;
      out.push({ label: cand.label, canvas: makeUpscaledCrop(cand.box, cand.scale), box: cand.box, docBounds: doc });
    }
    return out;
  }

  async function preprocessImageForScan(file, mode) {
    var fallback = {
      applied: false,
      summaryText: '',
      operations: [],
      skewCorrectedDeg: 0,
      perspectiveCorrected: false,
      selectedBestVariant: 'original',
      statsBefore: null,
      statsAfter: null,
      variants: [],
      rois: [],
      metaForServer: { applied: false, mode: mode, reason: 'decode_skipped_or_unavailable' }
    };
    try {
      var maxDim = mode === 'permit' ? 1600 : 1280;
      var decoded = await decodeImageFileForPreprocess(file, maxDim);
      if (!decoded || !decoded.canvas) return fallback;

      var statsBefore = analyzeCanvasStats(decoded.canvas);
      var origScore = scoreVariantStats(statsBefore, mode);
      var operations = [];
      var variantsOut = [];
      var roisOut = [];
      var usedExtraBytes = 0;

      if (mode === 'permit') {
        var workingCanvas = decoded.canvas;
        var rotatedRightAngle = detectPermitRightAngleDeg(workingCanvas);
        if (rotatedRightAngle !== 0) {
          workingCanvas = rotateCanvasSafely(workingCanvas, rotatedRightAngle);
          operations.push('rotate_90_upright');
        }
        var perspectiveCorrected = false;
        var persp = tryCorrectDocumentPerspective(workingCanvas);
        if (persp && persp.perspectiveApplied && persp.canvas) {
          workingCanvas = persp.canvas;
          perspectiveCorrected = true;
          operations.push('perspective_warp');
        }
        var skewDeg = detectSkewAngleDeg(workingCanvas);
        if (Math.abs(skewDeg) >= 1.2) {
          workingCanvas = rotateCanvasSafely(workingCanvas, -skewDeg, 'rgb(248,248,248)');
          operations.push('deskew');
        }

        var enhanced = buildPermitEnhancedVariants(workingCanvas, statsBefore);
        operations.push('lighting_clahe', 'denoise_sharpen');

        var claheStats = analyzeCanvasStats(enhanced.claheCanvas);
        var claheScore = scoreVariantStats(claheStats, 'permit');
        var fClahe = await canvasToJpegFile(enhanced.claheCanvas, 'variant-permit-clahe.jpg', 0.9);
        if (fClahe && (usedExtraBytes + fClahe.size) <= MAX_MULTIPART_VARIANT_BUDGET) {
          variantsOut.push({ file: fClahe, label: 'deskew_clahe', score: claheScore });
          usedExtraBytes += fClahe.size;
        }

        var fInk = await canvasToJpegFile(enhanced.inkCanvas, 'variant-permit-ink.jpg', 0.88);
        if (fInk && (usedExtraBytes + fInk.size) <= MAX_MULTIPART_VARIANT_BUDGET) {
          variantsOut.push({ file: fInk, label: 'high_contrast_ink', score: claheScore });
          usedExtraBytes += fInk.size;
        }

        var roiCanvases = detectPermitTextRegions(workingCanvas, enhanced.claheCanvas);
        if (roiCanvases.length) operations.push('roi_crop_upscale');
        for (var rIdx = 0; rIdx < roiCanvases.length && roisOut.length < 3; rIdx++) {
          var roi = roiCanvases[rIdx];
          var rf = await canvasToJpegFile(roi.canvas, 'roi-' + roi.label + '.jpg', 0.88);
          if (rf && (usedExtraBytes + rf.size) <= MAX_MULTIPART_VARIANT_BUDGET) {
            roisOut.push({ file: rf, label: roi.label });
            usedExtraBytes += rf.size;
          }
        }

        var bestVar = claheScore >= origScore && variantsOut.length ? variantsOut[0].label : 'original';
        var opsAr = [];
        if (rotatedRightAngle !== 0) opsAr.push('تعديل اتجاه الورقة (90°)');
        if (perspectiveCorrected) opsAr.push('تعديل المنظور');
        if (Math.abs(skewDeg) >= 1.2) opsAr.push('تصحيح الميلان (' + Math.abs(skewDeg).toFixed(1) + '°)');
        opsAr.push('تحسين الإضاءة والتباين');
        if (roisOut.length) opsAr.push('قص وتكبير ' + roisOut.length + ' مناطق نص');
        if (variantsOut.length > 1) opsAr.push(variantsOut.length + ' نسخة مقارنة');

        return {
          applied: true,
          summaryText: opsAr.join(' • '),
          operations: operations,
          rotatedRightAngleDeg: rotatedRightAngle,
          skewCorrectedDeg: skewDeg,
          perspectiveCorrected: perspectiveCorrected,
          selectedBestVariant: bestVar,
          statsBefore: statsBefore,
          statsAfter: claheStats,
          variants: variantsOut,
          rois: roisOut,
          metaForServer: {
            applied: true,
            mode: 'permit',
            operations: operations,
            rotatedRightAngleDeg: rotatedRightAngle,
            skewCorrectedDeg: skewDeg,
            perspectiveCorrected: perspectiveCorrected,
            selectedBestVariant: bestVar,
            variantsCount: variantsOut.length,
            roisCount: roisOut.length,
            origSizePx: [decoded.origWidth, decoded.origHeight]
          }
        };
      }

      // وضع التعرف على الملابس: تحسين الإضاءة والحدة مع الحفاظ الصارم على الألوان الأصلية والتفاصيل دون قص
      var gSkew = detectSkewAngleDeg(decoded.canvas);
      var garmentBase = Math.abs(gSkew) >= 2.2 ? rotateCanvasSafely(decoded.canvas, -gSkew) : decoded.canvas;
      if (Math.abs(gSkew) >= 2.2) operations.push('deskew');

      var enhancedGarment = applyColorPreservingLuminanceEnhance(garmentBase, statsBefore, false);
      operations.push('color_safe_luminance', 'moderate_sharpen');
      var gStats = analyzeCanvasStats(enhancedGarment);
      var gScore = scoreVariantStats(gStats, 'garment');
      var fg1 = await canvasToJpegFile(enhancedGarment, 'variant-garment-balanced.jpg', 0.9);
      if (fg1 && (usedExtraBytes + fg1.size) <= MAX_MULTIPART_VARIANT_BUDGET) {
        variantsOut.push({ file: fg1, label: 'color_safe_balanced', score: gScore });
        usedExtraBytes += fg1.size;
      }

      // نسخة إضافية لإبراز تفاصيل الياقة والأزرار والخياطة في الصور المعتمة أو منخفضة التباين
      if (statsBefore.meanLuma < 96 || statsBefore.contrastSpan < 145) {
        var detailGarment = applyColorPreservingLuminanceEnhance(garmentBase, statsBefore, true);
        var fg2 = await canvasToJpegFile(detailGarment, 'variant-garment-detail.jpg', 0.88);
        if (fg2 && (usedExtraBytes + fg2.size) <= MAX_MULTIPART_VARIANT_BUDGET) {
          variantsOut.push({ file: fg2, label: 'color_safe_detail', score: gScore });
          usedExtraBytes += fg2.size;
          operations.push('detail_boost_variant');
        }
      }

      var gBest = gScore >= origScore && variantsOut.length ? variantsOut[0].label : 'original';
      var gOpsAr = ['معالجة تحفظ الألوان الأصلية', 'تحسين الإضاءة والتفاصيل'];
      if (Math.abs(gSkew) >= 2.0) gOpsAr.push('تعديل الميلان');
      if (variantsOut.length > 1) gOpsAr.push('نسخة تفصيلية إضافية');

      return {
        applied: true,
        summaryText: gOpsAr.join(' • '),
        operations: operations,
        skewCorrectedDeg: gSkew,
        perspectiveCorrected: false,
        selectedBestVariant: gBest,
        statsBefore: statsBefore,
        statsAfter: gStats,
        variants: variantsOut,
        rois: [],
        metaForServer: {
          applied: true,
          mode: 'garment',
          operations: operations,
          skewCorrectedDeg: gSkew,
          perspectiveCorrected: false,
          selectedBestVariant: gBest,
          variantsCount: variantsOut.length,
          roisCount: 0,
          origSizePx: [decoded.origWidth, decoded.origHeight]
        }
      };
    } catch (_) {
      return fallback;
    }
  }

  function waitRetryDelay(ms, signal, seq, epoch) {
    return new Promise(function (resolve) {
      clearRetryTimer();
      var done = false;
      var finish = function (ok) {
        if (done) return;
        done = true;
        clearRetryTimer();
        if (signal) {
          try { signal.removeEventListener('abort', onAbort); } catch (_) {}
        }
        resolve(ok);
      };
      var onAbort = function () { finish(false); };
      if (signal) {
        if (signal.aborted) { finish(false); return; }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      S_VIS.scanRetryTimer = setTimeout(function () {
        var alive = S_VIS.mounted && S_VIS.mountEpoch === epoch && S_VIS.scanSeq === seq && (!signal || !signal.aborted);
        finish(alive);
      }, ms);
    });
  }

  async function computeFileSha256Hex(file) {
    try {
      if (!file || typeof crypto === 'undefined' || !crypto.subtle || typeof crypto.subtle.digest !== 'function') {
        return null;
      }
      var buf = await file.arrayBuffer();
      var digest = await crypto.subtle.digest('SHA-256', buf);
      var arr = new Uint8Array(digest);
      var out = '';
      for (var i = 0; i < arr.length; i++) out += arr[i].toString(16).padStart(2, '0');
      return out;
    } catch (_) {
      return null;
    }
  }

  async function reportSuppressedFinalFailure(scanGroupId, mode, err, latencyMs, fileRef, signal) {
    try {
      if (!scanGroupId || (signal && signal.aborted)) return false;
      var sha = await computeFileSha256Hex(fileRef);
      await callVisionEdge({
        json: {
          action: 'record-scan-failure',
          scan_group_id: scanGroupId,
          mode: mode,
          error_code: (err && err.code) || 'scan_budget_exhausted',
          latency_ms: Math.max(0, Math.round(Number(latencyMs) || 0)),
          query_sha256: sha
        },
        signal: signal,
        timeoutMs: 1500
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  async function startScan() {
    if (!S_VIS.mounted || !isAllowedNow()) return;
    if (S_VIS.scanning) return;
    if (!S_VIS.selectedFile) {
      S_VIS.scanError = 'اختر صورة أو التقط صورة بالكاميرا أولًا قبل بدء الفحص.';
      renderResultPanel();
      return;
    }

    // إلغاء أي مؤقت أو فحص سابق فورًا ومنع ظهور نتائجه بعد بدء الفحص الجديد
    clearRetryTimer();
    abortChannel('scanAbort');
    clearSignedUrls();

    var ctrl = new AbortController();
    S_VIS.scanAbort = ctrl;
    var seq = ++S_VIS.scanSeq;
    var epoch = S_VIS.mountEpoch;
    var mode = S_VIS.mode;
    var action = mode === 'permit' ? 'scan-permit' : 'scan-garment';
    var fileRef = S_VIS.selectedFile;
    var fileName = (S_VIS.selectedMeta && S_VIS.selectedMeta.name) || 'scan.jpg';
    var scanGroupId = makeScanUuid();

    S_VIS.scanning = true;
    S_VIS.scanError = '';
    S_VIS.scanErrorStatus = 0;
    S_VIS.scanResult = null;
    S_VIS.scanAttempt = 0;
    S_VIS.scanMaxAttempts = SCAN_MAX_ATTEMPTS;
    S_VIS.scanRetryNote = '';
    S_VIS.scanRetryableFailure = false;
    S_VIS.scanPhase = 'preprocessing';
    S_VIS.scanStepText = mode === 'permit'
      ? 'جاري تحسين الإضاءة وتصحيح الميلان واقتصاص مناطق النص في إذن القص…'
      : 'جاري تحسين الإضاءة والوضوح مع الحفاظ الكامل على الألوان والتفاصيل…';

    renderScanControls();
    renderResultPanel();

    var bundle = null;
    var cache = S_VIS.preprocessedCache;
    if (cache && cache.fileRef === fileRef && cache.mode === mode && cache.bundle) {
      bundle = cache.bundle;
    } else {
      bundle = await preprocessImageForScan(fileRef, mode);
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.scanSeq || ctrl.signal.aborted) {
        if (S_VIS.scanAbort === ctrl) S_VIS.scanAbort = null;
        return;
      }
      S_VIS.preprocessedCache = { fileRef: fileRef, mode: mode, bundle: bundle };
      S_VIS.preprocessSummary = bundle;
      renderCapturePanel();
    }

    var startedAt = Date.now();
    var lastTransientErr = null;
    var lastAttemptMarkedFinal = false;
    var attemptsSent = 0;
    try {
      for (var attempt = 1; attempt <= SCAN_MAX_ATTEMPTS; attempt++) {
        if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.scanSeq || ctrl.signal.aborted) return;

        var backoffMs = SCAN_RETRY_BACKOFF_MS[attempt - 1] || 1300;
        var elapsedStart = Date.now() - startedAt;
        var remainingAtStart = SCAN_MAX_TOTAL_MS - elapsedStart;
        if (remainingAtStart < SCAN_MIN_ATTEMPT_BUDGET_MS) break;
        var attemptTimeoutMs = Math.min(SCAN_ATTEMPT_TIMEOUT_MS, remainingAtStart);
        var clientServerBudgetMs = Math.max(0, Math.min(SCAN_SERVER_MAX_BUDGET_MS, attemptTimeoutMs - SCAN_SERVER_MARGIN_MS));
        var wouldExceedAfterFail = (elapsedStart + backoffMs + SCAN_MIN_ATTEMPT_BUDGET_MS) >= SCAN_MAX_TOTAL_MS;
        var isFinalAttempt = (attempt >= SCAN_MAX_ATTEMPTS) || wouldExceedAfterFail;
        lastAttemptMarkedFinal = isFinalAttempt;
        attemptsSent = attempt;

        S_VIS.scanAttempt = attempt;
        S_VIS.scanPhase = attempt === 1 ? 'analyzing' : 'retrying';
        S_VIS.scanRetryNote = attempt > 1
          ? ('المحاولة ' + attempt + ' من ' + SCAN_MAX_ATTEMPTS + ' — تم الاحتفاظ بالصورة الأصلية وإعادة الإرسال تلقائيًا.')
          : '';
        S_VIS.scanStepText = attempt > 1
          ? ('جاري إعادة المحاولة (' + attempt + ' من ' + SCAN_MAX_ATTEMPTS + ')…')
          : (mode === 'permit'
            ? 'جاري قراءة إذن القص / التيكت ومطابقة البيانات عبر الموسمين (الصيفي والشتوي)…'
            : 'جاري تحليل قطعة الملابس ومقارنتها بموديلات الموسمين (الصيفي والشتوي)…');

        renderScanControls();
        renderResultPanel();

        var fd = new FormData();
        fd.append('action', action);
        fd.append('file', fileRef, fileName);
        fd.append('scan_group_id', scanGroupId);
        fd.append('attempt', String(attempt));
        fd.append('max_attempts', String(SCAN_MAX_ATTEMPTS));
        fd.append('final_attempt', isFinalAttempt ? '1' : '0');
        fd.append('client_budget_ms', String(clientServerBudgetMs));

        if (bundle && bundle.metaForServer) {
          try {
            fd.append('preprocess_meta', JSON.stringify(bundle.metaForServer));
          } catch (_) {}
        }
        if (bundle && Array.isArray(bundle.variants)) {
          for (var vi = 0; vi < bundle.variants.length && vi < 2; vi++) {
            var vItem = bundle.variants[vi];
            if (vItem && vItem.file) {
              fd.append('variant_' + vi, vItem.file, 'variant_' + vi + '.jpg');
              fd.append('variant_' + vi + '_label', String(vItem.label || ('variant_' + vi)));
            }
          }
        }
        if (bundle && Array.isArray(bundle.rois)) {
          for (var ri = 0; ri < bundle.rois.length && ri < 3; ri++) {
            var rItem = bundle.rois[ri];
            if (rItem && rItem.file) {
              fd.append('roi_' + ri, rItem.file, 'roi_' + ri + '.jpg');
              fd.append('roi_' + ri + '_label', String(rItem.label || ('roi_' + ri)));
            }
          }
        }

        try {
          var data = await callVisionEdge({
            formData: fd,
            signal: ctrl.signal,
            timeoutMs: attemptTimeoutMs
          });
          if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.scanSeq) return;
          if (!validateScanPayload(mode, data)) {
            var inv = new Error('استجابة خادم الفحص غير مكتملة أو غير متوافقة — لم يتم اعتماد النتيجة.');
            inv.status = 502;
            inv.code = 'invalid_response';
            throw inv;
          }

          // فرز المرشحين تنازليًا حسب درجة التطابق، مع فرض سقف 3 نتائج كحد أقصى في وضع الملابس
          var sortedMatches = data.matches.slice().sort(function (a, b) {
            return (Number(b && b.confidence) || 0) - (Number(a && a.confidence) || 0);
          });
          var normalized = Object.assign({}, data, {
            matches: mode === 'garment' ? sortedMatches.slice(0, 3) : sortedMatches
          });

          storeSignedUrls(data.signedUrls || {});
          S_VIS.scanResult = normalized;
          S_VIS.scanError = '';
          S_VIS.scanErrorStatus = 0;
          S_VIS.scanning = false;
          S_VIS.scanPhase = '';
          S_VIS.scanAttempt = 0;
          S_VIS.scanRetryNote = '';
          S_VIS.scanRetryableFailure = false;
          renderScanControls();
          renderResultPanel();
          loadHistory();
          return;
        } catch (e) {
          if (e && e.aborted) return;
          if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.scanSeq) return;

          lastTransientErr = e;
          var retryable = isRetryableScanFailure(e);
          var elapsedNow = Date.now() - startedAt;
          var canRetry = retryable && !isFinalAttempt && attempt < SCAN_MAX_ATTEMPTS && (elapsedNow + backoffMs + SCAN_MIN_ATTEMPT_BUDGET_MS) < SCAN_MAX_TOTAL_MS;
          if (!canRetry) {
            // إذا أوقفت الميزانية الكلية (75s) المحاولة التالية بعد محاولة سابقة قُمع تسجيلها (final_attempt=0)، نسجّل الفشل النهائي دون استدعاء Gemini
            var stoppedByBudgetWithoutFinalLog = retryable && !isFinalAttempt && attempt < SCAN_MAX_ATTEMPTS;
            S_VIS.scanning = false;
            S_VIS.scanResult = null;
            S_VIS.scanPhase = 'failed';
            S_VIS.scanRetryNote = '';
            S_VIS.scanRetryableFailure = retryable;
            S_VIS.scanError = (e && e.message) || 'تعذّر إتمام الفحص — أعد المحاولة.';
            S_VIS.scanErrorStatus = (e && e.status) || 0;
            renderScanControls();
            renderResultPanel();
            if (e && e.status === 403 && S_VIS.ctx && S_VIS.ctx.toast) {
              S_VIS.ctx.toast(S_VIS.scanError);
            }
            if (stoppedByBudgetWithoutFinalLog) {
              var recorded = await reportSuppressedFinalFailure(scanGroupId, mode, e, elapsedNow, fileRef, ctrl.signal);
              if (recorded && S_VIS.mounted && epoch === S_VIS.mountEpoch) {
                loadHistory();
              }
            }
            return;
          }

          S_VIS.scanPhase = 'retrying_wait';
          S_VIS.scanRetryNote = shortRetryCause(e) + ' — سيتم إعادة المحاولة تلقائيًا (' + (attempt + 1) + ' من ' + SCAN_MAX_ATTEMPTS + ') مع الاحتفاظ بالصورة.';
          S_VIS.scanStepText = 'تعذّر الاتصال مؤقتًا — إعادة المحاولة التلقائية (' + (attempt + 1) + ' من ' + SCAN_MAX_ATTEMPTS + ')…';
          renderResultPanel();

          var keepGoing = await waitRetryDelay(backoffMs, ctrl.signal, seq, epoch);
          if (!keepGoing) return;
        }
      }

      // في حال انقضت الميزانية الكلية أثناء انتظار backoff قبل بدء المحاولة التالية
      if (S_VIS.mounted && epoch === S_VIS.mountEpoch && seq === S_VIS.scanSeq && S_VIS.scanning) {
        var finalElapsed = Date.now() - startedAt;
        S_VIS.scanning = false;
        S_VIS.scanResult = null;
        S_VIS.scanPhase = 'failed';
        S_VIS.scanRetryNote = '';
        S_VIS.scanRetryableFailure = true;
        S_VIS.scanError = (lastTransientErr && lastTransientErr.message) || 'انتهت المهلة الإجمالية لمحاولات الفحص (75 ثانية) — أعد المحاولة.';
        S_VIS.scanErrorStatus = (lastTransientErr && lastTransientErr.status) || 504;
        renderScanControls();
        renderResultPanel();
        if (attemptsSent > 0 && !lastAttemptMarkedFinal) {
          var loggedAfterBreak = await reportSuppressedFinalFailure(scanGroupId, mode, lastTransientErr, finalElapsed, fileRef, ctrl.signal);
          if (loggedAfterBreak && S_VIS.mounted && epoch === S_VIS.mountEpoch) {
            loadHistory();
          }
        }
      }
    } finally {
      clearRetryTimer();
      if (S_VIS.scanAbort === ctrl) S_VIS.scanAbort = null;
    }
  }

  function cancelScan() {
    if (!S_VIS.scanning) return;
    S_VIS.scanSeq++;
    clearRetryTimer();
    abortChannel('scanAbort');
    S_VIS.scanning = false;
    S_VIS.scanStepText = '';
    S_VIS.scanPhase = '';
    S_VIS.scanAttempt = 0;
    S_VIS.scanRetryNote = '';
    S_VIS.scanRetryableFailure = false;
    renderScanControls();
    renderResultPanel();
  }

  function mergeUniqueRetryLists(existing, incoming, includeMax) {
    var map = {};
    var order = [];
    var addList = function (list) {
      if (!Array.isArray(list)) return;
      for (var i = 0; i < list.length; i++) {
        var row = list[i];
        var k = forceSlotKey(row);
        if (!k) continue;
        if (!map[k]) order.push(k);
        map[k] = row;
      }
    };
    addList(existing);
    addList(incoming);
    var out = [];
    for (var j = 0; j < order.length; j++) {
      out.push(map[order[j]]);
    }
    return sanitizeRetryItemList(out, includeMax);
  }

  function applyForceBatchToSession(data) {
    var sess = S_VIS.syncSession || emptyForceSession();
    var sucMap = {};
    for (var i = 0; i < sess.succeededKeys.length; i++) {
      sucMap[sess.succeededKeys[i]] = true;
    }

    var batchSucceededKeys = {};
    if (Array.isArray(data.succeededItems)) {
      for (var sIdx = 0; sIdx < data.succeededItems.length; sIdx++) {
        var sk = forceSlotKey(data.succeededItems[sIdx]);
        if (sk) {
          sucMap[sk] = true;
          batchSucceededKeys[sk] = true;
        }
      }
      sess.succeededKeys = Object.keys(sucMap);
    } else {
      sess.fallbackSucceededTotal = Number(sess.fallbackSucceededTotal || 0) + Number(data.indexed || 0);
    }

    var retryLimit = Math.max(1, Math.min(10, Math.floor(Number(data.retryLimit) || sess.retryLimit || FORCE_RETRY_LIMIT)));
    sess.retryLimit = retryLimit;

    if (Array.isArray(data.retryPending)) {
      sess.retryQueue = sanitizeRetryItemList(data.retryPending, false).filter(function (it) {
        return !batchSucceededKeys[forceSlotKey(it)];
      });
    } else if (Array.isArray(data.failed)) {
      sess.retryQueue = sanitizeRetryItemList(data.failed.filter(function (f) {
        return f && !f.exhausted && Number(f.attempts || 1) < retryLimit;
      }), false);
    } else {
      sess.retryQueue = [];
    }

    var retryMap = {};
    for (var rIdx = 0; rIdx < sess.retryQueue.length; rIdx++) {
      retryMap[forceSlotKey(sess.retryQueue[rIdx])] = true;
    }

    if (Array.isArray(data.permanentFailed)) {
      sess.permanentFailed = mergeUniqueRetryLists(sess.permanentFailed, data.permanentFailed, true).filter(function (it) {
        var k = forceSlotKey(it);
        return !batchSucceededKeys[k] && !retryMap[k];
      });
    } else {
      sess.permanentFailed = (sess.permanentFailed || []).filter(function (it) {
        var k = forceSlotKey(it);
        return !batchSucceededKeys[k] && !retryMap[k];
      });
    }

    if (typeof data.unprocessedRemaining === 'number') {
      sess.unprocessedRemaining = Math.max(0, Math.floor(data.unprocessedRemaining));
    } else {
      sess.unprocessedRemaining = Math.max(0, Math.floor(Number(data.remaining || 0)) - sess.retryQueue.length);
    }

    if (typeof data.catalogDone === 'boolean') {
      sess.catalogDone = data.catalogDone;
    } else {
      sess.catalogDone = !data.nextCursor && sess.unprocessedRemaining === 0;
    }

    sess.totalSlots = Math.max(sess.totalSlots || 0, Math.floor(Number(data.totalSlots || 0)));
    var cleanNext = sanitizeSyncCursor(data.nextCursor);
    sess.cursor = (!sess.catalogDone && cleanNext) ? cleanNext : null;
    sess.active = (sess.unprocessedRemaining + sess.retryQueue.length) > 0;
    sess.updatedAt = Date.now();

    var annotated = Object.assign({}, data, {
      __forceMode: true,
      retryLimit: retryLimit,
      unprocessedRemaining: sess.unprocessedRemaining,
      retryRemaining: sess.retryQueue.length,
      permanentFailedCount: sess.permanentFailed.length,
      remaining: sess.unprocessedRemaining + sess.retryQueue.length
    });
    sess.lastBatchResult = annotated;
    S_VIS.syncSession = sess;
    S_VIS.forceCursor = sess.cursor;
    saveForceSyncSession();
    return annotated;
  }

  async function runSyncIndex(force, opts) {
    if (!S_VIS.mounted || !isAllowedNow()) return false;
    if (!isAdminNow()) {
      if (S_VIS.ctx && S_VIS.ctx.toast) S_VIS.ctx.toast('الفهرسة متاحة لمدير النظام فقط');
      return false;
    }
    if (S_VIS.indexing) return false; // منع تكرار الطلب أثناء وجود طلب فهرسة جارٍ

    var forceFlag = Boolean(force);
    var continueExisting = Boolean(forceFlag && S_VIS.syncSession && S_VIS.syncSession.active);
    if (forceFlag && opts && opts.preserveSession) {
      continueExisting = true;
    }
    var reqSess = null;
    if (forceFlag) {
      if (continueExisting) {
        reqSess = S_VIS.syncSession;
      } else {
        reqSess = emptyForceSession();
        reqSess.active = true;
        S_VIS.syncSession = reqSess;
        S_VIS.forceCursor = null;
      }
    }

    abortChannel('indexAbort');
    var ctrl = new AbortController();
    S_VIS.indexAbort = ctrl;
    var seq = ++S_VIS.indexSeq;
    var epoch = S_VIS.mountEpoch;
    S_VIS.indexing = true;
    S_VIS.indexError = '';
    renderAdminPanel();

    try {
      var reqBody = { action: 'sync-index', limit: 8, force: forceFlag };
      if (forceFlag && reqSess) {
        if (reqSess.cursor) {
          reqBody.afterSeason = reqSess.cursor.afterSeason;
          reqBody.afterModelId = reqSess.cursor.afterModelId;
          reqBody.afterSlot = reqSess.cursor.afterSlot;
        }
        if (reqSess.catalogDone) {
          reqBody.catalogDone = true;
        }
        if (Array.isArray(reqSess.retryQueue) && reqSess.retryQueue.length > 0) {
          reqBody.retryItems = reqSess.retryQueue.map(function (it) {
            return {
              season: it.season,
              model_id: it.model_id,
              image_slot: it.image_slot,
              attempts: it.attempts
            };
          });
        }
      }
      var data = await callVisionEdge({
        json: reqBody,
        signal: ctrl.signal
      });
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.indexSeq) return false;
      if (typeof data.indexed !== 'number' || !Array.isArray(data.failed)) {
        throw new Error('استجابة الفهرسة غير صالحة.');
      }
      if (forceFlag) {
        S_VIS.indexResult = applyForceBatchToSession(data);
      } else {
        S_VIS.indexResult = data;
      }
      S_VIS.indexError = '';
      S_VIS.indexing = false;
      renderAdminPanel();
      loadStatus();
      return true;
    } catch (e) {
      if (e && e.aborted) return false;
      if (!S_VIS.mounted || epoch !== S_VIS.mountEpoch || seq !== S_VIS.indexSeq) return false;
      S_VIS.indexing = false;
      S_VIS.indexError = (e && e.message) || 'تعذّر تنفيذ الفهرسة البصرية.';
      if (forceFlag) {
        // الحفاظ على آخر مؤشر وقائمة إعادة المحاولة عند فشل الدفعة لتسهيل المتابعة لاحقًا
        if (S_VIS.syncSession) {
          S_VIS.syncSession.active = Boolean(
            S_VIS.syncSession.cursor ||
            S_VIS.syncSession.catalogDone ||
            (S_VIS.syncSession.retryQueue && S_VIS.syncSession.retryQueue.length) ||
            Number(S_VIS.syncSession.unprocessedRemaining || 0) > 0
          );
        }
        saveForceSyncSession();
      }
      renderAdminPanel();
      return false;
    } finally {
      if (S_VIS.indexAbort === ctrl) S_VIS.indexAbort = null;
    }
  }

  function retryPermanentFailedSync() {
    if (!S_VIS.mounted || !isAllowedNow() || !isAdminNow() || S_VIS.indexing) return false;
    var sess = S_VIS.syncSession;
    if (!sess || !Array.isArray(sess.permanentFailed) || !sess.permanentFailed.length) return false;

    var resetItems = sess.permanentFailed.map(function (it) {
      return {
        season: it.season,
        model_id: it.model_id,
        image_slot: it.image_slot,
        attempts: 0,
        error: it.error || 'manual_retry'
      };
    });
    sess.retryQueue = mergeUniqueRetryLists(sess.retryQueue, resetItems, false);
    sess.permanentFailed = [];
    if (!sess.cursor && Number(sess.unprocessedRemaining || 0) === 0) {
      sess.catalogDone = true;
    }
    sess.active = true;
    sess.updatedAt = Date.now();
    S_VIS.syncSession = sess;
    S_VIS.forceCursor = sess.cursor;
    saveForceSyncSession();
    return runSyncIndex(true, { preserveSession: true });
  }

  function switchMode(nextMode, autoStartScan) {
    if (nextMode !== 'garment' && nextMode !== 'permit') return;
    if (S_VIS.mode === nextMode) return;
    // إلغاء أي فحص جارٍ ومسح نتائج الوضع السابق مع الاحتفاظ بالصورة المرفوعة
    S_VIS.scanSeq++;
    clearRetryTimer();
    abortChannel('scanAbort');
    clearSignedUrls();
    S_VIS.mode = nextMode;
    S_VIS.scanning = false;
    S_VIS.scanPhase = '';
    S_VIS.scanAttempt = 0;
    S_VIS.scanRetryNote = '';
    S_VIS.scanRetryableFailure = false;
    S_VIS.scanResult = null;
    S_VIS.scanError = '';
    S_VIS.scanErrorStatus = 0;
    S_VIS.preprocessedCache = null;
    S_VIS.preprocessSummary = null;
    renderModeButtons();
    renderCapturePanel();
    renderScanControls();
    renderResultPanel();
    if (autoStartScan && S_VIS.selectedFile) {
      startScan();
    }
  }

  // ---------------- العرض الجزئي الآمن (لا يدمر بث الفيديو الحي) ----------------
  function renderPreviewBanner() {
    var c = S_VIS.ctx;
    if (!c || !c.S || !c.S.prev) return '';
    return '<div class="hub-pvbar">' +
      '<span>👁 وضع المعاينة: أنت ترى النظام الآن كما يراه <b dir="ltr">' + esc(c.S.pvName || '') + '</b></span>' +
      '<button type="button" class="b" data-hub="end-prev">إنهاء المعاينة والعودة للمالك</button>' +
    '</div>';
  }

  function renderShell() {
    var el = S_VIS.rootEl;
    var c = S_VIS.ctx;
    if (!el || !c) return;
    var S = c.S;
    var roleText = (c.roleTxt && c.roleTxt[S.role]) || S.role || '';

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
          '<span class="hub-user-chip" style="background:rgba(16,185,129,0.14);color:#d1fae5">' +
            '<span class="hub-email" dir="ltr">' + esc(S.who || '') + '</span>' +
            '<span class="badge ' + esc(S.role || 'v') + '">' + esc(roleText) + '</span>' +
          '</span>' +
          '<button type="button" class="vs-btn" data-hub="home">⌂ الرئيسية</button>' +
          '<button type="button" class="vs-btn vs-btn--out" data-hub="logout">تسجيل الخروج</button>' +
        '</div>' +
      '</div>' +
      '<div id="vs-preview-banner">' + renderPreviewBanner() + '</div>' +
      '<div class="vs-body">' +
        '<section class="vs-hero" aria-label="رأس نظام VISION SCAN">' +
          '<div class="vs-hero-main">' +
            '<h1>فحص والتعرف على الموديلات</h1>' +
            '<p>التقط صورة بالكاميرا أو ارفع صورة من جهازك للتعرف على قطعة الملابس أو قراءة إذن القص والتيـكت عبر جميع المواسم (الصيفي والشتوي).</p>' +
          '</div>' +
          '<div id="vs-status-slot" class="vs-status-pills"></div>' +
        '</section>' +

        '<section id="vs-modes-slot" class="vs-modes" role="tablist" aria-label="اختيار وضع الفحص"></section>' +

        '<div class="vs-workspace">' +
          '<section class="vs-panel" aria-label="التصوير ورفع الصورة">' +
            '<div class="vs-panel-head">' +
              '<h2>التصوير أو رفع الصورة</h2>' +
              '<span class="vs-panel-sub">JPEG / PNG / WebP — الحد الأقصى 5 MiB</span>' +
            '</div>' +
            '<input id="vs-file-input" class="vs-file-input" type="file" accept="image/jpeg,image/png,image/webp" aria-label="اختيار صورة من الجهاز">' +
            '<div id="vs-capture-slot"></div>' +
            '<div id="vs-scan-controls"></div>' +
          '</section>' +

          '<section class="vs-panel" aria-label="نتائج الفحص" id="vs-result-slot"></section>' +
        '</div>' +

        '<section id="vs-admin-slot"></section>' +
        '<section class="vs-panel" aria-label="سجل الفحوصات" id="vs-history-slot"></section>' +
      '</div>' +
      '<div id="vs-lightbox-slot"></div>';

    renderStatusStrip();
    renderModeButtons();
    renderCapturePanel();
    renderScanControls();
    renderResultPanel();
    renderAdminPanel();
    renderHistoryPanel();
    renderLightbox();
  }

  function renderStatusStrip() {
    if (!S_VIS.rootEl) return;
    var slot = S_VIS.rootEl.querySelector('#vs-status-slot');
    if (!slot) return;

    var pills = ['<span class="vs-pill vs-pill--info">🔍 جميع المواسم (الصيفي والشتوي)</span>'];
    if (S_VIS.statusLoading) {
      pills.push('<span class="vs-pill">⏳ جاري التحقق من حالة المحرك…</span>');
    } else if (S_VIS.statusData) {
      if (S_VIS.statusData.ready) {
        pills.push('<span class="vs-pill vs-pill--ok">✔ محرك Gemini جاهز</span>');
      } else {
        pills.push('<span class="vs-pill vs-pill--warn">⚠ محرك Gemini غير مفعّل بعد على الخادم</span>');
      }
      var cat = S_VIS.statusData.catalog || {};
      if (typeof cat.totalSlots === 'number') {
        pills.push('<span class="vs-pill">🗂 الكتالوج: ' + esc(cat.indexedSlots || 0) + ' / ' + esc(cat.totalSlots) + ' مفهرس</span>');
      }
    } else if (S_VIS.statusError) {
      pills.push('<span class="vs-pill vs-pill--warn" title="' + esc(S_VIS.statusError) + '">⚠ حالة الخادم غير متاحة حاليًا</span>');
    }
    slot.innerHTML = pills.join('');
  }

  function renderModeButtons() {
    if (!S_VIS.rootEl) return;
    var slot = S_VIS.rootEl.querySelector('#vs-modes-slot');
    if (!slot) return;
    var isGarment = S_VIS.mode === 'garment';
    var isPermit = S_VIS.mode === 'permit';

    slot.innerHTML =
      '<button type="button" role="tab" aria-selected="' + (isGarment ? 'true' : 'false') + '" class="vs-mode-btn' + (isGarment ? ' is-active' : '') + '" data-vs="mode" data-mode="garment">' +
        '<span class="vs-mode-ico" aria-hidden="true">👕</span>' +
        '<span class="vs-mode-txt">' +
          '<strong>التعرف على قطعة ملابس</strong>' +
          '<span>مطابقة بصرية مع صور الموديلات في الصيفي والشتوي وعرض نسبة الثقة وسبب التطابق.</span>' +
        '</span>' +
      '</button>' +
      '<button type="button" role="tab" aria-selected="' + (isPermit ? 'true' : 'false') + '" class="vs-mode-btn' + (isPermit ? ' is-active' : '') + '" data-vs="mode" data-mode="permit">' +
        '<span class="vs-mode-ico" aria-hidden="true">📄</span>' +
        '<span class="vs-mode-txt">' +
          '<strong>قراءة إذن القص / التيكت</strong>' +
          '<span>استخراج رقم الموديل والبيانات وكشف الحقول غير الواضحة والتعارضات مع قاعدة سيليو.</span>' +
        '</span>' +
      '</button>';
  }

  function renderCapturePanel() {
    if (!S_VIS.rootEl) return;
    var slot = S_VIS.rootEl.querySelector('#vs-capture-slot');
    if (!slot) return;

    var camAvail = hasCameraApi();
    S_VIS.cameraSupported = camAvail;
    var facingLabel = S_VIS.facingMode === 'environment' ? 'الخلفية' : 'الأمامية';
    var nextFacingLabel = S_VIS.facingMode === 'environment' ? 'الأمامية' : 'الخلفية';
    var alerts = '';

    if (S_VIS.cameraError) {
      alerts += '<div class="vs-alert vs-alert--bad" role="alert" data-vs-cam-error="1"><strong>تعذّر تشغيل الكاميرا</strong><span>' + esc(S_VIS.cameraError) + '</span></div>';
    }
    if (S_VIS.captureError) {
      alerts += '<div class="vs-alert vs-alert--bad" role="alert" data-vs-file-error="1"><strong>مشكلة في الصورة المختارة</strong><span>' + esc(S_VIS.captureError) + '</span></div>';
    }
    if (!camAvail && !S_VIS.cameraError) {
      alerts += '<div class="vs-alert vs-alert--info" data-vs-cam-unavailable="1"><span>الكاميرا غير متوفرة في هذا المتصفح — يمكنك رفع صورة من الجهاز مباشرة.</span></div>';
    }

    var stageHtml = '';
    var hasMedia = S_VIS.cameraActive || Boolean(S_VIS.previewUrl);

    if (S_VIS.cameraActive) {
      stageHtml =
        '<div class="vs-video-wrap">' +
          '<video id="vs-video" class="vs-video" autoplay playsinline muted></video>' +
          '<div class="vs-btn-row">' +
            '<button type="button" class="vs-btn vs-btn--primary" data-vs="cam-capture">📸 التقاط صورة</button>' +
            '<button type="button" class="vs-btn vs-btn--ghost" data-vs="cam-switch">🔄 تبديل إلى ' + esc(nextFacingLabel) + '</button>' +
            '<button type="button" class="vs-btn vs-btn--out" data-vs="cam-stop">✕ إيقاف الكاميرا</button>' +
          '</div>' +
        '</div>';
    } else if (S_VIS.previewUrl && S_VIS.selectedMeta) {
      var optBadgeHtml = (S_VIS.preprocessSummary && S_VIS.preprocessSummary.applied && S_VIS.preprocessSummary.summaryText)
        ? '<div class="vs-preview-opt" data-vs-preprocess-summary="1"><span>✨ تحسين تلقائي للوضوح: ' + esc(S_VIS.preprocessSummary.summaryText) + '</span></div>'
        : '';
      stageHtml =
        '<div class="vs-preview-wrap" data-vs-preview="1">' +
          '<img class="vs-preview-img" src="' + esc(S_VIS.previewUrl) + '" alt="معاينة الصورة قبل الفحص">' +
          '<div class="vs-preview-meta">' +
            '<span class="vs-preview-name" title="' + esc(S_VIS.selectedMeta.name) + '">' + esc(S_VIS.selectedMeta.name) + '</span>' +
            '<span>' + esc(S_VIS.selectedMeta.label) + ' • ' + esc(fmtBytes(S_VIS.selectedMeta.size)) + ' • ' +
              (S_VIS.selectedMeta.source === 'camera' ? 'ملتقطة بالكاميرا' : 'مرفوعة من الجهاز') +
            '</span>' +
          '</div>' +
          optBadgeHtml +
          '<div class="vs-btn-row">' +
            '<button type="button" class="vs-btn" data-vs="pick-file">🖼 استبدال الصورة</button>' +
            (camAvail ? '<button type="button" class="vs-btn vs-btn--ghost" data-vs="cam-start">📷 إعادة التصوير بالكاميرا</button>' : '') +
            '<button type="button" class="vs-btn vs-btn--out" data-vs="clear-image">🗑 إزالة الصورة</button>' +
          '</div>' +
        '</div>';
    } else {
      stageHtml =
        '<div class="vs-empty-capture">' +
          '<div class="vs-empty-ico" aria-hidden="true">📷</div>' +
          '<strong>' + (S_VIS.cameraBusy ? 'جاري طلب إذن تشغيل الكاميرا…' : 'لم يتم اختيار صورة بعد') + '</strong>' +
          '<span>شغّل الكاميرا (' + esc(facingLabel) + ') لالتقاط صورة واضحة، أو ارفع صورة من الجهاز. لن يبدأ الفحص إلا بعد المعاينة وضغط زر «بدء الفحص».</span>' +
        '</div>';
    }

    var toolbarHtml =
      '<div class="vs-btn-row">' +
        '<button type="button" class="vs-btn" data-vs="cam-start"' + ((!camAvail || S_VIS.cameraBusy || S_VIS.cameraActive) ? ' disabled' : '') + '>' +
          (S_VIS.cameraBusy ? '⏳ جاري التشغيل…' : '📷 تشغيل الكاميرا') +
        '</button>' +
        (camAvail && !S_VIS.cameraActive
          ? '<button type="button" class="vs-btn vs-btn--ghost" data-vs="cam-switch" title="تبديل الكاميرا الخلفية والأمامية">🔄 الكاميرا: ' + esc(facingLabel) + '</button>'
          : '') +
        '<button type="button" class="vs-btn" data-vs="pick-file">📁 رفع صورة من الجهاز</button>' +
      '</div>';

    slot.innerHTML =
      toolbarHtml +
      '<div class="vs-capture-box' + (hasMedia ? ' has-media' : '') + '" style="margin-top:10px">' + stageHtml + '</div>' +
      (alerts ? '<div style="margin-top:10px;display:flex;flex-direction:column;gap:8px">' + alerts + '</div>' : '');

    // إعادة ربط stream بالفيديو عند التحديث إن كانت الكاميرا مفعّلة
    if (S_VIS.cameraActive && S_VIS.stream) {
      var vid = slot.querySelector('#vs-video');
      if (vid && vid.srcObject !== S_VIS.stream) {
        vid.srcObject = S_VIS.stream;
        if (typeof vid.play === 'function') {
          try { vid.play().catch(function () {}); } catch (_) {}
        }
      }
    }
  }

  function renderScanControls() {
    if (!S_VIS.rootEl) return;
    var slot = S_VIS.rootEl.querySelector('#vs-scan-controls');
    if (!slot) return;
    var readyToScan = Boolean(S_VIS.selectedFile) && !S_VIS.scanning;
    var ctaText = S_VIS.mode === 'permit' ? '🔍 بدء الفحص — قراءة إذن القص / التيكت' : '🔍 بدء الفحص — التعرف على قطعة الملابس';

    slot.innerHTML =
      '<div class="vs-btn-row">' +
        '<button type="button" class="vs-btn vs-btn--primary vs-btn--lg" data-vs="start-scan"' + (readyToScan ? '' : ' disabled') + '>' +
          (S_VIS.scanning ? '⏳ جاري الفحص…' : ctaText) +
        '</button>' +
        (S_VIS.scanning
          ? '<button type="button" class="vs-btn vs-btn--out" style="width:100%;justify-content:center" data-vs="cancel-scan">إلغاء الفحص الحالي</button>'
          : '') +
      '</div>';
  }

  function renderSignedImageTiles(images) {
    if (!images || typeof images !== 'object') return '';
    var slots = [
      { key: 'main', label: 'صورة الموديل' },
      { key: 'top', label: 'صورة الجزء العلوي' },
      { key: 'bottom', label: 'صورة الجزء السفلي' },
      { key: 'permit', label: 'صورة إذن الموديل' }
    ];
    var tiles = [];
    var hasExpired = false;

    slots.forEach(function (sl) {
      var path = images[sl.key];
      if (!path) return;
      var freshUrl = getFreshSignedUrl(path);
      if (freshUrl) {
        tiles.push(
          '<div class="vs-img-tile" data-vs-img-slot="' + esc(sl.key) + '">' +
            '<button type="button" data-vs="open-img" data-path="' + esc(path) + '" data-label="' + esc(sl.label) + '" title="تكبير ' + esc(sl.label) + '">' +
              '<img src="' + esc(freshUrl) + '" alt="' + esc(sl.label) + '" loading="lazy">' +
            '</button>' +
            '<div class="vs-img-cap">' + esc(sl.label) + '</div>' +
          '</div>'
        );
      } else {
        hasExpired = true;
        tiles.push(
          '<div class="vs-img-tile" data-vs-img-slot="' + esc(sl.key) + '" data-vs-img-expired="1">' +
            '<div class="vs-img-expired">' +
              (S_VIS.signedExpiredNotice ? 'انتهت صلاحية رابط الصورة المؤقت' : 'رابط الصورة غير متاح حاليًا') +
            '</div>' +
            '<div class="vs-img-cap">' + esc(sl.label) + '</div>' +
          '</div>'
        );
      }
    });

    if (!tiles.length) return '';
    var out = '<div class="vs-img-grid">' + tiles.join('') + '</div>';
    if (hasExpired && S_VIS.signedExpiredNotice) {
      out += '<div style="margin-top:6px"><button type="button" class="vs-btn vs-btn--ghost" data-vs="refresh-urls"' +
        (S_VIS.refreshingUrls ? ' disabled' : '') + '>' +
        (S_VIS.refreshingUrls ? '⏳ جاري تحديث الروابط…' : '🔄 تحديث روابط الصور المؤقتة') +
      '</button></div>';
    }
    return out;
  }

  function renderMatchCard(m, idx, isTopConfident, isPermitMode) {
    var pct = Math.round((Number(m.confidence) || 0) * 100);
    var hasConf = Array.isArray(m.conflicts) && m.conflicts.length > 0;
    var confCls = hasConf ? 'is-bad' : pct < 65 ? 'is-low' : '';
    var cardCls = 'vs-match-card' + (idx === 0 && isTopConfident ? ' is-top' : '') + (hasConf ? ' has-conflict' : '');
    var matchTypeTxt = m.matchType === 'exact_code'
      ? 'تطابق حرفي لرقم الموديل'
      : m.matchType === 'partial_code'
        ? 'تطابق جزئي لرقم الموديل'
        : '';

    var isPermitRef = !isPermitMode && (
      m.matchedViaPermit === true ||
      m.referenceSlot === 'permit' ||
      (m.images && !m.images.main && !m.images.top && !m.images.bottom && Boolean(m.images.permit))
    );

    var pills =
      '<span class="vs-pill vs-pill--info">' + ((Array.isArray(m.seasons) && m.seasons.length ? m.seasons : [m.season]).map(function (sn) {
        return (sn === 'winter' ? '❄️ ' : '☀️ ') + esc(seasonLabel(sn));
      }).join(' + ')) + '</span>' +
      '<span class="vs-pill">' + (m.done ? '✔ مكتمل' : '✂ قيد الإنتاج') + '</span>' +
      (matchTypeTxt ? '<span class="vs-pill">' + esc(matchTypeTxt) + '</span>' : '') +
      (isPermitRef ? '<span class="vs-pill vs-pill--warn" data-vs-permit-ref-badge="1">📄 مطابقة عبر صورة إذن القص</span>' : '');

    var permitRefNoteHtml = isPermitRef
      ? '<div class="vs-alert vs-alert--info" data-vs-permit-ref-note="1"><span>اعتمدت هذه المطابقة على صورة إذن القص لعدم توفر صورة ملابس أصلية لهذا الموديل — لا تُعد صورة الإذن بديلًا مطابقًا لصورة الملابس الأصلية، يرجى مراجعة التفاصيل قبل الاعتماد.</span></div>'
      : '';

    var details = [m.model_type || '', m.fabric ? ('الخامة: ' + m.fabric) : '', m.model_kind ? kindLabel(m.model_kind) : '']
      .filter(Boolean)
      .join(' • ');

    var diffHtml = Array.isArray(m.differences) && m.differences.length
      ? '<div class="vs-alert vs-alert--warn"><strong>فروق ملحوظة:</strong><ul class="vs-diff-list">' +
          m.differences.map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') +
        '</ul></div>'
      : (!isPermitMode
          ? '<div class="vs-panel-sub" data-vs-no-diff="1">الاختلافات الملحوظة: لا توجد فروق بصرية جوهرية ملحوظة.</div>'
          : '');

    var conflictHtml = hasConf
      ? '<div class="vs-alert vs-alert--bad" data-vs-conflict="1"><strong>⚠ تعارضات مكتشفة مع قاعدة سيليو:</strong><ul class="vs-conflict-list">' +
          m.conflicts.map(function (cf) { return '<li>' + esc(cf) + '</li>'; }).join('') +
        '</ul></div>'
      : '';

    var imgsHtml = renderSignedImageTiles(m.images);

    return '<article class="' + cardCls + '" data-vs-match-code="' + esc(m.model_code) + '" data-vs-match-season="' + esc(m.season) + '">' +
      '<div class="vs-match-head">' +
        '<div class="vs-match-title">' +
          '<div class="vs-match-code">' +
            (idx === 0 && isTopConfident ? '✔ ' : ('#' + (idx + 1) + ' ')) +
            'موديل ' + esc(m.model_code || '—') +
          '</div>' +
          (details ? '<div class="vs-match-sub">' + esc(details) + '</div>' : '') +
          '<div class="vs-status-pills" style="margin-top:4px">' + pills + '</div>' +
        '</div>' +
        '<div class="vs-conf-box">' +
          '<span class="vs-conf-val ' + confCls + '">الثقة: ' + esc(pct) + '%</span>' +
          '<div class="vs-conf-bar"><div class="vs-conf-fill ' + confCls + '" style="width:' + Math.max(2, Math.min(100, pct)) + '%"></div></div>' +
          (!isPermitMode ? '<span class="vs-conf-note">تقدير تطابق بصري (غير معاير إحصائيًا)</span>' : '') +
        '</div>' +
      '</div>' +
      (m.reason ? '<p class="vs-reason"><strong>سبب التطابق:</strong> ' + esc(m.reason) + '</p>' : '') +
      permitRefNoteHtml +
      conflictHtml +
      diffHtml +
      imgsHtml +
      (isPermitMode && !imgsHtml ? '<div class="vs-panel-sub">لا توجد صور مسجلة لهذا الموديل.</div>' : '') +
    '</article>';
  }

  // دمج نفس التصميم عبر الموسمين في نتيجة واحدة تحمل الموسمين (الأفضل أولًا)
  function currentSeasonKey() {
    try {
      var v = localStorage.getItem('silio-season');
      if (v === 'summer' || v === 'winter') return v;
    } catch (e) { }
    var d = (document.body && document.body.dataset) ? document.body.dataset.season : '';
    return (d === 'summer' || d === 'winter') ? d : '';
  }

  function groupMatchesByDesign(list) {
    var cur = currentSeasonKey();
    var out = [];
    var byKey = {};
    (Array.isArray(list) ? list : []).forEach(function (m) {
      if (!m) return;
      var code = String(m.model_code == null ? '' : m.model_code).replace(/[^0-9A-Za-z\u0600-\u06FF]/g, '');
      var key = code || ('id:' + (m.model_id || ''));
      if (!byKey[key]) { byKey[key] = { rows: [], seasons: [] }; out.push(byKey[key]); }
      var g = byKey[key];
      g.rows.push(m);
      if (m.season && g.seasons.indexOf(m.season) === -1) g.seasons.push(m.season);
    });
    return out.map(function (g) {
      var best = null;
      g.rows.forEach(function (r) {
        if (!best) { best = r; return; }
        var rCur = Boolean(cur && r.season === cur);
        var bCur = Boolean(cur && best.season === cur);
        if (rCur && !bCur) { best = r; return; }
        if (rCur === bCur && (Number(r.confidence) || 0) > (Number(best.confidence) || 0)) best = r;
      });
      var seasons = g.seasons.slice();
      if (cur && seasons.indexOf(cur) > 0) { seasons.splice(seasons.indexOf(cur), 1); seasons.unshift(cur); }
      best.seasons = seasons.length ? seasons : [best.season];
      return best;
    });
  }

  function renderGarmentResult(res) {
    var matches = groupMatchesByDesign(res.matches).slice(0, 3);
    var thresholdPct = Math.round((Number(res.threshold) || 0.65) * 100);
    var bannerHtml = '';

    if (res.wrongModeDetected === 'permit_in_garment_mode') {
      bannerHtml =
        '<div class="vs-alert vs-alert--warn" data-vs-verdict="wrong-mode" data-vs-wrong-mode="permit_in_garment_mode">' +
          '<strong>⚠ هذه الصورة تبدو إذن قص / تيكت ورقية وليست صورة قطعة ملابس</strong>' +
          '<span>' + esc(res.message || 'تم رفع صورة إذن قص في وضع «التعرف على قطعة الملابس». حوّل الوضع لقراءة الإذن مباشرة دون إعادة رفع الصورة.') + '</span>' +
          '<div class="vs-btn-row" style="margin-top:8px">' +
            '<button type="button" class="vs-btn vs-btn--primary" data-vs="switch-mode-keep-image" data-mode="permit">📄 التبديل إلى «قراءة إذن القص» والفحص الآن</button>' +
          '</div>' +
        '</div>';
    } else if (res.confident && res.status === 'matched' && matches.length > 0) {
      bannerHtml =
        '<div class="vs-alert vs-alert--ok" data-vs-verdict="confident">' +
          '<strong>✔ تم التعرف على الموديل بثقة كافية</strong>' +
          '<span>' + esc(res.message || ('تم التعرف على الموديل ' + matches[0].model_code)) + '</span>' +
        '</div>';
    } else {
      bannerHtml =
        '<div class="vs-alert vs-alert--warn" data-vs-verdict="uncertain">' +
          '<strong>⚠ لم يتم التعرف بثقة كافية (العتبة المطلوبة ' + esc(thresholdPct) + '%)</strong>' +
          '<span>' + esc(res.message || 'لم يتم التعرف بثقة كافية') +
            (matches.length > 0
              ? ' — النتائج المعروضة أدناه مجرد احتمالات مرجّحة للمراجعة فقط وليست نتيجة مؤكدة.'
              : ' — لم يُعثر على موديل مطابق في الكتالوج المفهرس عبر الموسمين.') +
          '</span>' +
        '</div>';
    }

    var confidenceNoteHtml =
      '<div class="vs-panel-sub" data-vs-confidence-note="1" style="margin-top:4px">' +
        esc(res.confidenceNote || 'ملاحظة: النسبة المعروضة تقدير تطابق بصري استرشادي للمراجعة، وليست احتمالًا إحصائيًا مؤكدًا أو معايرًا علميًا.') +
      '</div>';

    var ext = res.extracted || {};
    var extChips = [];
    if (ext.garment_type) extChips.push('<span class="vs-pill">النوع الملحوظ: ' + esc(ext.garment_type) + '</span>');
    if (ext.collar_type) extChips.push('<span class="vs-pill">الياقة: ' + esc(ext.collar_type) + '</span>');
    if (ext.sleeve_type) extChips.push('<span class="vs-pill">الأكمام: ' + esc(ext.sleeve_type) + '</span>');
    if (ext.pattern) extChips.push('<span class="vs-pill">النقشة: ' + esc(ext.pattern) + '</span>');
    if (ext.stripe_direction) extChips.push('<span class="vs-pill">اتجاه الخطوط: ' + esc(ext.stripe_direction) + '</span>');
    if (ext.cut_style) extChips.push('<span class="vs-pill">القصّة: ' + esc(ext.cut_style) + '</span>');
    if (Array.isArray(ext.colors) && ext.colors.length) extChips.push('<span class="vs-pill">الألوان: ' + esc(ext.colors.join('، ')) + '</span>');
    if (ext.visible_code) extChips.push('<span class="vs-pill vs-pill--info">كود ظاهر: ' + esc(ext.visible_code) + '</span>');
    if (res.preprocessing && res.preprocessing.applied) {
      extChips.push('<span class="vs-pill vs-pill--ok">✨ حُفظت الألوان الأصلية مع تحسين الإضاءة (' + esc((res.preprocessing.variantsCount || 0) + 1) + ' نسخة)</span>');
    }

    var listTitle = res.confident
      ? '<h3 class="vs-section-title">أفضل النتائج المطابقة مرتبة حسب درجة التطابق (' + matches.length + ' — بحد أقصى 3)</h3>'
      : '<h3 class="vs-section-title">المرشحون المقترحون للمراجعة فقط — غير مؤكّدين (' + matches.length + ')</h3>';

    var listHtml = matches.length
      ? '<div class="vs-match-list">' +
          matches.map(function (m, i) { return renderMatchCard(m, i, Boolean(res.confident), false); }).join('') +
        '</div>'
      : '<div class="vs-result-empty">لا توجد موديلات مرشحة مطابقة في الكتالوج الحالي. تأكد من وضوح الصورة ومن فهرسة صور الموديلات.</div>';

    return bannerHtml +
      confidenceNoteHtml +
      (extChips.length ? '<div class="vs-status-pills">' + extChips.join('') + '</div>' : '') +
      listTitle +
      listHtml;
  }

  function renderPermitResult(res) {
    var ext = res.extracted || {};
    var matches = Array.isArray(res.matches) ? res.matches : [];
    var uncertain = Array.isArray(res.uncertainFields) ? res.uncertainFields : [];
    var unreadable = Array.isArray(res.unreadableNotes) ? res.unreadableNotes : [];
    var uncertainRegions = Array.isArray(res.uncertainRegions) ? res.uncertainRegions : [];
    var retakeGuidance = typeof res.retakeGuidance === 'string' ? res.retakeGuidance : '';
    var alerts = [];

    if (res.wrongModeDetected === 'garment_in_permit_mode') {
      alerts.push(
        '<div class="vs-alert vs-alert--warn" data-vs-verdict="wrong-mode" data-vs-wrong-mode="garment_in_permit_mode">' +
          '<strong>⚠ هذه الصورة لقطعة ملابس وليست صورة إذن قص / تيكت</strong>' +
          '<span>' + esc(res.message || 'تم رفع صورة قطعة ملابس في وضع «قراءة إذن القص». بدّل الوضع إلى «التعرف على قطعة الملابس» لفحصها فورًا دون إعادة الرفع.') + '</span>' +
          '<div class="vs-btn-row" style="margin-top:8px">' +
            '<button type="button" class="vs-btn vs-btn--primary" data-vs="switch-mode-keep-image" data-mode="garment">👕 التبديل إلى «التعرف على قطعة الملابس» والفحص الآن</button>' +
          '</div>' +
        '</div>'
      );
    } else if (ext.readable === false) {
      alerts.push(
        '<div class="vs-alert vs-alert--bad" data-vs-verdict="unreadable">' +
          '<strong>⚠ الصورة غير واضحة بما يكفي لقراءة إذن القص</strong>' +
          '<span>' + esc(res.message || 'يرجى إعادة التصوير بإضاءة أوضح.') + '</span>' +
        '</div>'
      );
    } else if (res.hasConflict) {
      alerts.push(
        '<div class="vs-alert vs-alert--bad" data-vs-verdict="conflict">' +
          '<strong>⚠ تنبيه تعارض: لا يمكن الاعتماد على رقم الموديل وحده</strong>' +
          '<span>' + esc(res.message || 'توجد تعارضات بين بيانات الإذن وبيانات الموديل المسجّل في سيليو — يرجى المراجعة.') + '</span>' +
        '</div>'
      );
    } else if (res.ambiguousMultiSeason) {
      alerts.push(
        '<div class="vs-alert vs-alert--warn" data-vs-verdict="ambiguous">' +
          '<strong>⚠ تنبيه: رقم الموديل موجود في أكثر من موسم</strong>' +
          '<span>' + esc(res.message || 'يرجى مراجعة الموديلات المطابقة أدناه وتحديد الموسم الصحيح يدويًا.') + '</span>' +
        '</div>'
      );
    } else if (res.confident && res.status === 'matched') {
      alerts.push(
        '<div class="vs-alert vs-alert--ok" data-vs-verdict="confident">' +
          '<strong>✔ تمت قراءة الإذن ومطابقة الموديل بثقة كافية</strong>' +
          '<span>' + esc(res.message || '') + '</span>' +
        '</div>'
      );
    } else {
      alerts.push(
        '<div class="vs-alert vs-alert--warn" data-vs-verdict="uncertain">' +
          '<strong>⚠ لم يتم تأكيد تطابق قاطع من الإذن</strong>' +
          '<span>' + esc(res.message || 'راجع البيانات المقروءة والاحتمالات أدناه.') + '</span>' +
        '</div>'
      );
    }

    if (matches.length > 1 && !res.ambiguousMultiSeason) {
      alerts.push(
        '<div class="vs-alert vs-alert--warn" data-vs-multi-match="1">' +
          '<strong>تنبيه تعدد الاحتمالات:</strong>' +
          '<span>وُجد ' + esc(matches.length) + ' احتمالات مطابقة عبر الموسمين — راجع التفاصيل أدناه للتأكد من الموديل الصحيح.</span>' +
        '</div>'
      );
    }

    var verHtml = '';
    if (res.verification && (res.verification.variantsUsed > 1 || res.verification.regionsAnalyzed > 0 || res.verification.passes > 1)) {
      var vParts = [];
      if (res.verification.passes > 1) vParts.push('تحقق مزدوج (' + res.verification.passes + ' تمريرات)');
      if (res.verification.variantsUsed > 1) vParts.push(res.verification.variantsUsed + ' نسخ معالجة');
      if (res.verification.regionsAnalyzed > 0) vParts.push(res.verification.regionsAnalyzed + ' مناطق نص مكبّرة');
      if (res.verification.agreement === 'conflict') vParts.push('رُصد اختلاف أرقام وتحتاج مراجعة');
      else if (res.verification.agreement === 'agreed') vParts.push('تطابق متسق في القراءة');
      verHtml = '<div class="vs-status-pills" data-vs-verification="1"><span class="vs-pill ' +
        (res.verification.agreement === 'conflict' ? 'vs-pill--warn' : 'vs-pill--info') +
        '">🔎 ' + esc(vParts.join(' • ')) + '</span></div>';
    }

    var colorsText = Array.isArray(ext.colors) && ext.colors.length ? ext.colors.join('، ') : '—';
    var readConfPct = ext.confidence != null ? (Math.round((Number(ext.confidence) || 0) * 100) + '%') : '—';

    var extractedHtml =
      '<div class="vs-kv-grid" data-vs-permit-extracted="1">' +
        '<div class="vs-kv"><span>رقم الموديل المستخرج</span><strong>' + esc(ext.model_code || 'غير مقروء') + '</strong></div>' +
        '<div class="vs-kv"><span>نوع المنتج</span><strong>' + esc(ext.product_type || '—') + '</strong></div>' +
        '<div class="vs-kv"><span>التصنيف</span><strong>' + esc(kindLabel(ext.kind)) + '</strong></div>' +
        '<div class="vs-kv"><span>الخامة</span><strong>' + esc(ext.fabric || '—') + '</strong></div>' +
        '<div class="vs-kv"><span>الألوان</span><strong>' + esc(colorsText) + '</strong></div>' +
        '<div class="vs-kv"><span>تلميح الموسم</span><strong>' + esc(seasonLabel(ext.season_hint)) + '</strong></div>' +
        '<div class="vs-kv"><span>ثقة القراءة</span><strong>' + esc(readConfPct) + '</strong></div>' +
      '</div>';

    var qtyHtml = '';
    if (Array.isArray(ext.quantities) && ext.quantities.length) {
      qtyHtml =
        '<div style="overflow-x:auto">' +
          '<table class="vs-qty-table">' +
            '<thead><tr><th>اللون</th><th>الكمية المقروءة</th></tr></thead>' +
            '<tbody>' +
              ext.quantities.map(function (q) {
                return '<tr><td>' + esc((q && q.color) || '—') + '</td><td>' + esc(q && q.qty != null ? q.qty : '—') + '</td></tr>';
              }).join('') +
            '</tbody>' +
          '</table>' +
        '</div>';
    }

    var uncertainHtml = '';
    if (uncertain.length || unreadable.length || uncertainRegions.length || retakeGuidance) {
      uncertainHtml =
        '<div class="vs-alert vs-alert--warn" data-vs-uncertain="1">' +
          '<strong>حقول أو مناطق غير واضحة تحتاج مراجعة أو إعادة تصوير مركّز:</strong>' +
          (uncertain.length
            ? '<span>الحقول: ' + esc(uncertain.map(function (f) { return FIELD_LABELS[f] || f; }).join('، ')) + '</span>'
            : '') +
          (uncertainRegions.length
            ? '<div data-vs-uncertain-regions="1" class="vs-region-tags">' +
                uncertainRegions.map(function (rg) { return '<span class="vs-pill vs-pill--warn">' + esc(rg) + '</span>'; }).join('') +
              '</div>'
            : '') +
          (retakeGuidance
            ? '<span data-vs-retake-guidance="1"><strong>إرشاد التصوير:</strong> ' + esc(retakeGuidance) + '</span>'
            : '') +
          (unreadable.length
            ? '<ul class="vs-diff-list">' + unreadable.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>'
            : '') +
        '</div>';
    }

    var matchesHtml = matches.length
      ? '<div style="font-size:14px;color:#a7f3d0;font-weight:800">الموديلات المطابقة في الموسمين (' + matches.length + ')</div>' +
        '<div class="vs-match-list">' +
          matches.map(function (m, i) { return renderMatchCard(m, i, Boolean(res.confident), true); }).join('') +
        '</div>'
      : '<div class="vs-result-empty">لم يُعثر على موديل مطابق في الموسمين (الصيفي والشتوي) لهذا الرقم.</div>';

    return alerts.join('') + verHtml + extractedHtml + qtyHtml + uncertainHtml + matchesHtml;
  }

  function renderResultPanel() {
    if (!S_VIS.rootEl) return;
    var slot = S_VIS.rootEl.querySelector('#vs-result-slot');
    if (!slot) return;

    var head =
      '<div class="vs-panel-head">' +
        '<h2>' + (S_VIS.mode === 'permit' ? 'نتيجة قراءة إذن القص / التيكت' : 'نتيجة التعرف على قطعة الملابس') + '</h2>' +
        (S_VIS.scanResult && S_VIS.scanResult.latencyMs != null
          ? '<span class="vs-panel-sub">زمن الفحص: ' + esc(S_VIS.scanResult.latencyMs) + ' مللي ثانية</span>'
          : '') +
      '</div>';

    if (S_VIS.scanning) {
      var phaseClass = function (name) {
        var ph = S_VIS.scanPhase || 'analyzing';
        if (name === 'prep') return ph === 'preprocessing' ? ' is-active' : ' is-done';
        if (name === 'analyze') return (ph === 'analyzing' || ph === 'retrying_wait' || ph === 'retrying') ? (ph === 'analyzing' ? ' is-active' : ' is-done') : '';
        if (name === 'retry') return (ph === 'retrying_wait' || ph === 'retrying') ? ' is-active' : '';
        return '';
      };
      var stepPillsHtml =
        '<div class="vs-retry-steps" data-vs-retry-status="' + esc(S_VIS.scanPhase || 'analyzing') + '">' +
          '<span class="vs-retry-pill' + phaseClass('prep') + '">1. تحسين الصورة</span>' +
          '<span class="vs-retry-pill' + phaseClass('analyze') + '">2. جاري التحليل</span>' +
          ((S_VIS.scanPhase === 'retrying_wait' || S_VIS.scanPhase === 'retrying' || S_VIS.scanAttempt > 1)
            ? '<span class="vs-retry-pill' + phaseClass('retry') + '">3. إعادة المحاولة (' + esc(S_VIS.scanAttempt || 1) + '/' + esc(S_VIS.scanMaxAttempts || SCAN_MAX_ATTEMPTS) + ')</span>'
            : '') +
        '</div>';
      slot.innerHTML = head +
        '<div class="vs-loading" role="status" aria-live="polite" data-vs-loading="1">' +
          '<div class="vs-spinner" aria-hidden="true"></div>' +
          '<strong>' + esc(S_VIS.scanStepText || 'جاري الفحص…') + '</strong>' +
          stepPillsHtml +
          (S_VIS.scanRetryNote ? '<span class="vs-panel-sub" data-vs-retry-note="1">' + esc(S_VIS.scanRetryNote) + '</span>' : '') +
          '<div class="vs-progress-track"><div class="vs-progress-bar"></div></div>' +
          '<span class="vs-panel-sub">لا يتم تأكيد أي نتيجة إلا بعد استلام استجابة الخادم والتحقق منها.</span>' +
        '</div>';
      return;
    }

    if (S_VIS.scanError) {
      var canManualRetry = Boolean(S_VIS.selectedFile) && Boolean(S_VIS.scanRetryableFailure);
      var preservedNote = S_VIS.selectedFile
        ? '<span class="vs-panel-sub">تم الاحتفاظ بالصورة الأصلية كما هي دون حذف — لست بحاجة لإعادة رفعها.</span>'
        : '';
      var retryBtnHtml = canManualRetry
        ? '<div class="vs-btn-row" style="margin-top:8px">' +
            '<button type="button" class="vs-btn vs-btn--primary" data-vs="retry-scan">🔄 إعادة المحاولة الآن</button>' +
          '</div>'
        : '';
      slot.innerHTML = head +
        '<div class="vs-alert vs-alert--bad" role="alert" data-vs-error="1" data-vs-error-status="' + esc(S_VIS.scanErrorStatus || 0) + '">' +
          '<strong>تعذّر إكمال الفحص</strong>' +
          '<span>' + esc(S_VIS.scanError) + '</span>' +
          preservedNote +
          retryBtnHtml +
        '</div>';
      return;
    }

    if (!S_VIS.scanResult) {
      slot.innerHTML = head +
        '<div class="vs-result-empty">' +
          (S_VIS.mode === 'permit'
            ? 'التقط أو ارفع صورة إذن القص أو التيكت ثم اضغط «بدء الفحص» لاستخراج البيانات ومطابقة الموديل وكشف أي تعارضات.'
            : 'التقط أو ارفع صورة قطعة الملابس ثم اضغط «بدء الفحص» للتعرف على الموديل عبر الموسمين الصيفي والشتوي.') +
        '</div>';
      return;
    }

    var bodyHtml = S_VIS.scanResult.mode === 'permit'
      ? renderPermitResult(S_VIS.scanResult)
      : renderGarmentResult(S_VIS.scanResult);

    slot.innerHTML = head + bodyHtml + (S_VIS.scanResult.mode === 'permit' ? '' : '<div id="vs-shortage-slot" data-vs-shortage="1"></div>');
    if (S_VIS.scanResult.mode !== 'permit') runShortageMatch();
  }

  // ===== البحث بالصورة في «نواقص الموديلات» (مطابقة محلية داخل المتصفح: بصمة شكل + توزيع ألوان) =====
  var SHORTAGE_MATCH_MIN = 0.70;
  function imgFeatures(src) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = function () {
        try {
          var c = document.createElement('canvas'); c.width = 32; c.height = 32;
          var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 32, 32);
          var r = Math.min(32 / im.width, 32 / im.height), w = im.width * r, h = im.height * r;
          g.drawImage(im, (32 - w) / 2, (32 - h) / 2, w, h);
          var d = g.getImageData(0, 0, 32, 32).data, hist = new Array(64).fill(0), gray = [], n = 0;
          for (var i = 0; i < d.length; i += 4) {
            var R = d[i], G = d[i + 1], B = d[i + 2];
            gray.push(0.299 * R + 0.587 * G + 0.114 * B);
            if (R > 240 && G > 240 && B > 240) continue;
            var pr = R / 64 - 0.5, pg = G / 64 - 0.5, pb = B / 64 - 0.5;
            var r0 = Math.max(0, Math.min(3, Math.floor(pr))), g0 = Math.max(0, Math.min(3, Math.floor(pg))), b0 = Math.max(0, Math.min(3, Math.floor(pb)));
            var fr = Math.max(0, Math.min(1, pr - r0)), fg = Math.max(0, Math.min(1, pg - g0)), fb = Math.max(0, Math.min(1, pb - b0));
            for (var dr = 0; dr < 2; dr++) for (var dg = 0; dg < 2; dg++) for (var db = 0; db < 2; db++) {
              var wgt = (dr ? fr : 1 - fr) * (dg ? fg : 1 - fg) * (db ? fb : 1 - fb);
              hist[Math.min(3, r0 + dr) * 16 + Math.min(3, g0 + dg) * 4 + Math.min(3, b0 + db)] += wgt;
            }
            n++;
          }
          for (var k = 0; k < 64; k++) hist[k] = n ? hist[k] / n : 0;
          var bits = [];
          for (var y = 0; y < 8; y++) for (var x = 0; x < 8; x++) {
            var a = gray[(y * 4) * 32 + x * 4], b = gray[(y * 4) * 32 + x * 4 + 3];
            bits.push(a > b ? 1 : 0);
          }
          resolve({ hist: hist, bits: bits });
        } catch (e) { reject(e); }
      };
      im.onerror = function () { reject(new Error('img')); };
      im.src = src;
    });
  }
  function featSim(a, b) {
    var inter = 0; for (var i = 0; i < 64; i++) inter += Math.min(a.hist[i], b.hist[i]);
    var ham = 0; for (var j = 0; j < 64; j++) if (a.bits[j] !== b.bits[j]) ham++;
    return 0.65 * inter + 0.35 * (1 - ham / 64);
  }
  function runShortageMatch() {
    var slot = S_VIS.rootEl && S_VIS.rootEl.querySelector('#vs-shortage-slot');
    if (!slot) return;
    var ops = window.SILIO_OPS;
    var list = (ops && ops.getShortageImages) ? ops.getShortageImages() : [];
    var title = '<h3 class="vs-section-title">أقرب موديل في «نواقص الموديلات»</h3>';
    if (!list.length) { slot.innerHTML = title + '<div class="vs-result-empty">لا توجد صور مسجلة لنواقص الموديلات للمقارنة.</div>'; return; }
    var file = S_VIS.selectedFile; if (!file) { slot.innerHTML = ''; return; }
    var seq = S_VIS.scanSeq; var url = URL.createObjectURL(file);
    slot.innerHTML = title + '<div class="vs-result-empty">جاري البحث في صور النواقص…</div>';
    imgFeatures(url).then(function (q) {
      return Promise.all(list.map(function (it) {
        return imgFeatures(it.url).then(function (f) { return { it: it, s: featSim(q, f) }; }, function () { return null; });
      }));
    }).then(function (rs) {
      URL.revokeObjectURL(url);
      if (seq !== S_VIS.scanSeq || !slot.isConnected) return;
      var best = {};
      rs.filter(Boolean).forEach(function (r) { if (!best[r.it.shortCode] || best[r.it.shortCode].s < r.s) best[r.it.shortCode] = r; });
      var top = Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 3);
      var close = top.filter(function (r) { return r.s >= SHORTAGE_MATCH_MIN; });
      if (!close.length) { slot.innerHTML = title + '<div class="vs-result-empty" data-vs-shortage-result="none">لا يوجد تطابق قريب في نواقص الموديلات.</div>'; return; }
      slot.innerHTML = title + '<div class="vs-match-list" data-vs-shortage-result="found">' + close.map(function (r, i) {
        return '<div class="vs-match-card" style="display:flex;gap:12px;align-items:center;padding:10px;border:1px solid #ccd;border-radius:10px;margin-bottom:8px;">' +
          '<img src="' + esc(r.it.url) + '" alt="" style="width:110px;height:110px;object-fit:contain;background:#fff;border-radius:8px;" />' +
          '<div><div style="font-size:1.1rem;font-weight:700;">موديل رقم: ' + esc(r.it.shortCode) + (i === 0 ? ' <span class="vs-pill vs-pill--ok">الأقرب</span>' : '') + '</div>' +
          (r.it.modelName ? '<div>' + esc(r.it.modelName) + '</div>' : '') +
          '<div>نسبة التشابه: ' + Math.round(r.s * 100) + '% — من نواقص الموديلات</div></div></div>';
      }).join('') + '</div>';
    }).catch(function () { URL.revokeObjectURL(url); slot.innerHTML = ''; });
  }

  function renderAdminPanel(statsOnly) {
    if (!S_VIS.rootEl) return;
    var slot = S_VIS.rootEl.querySelector('#vs-admin-slot');
    if (!slot) return;

    // الفهرسة لا تظهر ولا تعمل إلا للمدير المصرح له
    if (!isAdminNow()) {
      slot.innerHTML = '';
      return;
    }

    var cat = (S_VIS.statusData && S_VIS.statusData.catalog) || null;
    var seasons = (cat && cat.seasons) || {};
    var cov = (S_VIS.statusData && S_VIS.statusData.coverage) || null;
    var covHtml = '';
    if (cat && cov) {
      var miss = Array.isArray(cov.modelsWithoutImages) ? cov.modelsWithoutImages : [];
      covHtml =
        '<div class="vs-admin-stats" style="margin-top:8px" data-vs-coverage="1">' +
          '<div class="vs-stat"><span>موديلات بدون صور</span><strong>' + esc(cov.modelsWithoutImagesCount || 0) + '</strong></div>' +
          '<div class="vs-stat"><span>صور بوصف ضعيف</span><strong>' + esc(cov.weakImages || 0) + '</strong></div>' +
          '<div class="vs-stat"><span>موديلات لها صور</span><strong>' + esc(cov.modelsWithImages || 0) + ' من ' + esc(cov.modelsTotal || 0) + '</strong></div>' +
        '</div>' +
        (miss.length
          ? '<div class="vs-panel-sub" data-vs-coverage-missing="1">موديلات بلا صور — لن تظهر في البحث حتى تُرفع صورها: ' +
              miss.slice(0, 30).map(function (x) { return esc((x.season === 'winter' ? 'شتوي ' : 'صيفي ') + (x.code || '')); }).join(' • ') +
            '</div>'
          : '<div class="vs-panel-sub" data-vs-coverage-missing="none">كل الموديلات لها صور مفهرسة.</div>');
    }
    var statsHtml = cat
      ? '<div class="vs-admin-stats">' +
          '<div class="vs-stat"><span>إجمالي صور الكتالوج</span><strong>' + esc(cat.totalSlots || 0) + '</strong></div>' +
          '<div class="vs-stat"><span>المفهرَس حاليًا</span><strong>' + esc(cat.indexedSlots || 0) + '</strong></div>' +
          '<div class="vs-stat"><span>بانتظار الفهرسة</span><strong>' + esc(cat.pendingSlots || 0) + '</strong></div>' +
          '<div class="vs-stat"><span>الصيفي / الشتوي</span><strong>' + esc(seasons.summer || 0) + ' / ' + esc(seasons.winter || 0) + '</strong></div>' +
        '</div>'
      : '<div class="vs-panel-sub">' + (S_VIS.statusLoading ? 'جاري تحميل إحصاءات الفهرسة…' : 'اضغط «تحديث الحالة» لقراءة حالة الكتالوج.') + '</div>';
    statsHtml = statsHtml + covHtml;

    // تحديث جزئي لصندوق الإحصاءات فقط عند انتهاء loadStatus لتفادي اقتلاع الأزرار أثناء تفاعل المدير
    var statsWrap = slot.querySelector('#vs-admin-stats-slot');
    if (statsOnly && statsWrap) {
      statsWrap.innerHTML = statsHtml;
      var refBtn = slot.querySelector('[data-vs="refresh-status"]');
      if (refBtn) refBtn.disabled = Boolean(S_VIS.statusLoading);
      return;
    }

    var res = S_VIS.indexResult;
    var sess = S_VIS.syncSession || emptyForceSession();
    var retryQueue = Array.isArray(sess.retryQueue) ? sess.retryQueue : [];
    var permFailed = Array.isArray(sess.permanentFailed) ? sess.permanentFailed : [];
    var succeededTotal = (Array.isArray(sess.succeededKeys) ? sess.succeededKeys.length : 0) + Number(sess.fallbackSucceededTotal || 0);
    var retryLimit = Number(sess.retryLimit || (res && res.retryLimit) || FORCE_RETRY_LIMIT);
    var showForceSummary = Boolean(
      (res && res.__forceMode) || sess.active || retryQueue.length > 0 || permFailed.length > 0
    );

    var renderItemRow = function (f, isPermanent) {
      var att = Number(f.attempts || (isPermanent ? retryLimit : 1));
      var maxA = Number(f.maxAttempts || retryLimit);
      return '<li>' +
        esc(seasonLabel(f.season)) + ' / ' + esc(f.model_id) + ' (' + esc(f.image_slot) + ')' +
        ' — محاولة <b>' + esc(att) + ' / ' + esc(maxA) + '</b>: ' + esc(f.error || '') +
      '</li>';
    };

    var resHtml = '';
    if (S_VIS.indexError) {
      resHtml = '<div class="vs-alert vs-alert--bad" role="alert" data-vs-index-error="1"><strong>فشل تشغيل الفهرسة</strong><span>' + esc(S_VIS.indexError) + '</span>' +
        (sess.active
          ? '<span class="vs-panel-sub" style="display:block;margin-top:4px">تم حفظ موضع التقدم وقائمة إعادة المحاولة (' + esc(retryQueue.length) + ' صورة لإعادة المحاولة • ' + esc(sess.unprocessedRemaining || 0) + ' لم تُعالج بعد) — اضغط «متابعة الفهرسة القسرية» للاستكمال.</span>'
          : '') +
      '</div>';
    } else if (res) {
      var failedList = Array.isArray(res.failed) ? res.failed : [];
      var alertCls = permFailed.length
        ? 'vs-alert--bad'
        : (failedList.length || retryQueue.length ? 'vs-alert--warn' : 'vs-alert--ok');
      var forceStatsHtml = showForceSummary
        ? '<div class="vs-admin-stats" data-vs-force-summary="1" style="margin-top:10px">' +
            '<div class="vs-stat" data-vs-stat="succeeded"><span>صور نجحت</span><strong>' + esc(succeededTotal) + '</strong></div>' +
            '<div class="vs-stat" data-vs-stat="unprocessed"><span>لم تتم معالجتها بعد</span><strong>' + esc(sess.unprocessedRemaining || 0) + '</strong></div>' +
            '<div class="vs-stat" data-vs-stat="retry-pending"><span>فشلت وتحتاج إعادة محاولة</span><strong>' + esc(retryQueue.length) + '</strong></div>' +
            '<div class="vs-stat" data-vs-stat="permanent-failed"><span>فشل نهائي (تجاوزت الحد ' + esc(retryLimit) + ')</span><strong>' + esc(permFailed.length) + '</strong></div>' +
          '</div>'
        : '';

      var detailsListsHtml = '';
      if (showForceSummary) {
        if (retryQueue.length) {
          detailsListsHtml +=
            '<div style="margin-top:8px" data-vs-retry-list="1">' +
              '<strong>صور فاشلة متبقية وتحتاج إعادة محاولة (' + esc(retryQueue.length) + '):</strong>' +
              '<ul class="vs-conflict-list">' + retryQueue.map(function (f) { return renderItemRow(f, false); }).join('') + '</ul>' +
            '</div>';
        }
        if (permFailed.length) {
          detailsListsHtml +=
            '<div style="margin-top:8px" data-vs-permanent-failed-list="1">' +
              '<strong>أخطاء نهائية تجاوزت حد المحاولات (' + esc(permFailed.length) + ' — تحتاج تدخلًا أو إعادة محاولة يدوية):</strong>' +
              '<ul class="vs-conflict-list">' + permFailed.map(function (f) { return renderItemRow(f, true); }).join('') + '</ul>' +
            '</div>';
        }
      } else if (failedList.length) {
        detailsListsHtml = '<ul class="vs-conflict-list">' + failedList.map(function (f) {
          return '<li>' + esc(seasonLabel(f.season)) + ' / ' + esc(f.model_id) + ' (' + esc(f.image_slot) + '): ' + esc(f.error) + '</li>';
        }).join('') + '</ul>';
      }

      resHtml =
        '<div class="vs-alert ' + alertCls + '" data-vs-index-result="1">' +
          '<strong>نتيجة آخر دفعة فهرسة</strong>' +
          '<span>تمت فهرستها بنجاح: <b>' + esc(res.indexed) + '</b> • متخطاة دون تغيير: <b>' + esc(res.skipped || 0) + '</b> • مفهرسة مسبقًا: <b>' + esc(res.alreadyIndexed || 0) + '</b> • فاشلة: <b>' + esc(failedList.length) + '</b> • متبقي: <b>' + esc(res.remaining || 0) + '</b>' +
            (res.pruned ? (' • بصمات قديمة نُظّفت: <b>' + esc(res.pruned) + '</b>') : '') +
          '</span>' +
          forceStatsHtml +
          detailsListsHtml +
        '</div>';
    }

    var forceBtnLabel = '↻ إعادة فهرسة قسرية';
    if (S_VIS.indexing) {
      forceBtnLabel = '⏳ جاري الفهرسة القسرية…';
    } else if (sess.active) {
      var parts = [];
      if (sess.unprocessedRemaining > 0) parts.push(sess.unprocessedRemaining + ' لم تعالج');
      if (retryQueue.length > 0) parts.push(retryQueue.length + ' لإعادة المحاولة');
      forceBtnLabel = '↻ متابعة الفهرسة القسرية (' + (parts.length ? parts.join(' • ') : 'الدفعة التالية') + ')';
    }

    slot.innerHTML =
      '<div class="vs-panel" data-vs-admin-index="1">' +
        '<div class="vs-panel-head">' +
          '<h2>فهرسة صور الموديلات (للمدير فقط)</h2>' +
          '<span class="vs-panel-sub">لا تعمل تلقائيًا عند فتح الشاشة — تُفهرس الصور المتغيرة أو الجديدة عبر الموسمين (حد إعادة المحاولة: ' + esc(retryLimit) + ' محاولات)</span>' +
        '</div>' +
        '<div id="vs-admin-stats-slot">' + statsHtml + '</div>' +
        '<div class="vs-btn-row">' +
          '<button type="button" class="vs-btn vs-btn--primary" data-vs="sync-index"' + (S_VIS.indexing ? ' disabled' : '') + '>' +
            (S_VIS.indexing ? '⏳ جاري تنفيذ الفهرسة…' : '⚡ تشغيل دفعة الفهرسة') +
          '</button>' +
          '<button type="button" class="vs-btn vs-btn--warn" data-vs="sync-index-force"' + (S_VIS.indexing ? ' disabled' : '') + '>' +
            esc(forceBtnLabel) +
          '</button>' +
          (permFailed.length
            ? '<button type="button" class="vs-btn vs-btn--ghost" data-vs="sync-index-retry-permanent"' + (S_VIS.indexing ? ' disabled' : '') + '>' +
                '↻ إعادة محاولة الفشل النهائي يدويًا (' + esc(permFailed.length) + ')' +
              '</button>'
            : '') +
          '<button type="button" class="vs-btn vs-btn--ghost" data-vs="refresh-status"' + (S_VIS.statusLoading ? ' disabled' : '') + '>' +
            'تحديث الحالة' +
          '</button>' +
        '</div>' +
        resHtml +
      '</div>';
  }

  function formatHistorySummary(row) {
    if (row.status === 'error') {
      return ERROR_CODE_LABELS[row.error_code] || ('فشل الفحص (' + (row.error_code || 'error') + ')');
    }
    if (row.top_model_code) {
      var s = 'موديل ' + row.top_model_code;
      if (row.top_season) s += ' (' + seasonLabel(row.top_season) + ')';
      if (row.top_confidence != null) s += ' — ثقة ' + Math.round(Number(row.top_confidence) * 100) + '%';
      return s;
    }
    var exCode = row.extracted && row.extracted.model_code;
    if (exCode) return 'رقم مستخرج: ' + exCode + ' (بدون تطابق مؤكد)';
    return 'لا يوجد تطابق مؤكد';
  }

  function renderHistoryPanel() {
    if (!S_VIS.rootEl) return;
    var slot = S_VIS.rootEl.querySelector('#vs-history-slot');
    if (!slot) return;

    var isAdmin = isAdminNow();
    var showAll = S_VIS.historyScope === 'all' && isAdmin;
    var isBusy = Boolean(S_VIS.historyLoading || S_VIS.historyDeletingId);
    var hasLogs = S_VIS.historyLogs.length > 0;

    var head =
      '<div class="vs-panel-head">' +
        '<h2>' + (showAll ? 'سجل الفحوصات (جميع المستخدمين — للمدير)' : 'سجل فحوصاتك السابقة') + '</h2>' +
        '<div class="vs-btn-row" style="gap:6px">' +
          (isAdmin
            ? '<button type="button" class="vs-btn vs-btn--ghost" data-vs="toggle-history-scope"' + (isBusy ? ' disabled' : '') + '>' +
                (showAll ? '👤 عرض سجلاتي فقط' : '👥 إدارة سجل الجميع') +
              '</button>'
            : '') +
          '<button type="button" class="vs-btn vs-btn--out" data-vs="clear-history"' + ((!hasLogs || isBusy) ? ' disabled' : '') + '>' +
            (S_VIS.historyDeletingId === '__all__' ? '⏳ جاري المسح…' : '🗑 مسح السجل بالكامل') +
          '</button>' +
          '<button type="button" class="vs-btn vs-btn--ghost" data-vs="refresh-history"' + (isBusy ? ' disabled' : '') + '>' +
            (S_VIS.historyLoading ? '⏳ جاري التحميل…' : '🔄 تحديث السجل') +
          '</button>' +
        '</div>' +
      '</div>';

    var errorHtml = S_VIS.historyError
      ? '<div class="vs-alert vs-alert--warn" data-vs-history-error="1" role="alert"><span>' + esc(S_VIS.historyError) + '</span></div>'
      : '';

    var confirmHtml = '';
    if (S_VIS.historyConfirm) {
      var isSingleConf = S_VIS.historyConfirm.type === 'single';
      var confirmMsg = isSingleConf
        ? ('هل أنت متأكد من حذف هذا الفحص (' + esc(S_VIS.historyConfirm.summary || '') + ') من السجل؟ سيتم حذف سجل الفحص وبياناته التابعة فقط ولن تتأثر صور الموديلات أو أذون القص أو بيانات الإنتاج.')
        : ('هل أنت متأكد من مسح ' + (showAll ? 'سجل الفحوصات بالكامل لجميع المستخدمين' : 'سجل فحوصاتك بالكامل') + ' (' + esc(S_VIS.historyConfirm.count || S_VIS.historyLogs.length) + ' سجل)؟ سيتم حذف سجلات الفحص فقط ولن تتأثر صور الموديلات أو أذون القص أو بيانات الإنتاج.');
      confirmHtml =
        '<div class="vs-alert vs-alert--bad" role="alertdialog" aria-modal="true" aria-label="تأكيد حذف سجل الفحص" data-vs-history-confirm="1" data-vs-confirm-type="' + esc(S_VIS.historyConfirm.type) + '">' +
          '<strong>⚠ تأكيد الحذف من سجل الفحوصات</strong>' +
          '<span>' + confirmMsg + '</span>' +
          '<div class="vs-btn-row" style="margin-top:6px">' +
            '<button type="button" class="vs-btn vs-btn--out" data-vs="confirm-history-delete"' + (S_VIS.historyDeletingId ? ' disabled' : '') + '>' +
              (S_VIS.historyDeletingId ? '⏳ جاري الحذف…' : '✔ تأكيد الحذف') +
            '</button>' +
            '<button type="button" class="vs-btn vs-btn--ghost" data-vs="cancel-history-delete"' + (S_VIS.historyDeletingId ? ' disabled' : '') + '>' +
              '✕ إلغاء' +
            '</button>' +
          '</div>' +
        '</div>';
    }

    if (S_VIS.historyLoading && !S_VIS.historyLogs.length) {
      slot.innerHTML = head + errorHtml + '<div class="vs-panel-sub">جاري تحميل سجل الفحوصات…</div>';
      return;
    }

    if (!S_VIS.historyLogs.length) {
      slot.innerHTML = head + errorHtml + '<div class="vs-result-empty">لا توجد عمليات فحص مسجّلة لك بعد.</div>';
      return;
    }

    var tableRows = S_VIS.historyLogs.map(function (row) {
      var st = statusLabel(row.status);
      var rowDeleting = S_VIS.historyDeletingId === row.id;
      return '<tr data-vs-log-id="' + esc(row.id) + '" data-vs-log-uid="' + esc(row.user_id || '') + '">' +
        '<td>' + esc(fmtDateTime(row.created_at)) + '</td>' +
        (showAll ? '<td dir="ltr">' + esc(row.user_name || row.user_id || '—') + '</td>' : '') +
        '<td>' + esc(modeLabel(row.scan_mode)) + '</td>' +
        '<td><span class="vs-pill ' + st.cls + '">' + esc(st.text) + '</span></td>' +
        '<td>' + esc(formatHistorySummary(row)) + '</td>' +
        '<td style="text-align:left;white-space:nowrap">' +
          '<button type="button" class="vs-btn vs-btn--out vs-btn--sm" data-vs="delete-history-item" data-log-id="' + esc(row.id) + '"' + (isBusy ? ' disabled' : '') + ' title="حذف هذا السجل">' +
            (rowDeleting ? '⏳…' : '🗑 حذف') +
          '</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    var cardRows = S_VIS.historyLogs.map(function (row) {
      var st = statusLabel(row.status);
      var rowDeleting = S_VIS.historyDeletingId === row.id;
      return '<div class="vs-hcard" data-vs-card-log-id="' + esc(row.id) + '">' +
        '<div class="vs-hcard-top">' +
          '<strong>' + esc(modeLabel(row.scan_mode)) + '</strong>' +
          '<span class="vs-pill ' + st.cls + '">' + esc(st.text) + '</span>' +
        '</div>' +
        (showAll ? '<div class="vs-panel-sub" dir="ltr">' + esc(row.user_name || row.user_id || '—') + '</div>' : '') +
        '<div style="font-size:13px;color:#e6f7f5">' + esc(formatHistorySummary(row)) + '</div>' +
        '<div class="vs-hcard-top" style="margin-top:4px">' +
          '<span class="vs-panel-sub">' + esc(fmtDateTime(row.created_at)) + '</span>' +
          '<button type="button" class="vs-btn vs-btn--out vs-btn--sm" data-vs="delete-history-item" data-log-id="' + esc(row.id) + '"' + (isBusy ? ' disabled' : '') + '>' +
            (rowDeleting ? '⏳…' : '🗑 حذف') +
          '</button>' +
        '</div>' +
      '</div>';
    }).join('');

    slot.innerHTML = head +
      errorHtml +
      confirmHtml +
      '<div class="vs-history-wrap">' +
        '<table class="vs-history-table">' +
          '<thead><tr><th>التاريخ والوقت</th>' + (showAll ? '<th>المستخدم</th>' : '') + '<th>نوع الفحص</th><th>الحالة</th><th>النتيجة المختصرة</th><th>إجراء</th></tr></thead>' +
          '<tbody>' + tableRows + '</tbody>' +
        '</table>' +
      '</div>' +
      '<div class="vs-history-cards">' + cardRows + '</div>';
  }

  function renderLightbox() {
    if (!S_VIS.rootEl) return;
    var slot = S_VIS.rootEl.querySelector('#vs-lightbox-slot');
    if (!slot) return;

    if (!S_VIS.lightboxPath) {
      slot.innerHTML = '';
      return;
    }
    var url = getFreshSignedUrl(S_VIS.lightboxPath);
    if (!url) {
      S_VIS.lightboxPath = null;
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML =
      '<div class="vs-lightbox" role="dialog" aria-modal="true" aria-label="عرض الصورة" data-vs="close-img">' +
        '<div class="vs-lightbox-box">' +
          '<div class="vs-panel-head">' +
            '<h2>' + esc(S_VIS.lightboxLabel || 'صورة الموديل') + '</h2>' +
            '<button type="button" class="vs-btn vs-btn--out" data-vs="close-img">✕ إغلاق</button>' +
          '</div>' +
          '<img src="' + esc(url) + '" alt="' + esc(S_VIS.lightboxLabel || 'صورة الموديل') + '">' +
        '</div>' +
      '</div>';
  }

  // ---------------- ربط الأحداث المفوّض مرة واحدة فقط (منع تكرار Listeners) ----------------
  function bindRootListenersOnce(rootEl) {
    if (!rootEl || rootEl.__vsListenersBound) return;
    rootEl.__vsListenersBound = true;

    rootEl.addEventListener('click', function (ev) {
      if (!S_VIS.mounted) return;
      var btn = ev.target && ev.target.closest && ev.target.closest('[data-vs]');
      if (!btn || !rootEl.contains(btn)) return;
      var act = btn.dataset.vs;

      if (act === 'close-img' && btn.classList.contains('vs-lightbox') && ev.target !== btn) {
        return;
      }

      if (act === 'mode') {
        switchMode(btn.dataset.mode);
      } else if (act === 'cam-start') {
        startCamera();
      } else if (act === 'cam-stop') {
        stopCamera(false);
      } else if (act === 'cam-switch') {
        toggleCameraFacing();
      } else if (act === 'cam-capture') {
        captureCameraPhoto();
      } else if (act === 'pick-file') {
        var inp = rootEl.querySelector('#vs-file-input');
        if (inp) {
          inp.value = '';
          inp.click();
        }
      } else if (act === 'clear-image') {
        if (S_VIS.scanning || S_VIS.scanResult || S_VIS.scanError) {
          S_VIS.scanSeq++;
          clearRetryTimer();
          abortChannel('scanAbort');
          S_VIS.scanning = false;
          S_VIS.scanStepText = '';
          S_VIS.scanPhase = '';
          S_VIS.scanAttempt = 0;
          S_VIS.scanRetryNote = '';
          S_VIS.scanRetryableFailure = false;
          S_VIS.scanResult = null;
          S_VIS.scanError = '';
          S_VIS.scanErrorStatus = 0;
          clearSignedUrls();
        }
        clearStagedImage(false);
        renderCapturePanel();
        renderScanControls();
        renderResultPanel();
      } else if (act === 'start-scan' || act === 'retry-scan') {
        startScan();
      } else if (act === 'switch-mode-keep-image') {
        switchMode(btn.dataset.mode, true);
      } else if (act === 'cancel-scan') {
        cancelScan();
      } else if (act === 'refresh-history') {
        loadHistory();
      } else if (act === 'delete-history-item') {
        promptDeleteHistoryItem(btn.dataset.logId);
      } else if (act === 'clear-history') {
        promptClearHistory();
      } else if (act === 'confirm-history-delete') {
        executeConfirmedHistoryDelete();
      } else if (act === 'cancel-history-delete') {
        cancelHistoryDeleteConfirm();
      } else if (act === 'toggle-history-scope') {
        toggleHistoryScope();
      } else if (act === 'refresh-status') {
        loadStatus();
      } else if (act === 'sync-index') {
        runSyncIndex(false);
      } else if (act === 'sync-index-force') {
        runSyncIndex(true);
      } else if (act === 'sync-index-retry-permanent') {
        retryPermanentFailedSync();
      } else if (act === 'refresh-urls') {
        refreshExpiredSignedUrls();
      } else if (act === 'open-img') {
        var p = btn.dataset.path;
        if (p && getFreshSignedUrl(p)) {
          S_VIS.lightboxPath = p;
          S_VIS.lightboxLabel = btn.dataset.label || 'صورة الموديل';
          renderLightbox();
        }
      } else if (act === 'close-img') {
        S_VIS.lightboxPath = null;
        S_VIS.lightboxLabel = '';
        renderLightbox();
      }
    });

    rootEl.addEventListener('change', function (ev) {
      if (!S_VIS.mounted) return;
      var t = ev.target;
      if (t && t.id === 'vs-file-input') {
        var f = t.files && t.files[0];
        t.value = '';
        if (f) handleFilePicked(f);
      }
    });
  }

  // إيقاف فوري لأي بث كاميرا عند إغلاق الصفحة أو مغادرتها (مسجّل مرة واحدة فقط)
  if (typeof window !== 'undefined' && !window.__vsGlobalCleanupBound) {
    window.__vsGlobalCleanupBound = true;
    window.addEventListener('pagehide', function () {
      stopCamera(true);
      abortAllRequests();
    });
    window.addEventListener('beforeunload', function () {
      stopCamera(true);
    });
  }

  // ---------------- الواجهة البرمجية العامة لـ SILIO_HUB ----------------
  var API = window.SILIO_VISION = {};

  API.mount = function (rootEl, ctx) {
    if (!rootEl || !ctx) return false;
    S_VIS.ctx = ctx;
    if (!isAllowedNow()) {
      API.unmount();
      return false;
    }

    // تنظيف أي موارد سابقة قبل التثبيت الجديد
    if (S_VIS.mounted) {
      stopCamera(true);
      abortAllRequests();
    }

    S_VIS.mountEpoch++;
    S_VIS.mounted = true;
    S_VIS.rootEl = rootEl;
    clearStagedImage(false);
    S_VIS.cameraSupported = hasCameraApi();
    S_VIS.cameraError = '';
    S_VIS.captureError = '';
    S_VIS.scanError = '';
    S_VIS.scanErrorStatus = 0;
    S_VIS.scanning = false;
    S_VIS.indexing = false;
    S_VIS.indexError = '';
    S_VIS.indexResult = null;
    S_VIS.historyDeletingId = '';
    S_VIS.historyConfirm = null;
    S_VIS.historyScope = 'mine';
    restoreForceSyncSession();

    bindRootListenersOnce(rootEl);
    renderShell();

    // تحميل حالة الخادم وسجل الفحوصات فقط — الفهرسة لا تُشغَّل تلقائيًا أبدًا
    loadStatus();
    loadHistory();
    return true;
  };

  API.unmount = function () {
    S_VIS.mountEpoch++;
    S_VIS.mounted = false;
    stopCamera(true);
    abortAllRequests();
    clearSignedUrls();
    clearStagedImage(false);
    S_VIS.scanning = false;
    S_VIS.scanStepText = '';
    S_VIS.scanPhase = '';
    S_VIS.scanAttempt = 0;
    S_VIS.scanRetryNote = '';
    S_VIS.scanRetryableFailure = false;
    S_VIS.scanResult = null;
    S_VIS.scanError = '';
    S_VIS.scanErrorStatus = 0;
    S_VIS.indexing = false;
    S_VIS.indexError = '';
    S_VIS.cameraError = '';
    S_VIS.historyDeletingId = '';
    S_VIS.historyConfirm = null;
    if (S_VIS.rootEl) {
      S_VIS.rootEl.innerHTML = '';
    }
  };

  API.onPermsChanged = function () {
    if (!S_VIS.mounted) return;
    if (!isAllowedNow()) {
      API.unmount();
      return;
    }
    if (S_VIS.rootEl) {
      var pb = S_VIS.rootEl.querySelector('#vs-preview-banner');
      if (pb) pb.innerHTML = renderPreviewBanner();
    }
    renderAdminPanel();
  };

  API.onLogout = function () {
    API.unmount();
    clearStoredForceSyncSession();
    S_VIS.forceCursor = null;
    S_VIS.syncSession = emptyForceSession();
    S_VIS.statusData = null;
    S_VIS.statusError = '';
    S_VIS.historyLogs = [];
    S_VIS.historyError = '';
    S_VIS.historyDeletingId = '';
    S_VIS.historyConfirm = null;
    S_VIS.historyScope = 'mine';
    S_VIS.indexResult = null;
    S_VIS.mode = 'garment';
  };

  // واجهة قراءة حالة ومراجعة تحسين الصور في الذاكرة فقط للاختبار والتدقيق (لا تملك أي تجاوز للصلاحيات)
  API.preprocessForAudit = function (file, mode) {
    return preprocessImageForScan(file, mode === 'permit' ? 'permit' : 'garment');
  };

  API.getState = function () {
    var sess = S_VIS.syncSession || emptyForceSession();
    return {
      mounted: S_VIS.mounted,
      mode: S_VIS.mode,
      cameraActive: S_VIS.cameraActive,
      facingMode: S_VIS.facingMode,
      hasImage: Boolean(S_VIS.selectedFile),
      hasPreprocessed: Boolean(S_VIS.preprocessSummary && S_VIS.preprocessSummary.applied),
      scanning: S_VIS.scanning,
      scanPhase: S_VIS.scanPhase,
      scanAttempt: S_VIS.scanAttempt,
      indexing: S_VIS.indexing,
      scanSeq: S_VIS.scanSeq,
      signedUrlCount: Object.keys(S_VIS.signedUrls).length,
      listenersBound: Boolean(S_VIS.rootEl && S_VIS.rootEl.__vsListenersBound),
      hasForceSession: Boolean(sess.active),
      unprocessedRemaining: Number(sess.unprocessedRemaining || 0),
      retryPendingCount: Array.isArray(sess.retryQueue) ? sess.retryQueue.length : 0,
      permanentFailedCount: Array.isArray(sess.permanentFailed) ? sess.permanentFailed.length : 0
    };
  };
})();
