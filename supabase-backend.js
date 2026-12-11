/* =====================================================================
   سيليو — طبقة الاتصال بـ Supabase
   تحلّ محل خلفية النسخة التجريبية (localStorage) بنفس الواجهة التي يستدعيها التطبيق:
   BE.shimDb / onAuth / signIn / signOut / reset / updatePassword / getMember /
   metaInitialized / createFirstAdmin / createAccount / removeUser / setUserEmail /
   setUserPassword / batchSet / batchDelete / المواسم.
   لا تحتوي أي مفتاح سري: فقط عنوان المشروع والمفتاح العام (anon/publishable) من supabase-config.js
   ===================================================================== */
(function () {
  'use strict';
  var resolve = window.__BERES;
  var SEAS = ['summer', 'winter'];
  var SEAS_T = ['summary', 'daily', 'models', 'log', 'settings'];
  var LEG_T = ['summary', 'daily', 'models', 'log'];
  var GLOBAL_T = ['users', 'roles', 'logins', 'plog'];
  var PAGE = 1000;

  var mk = function (code, message) { var e = new Error(message || code); e.code = code; return e; };
  var uid = function () { return (crypto.randomUUID ? crypto.randomUUID() : 'id' + Math.random().toString(36).slice(2) + Date.now().toString(36)); };
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };

  function conflictTargetFor(table) {
    if (table === 'operations_packing_cards') return 'season,id';
    if (table === 'operations_pulls' || table === 'operations_batches' || table === 'operations_audit_logs' || table === 'operations_sync_log') return 'id';
    return isSeasonT(table) ? 'season,id' : 'id';
  }

  var cfg = window.SILIO_CONFIG || {};
  var BE = { demo: false, shimDb: null, urlError: '', seasons: SEAS };

  // ---- فحوصات التهيئة: تظهر للمستخدم رسالة واضحة بدل شاشة بيضاء ----
  var urlOk = /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(String(cfg.SUPABASE_URL || '').trim());
  var keyOk = String(cfg.SUPABASE_ANON_KEY || '').length > 20 && !/PASTE|ضع_|YOUR_/i.test(cfg.SUPABASE_ANON_KEY);
  if (!urlOk || !keyOk) { BE.notConfigured = true; return resolve(BE); }
  if (!window.supabase || !window.supabase.createClient) { BE.loadError = 'مكتبة supabase-js لم تُحمَّل'; return resolve(BE); }
  if (/service_role|^sb_secret_/i.test(cfg.SUPABASE_ANON_KEY) || tokenRole(cfg.SUPABASE_ANON_KEY) === 'service_role') {
    BE.loadError = 'تم وضع مفتاح service_role في الإعدادات! استبدله فوراً بالمفتاح العام (anon / publishable) وأعد توليد المفتاح السري من لوحة Supabase لأنه لم يعد سراً.';
    return resolve(BE);
  }
  function tokenRole(k) { try { return JSON.parse(atob(k.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role; } catch (e) { return null; } }

  var URL_ = cfg.SUPABASE_URL.trim().replace(/\/$/, '');
  // جلسة لكل تابات: نخزّن الجلسة في sessionStorage حتى يستطيع كل تاب تسجيل دخول حساب مختلف
  // (المقابل: إغلاق التاب يُنهي جلسته، والفاتح في تاب آخر لا يرثها)
  var tabStorage = {
    getItem: function (k) { try { return window.sessionStorage.getItem(k); } catch (e) { return null; } },
    setItem: function (k, v) { try { window.sessionStorage.setItem(k, v); } catch (e) { } },
    removeItem: function (k) { try { window.sessionStorage.removeItem(k); } catch (e) { } }
  };
  // معرّف لكل تاب: كل تاب له مفتاح جلسة خاص به، فلا يستطيع تاب أن يمسح جلسة تاب آخر
  // (بدون هذا كان تسجيل الدخول في تاب ثانٍ يبثّ حدثاً يمسح جلسة التاب الأول)
  var TAB_SESSION_ID = (function () {
    try {
      var k = 'silio-tab-session';
      var v = window.sessionStorage.getItem(k);
      if (!v) { v = Math.random().toString(36).slice(2, 10) + Date.now().toString(36); window.sessionStorage.setItem(k, v); }
      return v;
    } catch (e) { return 't' + Math.random().toString(36).slice(2, 10); }
  })();
  var sb = window.supabase.createClient(URL_, cfg.SUPABASE_ANON_KEY.trim(), {
    // implicit: رابط استعادة كلمة المرور يعمل حتى لو فُتح من جهاز/متصفح آخر
    auth: {
      flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true,
      storage: tabStorage,
      storageKey: 'sb-' + (String(cfg.SUPABASE_URL || '').match(/^https:\/\/([a-z0-9-]+)\./) || [, 'silio'])[1] + '-auth-token-' + TAB_SESSION_ID
    }
  });
  window.sb = sb;   // يستخدمه جزء قراءة الصور بالذكاء الاصطناعي لأخذ رمز الجلسة

  // ---- أخطاء رابط الاستعادة (منتهي/غير صالح) تأتي في الـ hash ----
  (function () {
    try {
      var h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
      var q = new URLSearchParams(location.search || '');
      var ec = h.get('error_code') || h.get('error') || q.get('error_code') || q.get('error');
      if (ec) { BE.urlError = ec; history.replaceState(null, '', location.pathname); }
    } catch (e) { }
  })();

  // =====================================================================
  //  المواسم + ذاكرة التخزين المؤقت لكل جدول
  // =====================================================================
  var SEAS_CUR = (function () { var v = null; try { v = localStorage.getItem('silio-season'); } catch (e) { } return SEAS.indexOf(v) >= 0 ? v : 'summer'; })();
  var seasonCbs = [];
  var cache = {};            // table -> { id: data }   (للموسم الحالي في جداول الموسم)
  var loaded = {};           // table -> true بعد أول تحميل ناجح
  var subs = [];             // مشتركو onSnapshot
  var counts = {};           // season -> {models,summary,daily,log,settings}
  var legacyRows = null;     // نسخة من بيانات legacy (للمدير فقط)
  var epoch = 0;             // يزيد عند تبديل الموسم/الخروج لإلغاء ردود قديمة
  var signedIn = null;       // { uid, email } أو null
  var channels = [];
  var isSeasonT = function (t) { return SEAS_T.indexOf(t) >= 0; };

  function applyRow(table, id, data) { (cache[table] = cache[table] || {})[id] = data; }

  function snap(table, o) {
    var map = cache[table] || {};
    var rows = Object.keys(map).map(function (id) { return Object.assign({ id: id }, map[id]); });
    if (o && o.order) {
      var s = o.dir === 'desc' ? -1 : 1, f = o.order;
      rows.sort(function (a, b) { return (a[f] > b[f] ? 1 : a[f] < b[f] ? -1 : 0) * s; });
      if (o.limit) rows = rows.slice(0, o.limit);
    } else rows.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    return {
      docs: rows.map(function (r) {
        return { id: r.id, data: function () { var c = Object.assign({}, r); delete c.id; return clone(c); } };
      })
    };
  }
  function emit(table) {
    subs.filter(function (s) { return s.table === table; }).forEach(function (s) {
      setTimeout(function () { try { s.cb(snap(table, s.o)); } catch (e) { console.error(e); } }, 0);
    });
  }
  function emitErr(table, err) {
    subs.filter(function (s) { return s.table === table && s.eb; }).forEach(function (s) { setTimeout(function () { s.eb(err); }, 0); });
  }

  // ---- تحويل صف قاعدة البيانات <-> مستند التطبيق ----
  function rowToDoc(table, r) {
    if (table === 'users') {
      var d = r.data;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = {}; } }   // data مخزّنة كنص JSON
      if (!d || typeof d !== 'object' || Array.isArray(d)) d = {};
      var doc = Object.assign({}, d, { role: r.role || 'v', off: !!r.off, is_super_admin: r.is_super_admin === true });
      // اسم المستخدم (البريد) قد يكون ناقصاً في data: نعوّضه حتى لا ينكسر العرض والفرز
      var nm = (typeof doc.u === 'string' && doc.u.trim()) ? doc.u
             : (typeof doc.email === 'string' && doc.email.trim()) ? doc.email
             : (signedIn && signedIn.uid === r.id && signedIn.email) ? signedIn.email
             : '(بدون بريد) ' + String(r.id || '').slice(0, 8);
      doc.u = String(nm).trim();
      return doc;
    }
    if (table === 'logins' || table === 'plog') return Object.assign({}, r.data || {}, { ts: Number(r.ts) });
    return r.data || {};
  }
  function docToRow(table, id, d) {
    d = clone(d);
    if (table === 'users') {
      var role = d.role, off = !!d.off; delete d.role; delete d.off; delete d.is_super_admin;
      return { id: id, role: role || 'v', off: off, data: d };
    }
    if (table === 'logins' || table === 'plog') return { id: id, ts: Number(d.ts) || Date.now(), data: d };
    if (isSeasonT(table)) return { season: SEAS_CUR, id: id, data: d };
    return { id: id, data: d };
  }

  // ---- قراءة كل صفوف جدول (مع تقسيم الصفحات: الحد الافتراضي 1000 صف لكل طلب) ----
  async function fetchAll(table, season) {
    var out = [], from = 0, sel = table === 'users' ? 'id,role,off,is_super_admin,data' : (table === 'logins' || table === 'plog') ? 'id,ts,data' : 'id,data';
    for (; ;) {
      var q = sb.from(table).select(sel);
      if (season) q = q.eq('season', season);
      q = q.order('id', { ascending: true }).range(from, from + PAGE - 1);
      var r = await q;
      if (r.error) throw r.error;
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < PAGE) break;
      from += PAGE;
    }
    return out;
  }

  async function loadTable(table) {
    var my = epoch;
    try {
      var rows = await fetchAll(table, isSeasonT(table) ? SEAS_CUR : null);
      if (my !== epoch) return;                    // تغيّر الموسم أثناء التحميل: نتجاهل
      var m = {};
      rows.forEach(function (r) { m[r.id] = rowToDoc(table, r); });
      cache[table] = m; loaded[table] = true; emit(table);
    } catch (e) {
      if (my !== epoch) return;
      // لا نُفرغ الذاكرة عند الفشل؛ نبلّغ الواجهة فقط
      cache[table] = cache[table] || {}; emitErr(table, e);
    }
  }

  // ---- المزامنة الفورية بين المستخدمين ----
  function startRealtime() {
    stopRealtime();
    GLOBAL_T.concat(SEAS_T).forEach(function (t) {
      var ch = sb.channel('silio-' + t).on('postgres_changes', { event: '*', schema: 'public', table: t }, function (p) { onChange(t, p); });
      ch.subscribe(function (status) {
        if (status === 'SUBSCRIBED' && loaded[t]) loadTable(t);   // بعد إعادة الاتصال: أعد التحميل لسدّ أي فجوة
      });
      channels.push(ch);
    });
  }
  // شبكة أمان: فحص دوري رخيص كل دقيقة لو ضاعت أي حزمة من المزامنة الفورية
  var safetyTimer = null;
  function startSafetyPoll() {
    if (safetyTimer) return;
    safetyTimer = setInterval(function () {
      try {
        if (!signedIn || document.visibilityState !== 'visible') return;
        SEAS_T.forEach(function (t) {
          sb.from(t).select('id', { count: 'exact', head: true }).eq('season', SEAS_CUR).then(function (r) {
            if (!r || r.error || r.count == null) return;
            var known = cache[t] ? Object.keys(cache[t]).length : 0;
            if (r.count !== known) loadTable(t);
          }).catch(function () {});
        });
      } catch (e) {}
    }, 60000);
  }

  function stopRealtime() { channels.forEach(function (c) { try { sb.removeChannel(c); } catch (e) { } }); channels = []; }
  function onChange(t, p) {
    try {
      var type = p.eventType, n = p.new || {}, o = p.old || {};
      if (isSeasonT(t)) {
        var s = (type === 'DELETE' ? o.season : n.season);
        refreshCountsSoon();
        if (s && s !== SEAS_CUR) return;           // تغيير في موسم آخر
      }
      if (type === 'DELETE') { if (cache[t]) delete cache[t][o.id]; }
      else if (n.data === undefined) { loadTable(t); return; }       // حمولة كبيرة قُصّت: أعد التحميل
      else applyRow(t, n.id, rowToDoc(t, n));
      emit(t);
    } catch (e) { loadTable(t); }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && signedIn) Object.keys(loaded).forEach(loadTable);
  });

  // ---- عدّادات المواسم (متزامنة للواجهة، تُحدَّث في الخلفية) ----
  var cTimer = null;
  function refreshCountsSoon() { clearTimeout(cTimer); cTimer = setTimeout(refreshCounts, 800); }
  async function refreshCounts() {
    if (!signedIn) return;
    try {
      var seasons = SEAS.concat(['legacy']), next = {};
      await Promise.all(seasons.map(async function (s) {
        var c = {};
        await Promise.all(SEAS_T.map(async function (t) {
          var r = await sb.from(t).select('id', { count: 'exact', head: true }).eq('season', s);
          c[t] = r.error ? 0 : (r.count || 0);
        }));
        next[s] = c;
      }));
      counts = next;
    } catch (e) { }
  }
  var zero = function () { return { models: 0, summary: 0, daily: 0, log: 0, settings: 0 }; };
  BE.season = function () { return SEAS_CUR; };
  BE.onSeason = function (f) { seasonCbs.push(f); };
  BE.seasonCounts = function (s) { return Object.assign(zero(), (counts[s] || {})); };
  BE.legacyInfo = function () {
    var c = Object.assign(zero(), counts.legacy || {});
    var total = c.models + c.summary + c.daily + c.log, hs = c.settings > 0;
    return { pending: total > 0 || hs, counts: { summary: c.summary, daily: c.daily, models: c.models, log: c.log }, hasSettings: hs, total: total };
  };
  BE.setSeason = function (s) {
    if (SEAS.indexOf(s) < 0 || s === SEAS_CUR) return false;
    SEAS_CUR = s; try { localStorage.setItem('silio-season', s); } catch (e) { }
    epoch++;
    SEAS_T.forEach(function (t) { cache[t] = {}; });   // نفرّغ فوراً حتى لا تظهر بيانات الموسم السابق
    seasonCbs.forEach(function (f) { try { f(s); } catch (e) { } });
    SEAS_T.forEach(function (t) { if (loaded[t] || subs.some(function (x) { return x.table === t; })) loadTable(t); });
    refreshCounts();
    return true;
  };
  BE.legacyExport = function () {
    var r = function (t) { return Object.entries((legacyRows && legacyRows[t]) || {}).map(function (kv) { return Object.assign({ id: kv[0] }, kv[1]); }); };
    var st = (legacyRows && legacyRows.settings && legacyRows.settings.main) || {};
    return { app: 'silio', kind: 'legacy-unassigned-before-season-assign', savedAt: new Date().toISOString(),
      summary: r('summary'), transfers: r('log'), daily: r('daily'), models: r('models'), settings: st };
  };
  BE.prepareLegacy = async function () {            // يُحمِّل نسخة legacy قبل التصدير/النقل (للمدير)
    legacyRows = {};
    for (var i = 0; i < SEAS_T.length; i++) {
      var t = SEAS_T[i], rows = await fetchAll(t, 'legacy'), m = {};
      rows.forEach(function (x) { m[x.id] = x.data; }); legacyRows[t] = m;
    }
  };
  BE.assignLegacy = async function (target) {
    if (SEAS.indexOf(target) < 0) throw mk('invalid_argument', 'موسم غير معروف');
    await refreshCounts();
    var inf = BE.legacyInfo();
    if (!inf.pending) throw mk('not-found', 'لا توجد بيانات سابقة بانتظار تحديد الموسم');
    var r = await sb.rpc('silio_assign_legacy', { target: target });   // نقل ذرّي: إما كله أو لا شيء
    if (r.error) {
      var m = r.error.message || '';
      if (/conflict/.test(m)) throw mk('conflict', 'تعارض في المعرّفات — لم يتم نقل أي شيء');
      throw errOf(r.error);
    }
    var moved = Object.assign({ summary: 0, daily: 0, models: 0, log: 0 }, (r.data && r.data.moved) || {});
    await Promise.all(SEAS_T.map(function (t) { return loadTable(t); }));
    await refreshCounts();
    return { moved: moved, settings: inf.hasSettings };
  };

  // =====================================================================
  //  واجهة المستندات (تحاكي ما يستعمله التطبيق: collection/doc/set/update/delete/onSnapshot/orderBy)
  // =====================================================================
  function listen(table, o, cb, eb) {
    var s = { table: table, o: o, cb: cb, eb: eb }; subs.push(s);
    if (loaded[table]) setTimeout(function () { cb(snap(table, o)); }, 0);
    else if (!inflight[table]) { inflight[table] = true; loadTable(table).finally(function () { inflight[table] = false; }); }
    return function () { var i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); };
  }
  var inflight = {};
  function errOf(e) {   // يوحّد رسائل الصلاحيات مع ما تتوقعه الواجهة
    if (!e) return mk('error', 'error');
    if (e.code === '42501' || /row-level security|permission denied/i.test(e.message || '')) return mk('permission-denied', 'ليست لديك صلاحية');
    var x = new Error(e.message || String(e)); x.code = e.code || 'error'; return x;
  }
  async function writeRow(table, id, d, merge) {
    var cur = (cache[table] || {})[id];
    var doc = d;
    if (merge) {
      if (!cur) {                                   // ليس في الذاكرة: نقرأه من الخادم
        var q = sb.from(table).select(table === 'users' ? 'id,role,off,is_super_admin,data' : (table === 'logins' || table === 'plog') ? 'id,ts,data' : 'id,data').eq('id', id);
        if (isSeasonT(table)) q = q.eq('season', SEAS_CUR);
        var g = await q.maybeSingle();
        if (g.error) throw errOf(g.error);
        if (!g.data) throw mk('not-found', 'السجل غير موجود');
        cur = rowToDoc(table, g.data);
      }
      doc = Object.assign({}, cur, d);
    }
    var row = docToRow(table, id, doc);
    // بدون .select(): طلب RETURNING يستلزم سياسة SELECT على الصف (مثلاً المستخدم المعدّل لا يقرأ logins)
    // وانتهاك RLS في الإدراج/التحديث يُرجع خطأ صريحاً (42501) فلا حاجة للتحقق من عدد الصفوف.
    // جدول logins للإضافة فقط (بدون سياسة UPDATE)، لذا نستخدم insert المباشر عند عدم الدمج لتجنب 403 من UPSERT.
    // جدول models محمي بـ BEFORE INSERT trigger (model_images_protected)؛ لذا عند التحديث (merge=true) نستخدم UPDATE المباشر (PATCH) لتجنب تفعيل BEFORE INSERT على موديل له صور.
    var r;
    if (!merge && table === 'logins') {
      r = await sb.from(table).insert(row);
    } else if (merge && table === 'models') {
      var updRow = Object.assign({}, row);
      delete updRow.id;
      delete updRow.season;
      r = await sb.from(table).update(updRow).eq('id', id).eq('season', SEAS_CUR);
    } else {
      r = await sb.from(table).upsert(row, { onConflict: conflictTargetFor(table) });
    }
    if (r.error) throw errOf(r.error);
    applyRow(table, id, clone(doc)); emit(table);
    if (isSeasonT(table)) refreshCountsSoon();
  }
  var shimDb = {
    collection: function (t) {
      return {
        doc: function (id) {
          var i = id || uid();
          return {
            id: i,
            set: function (d) { return writeRow(t, i, d, false); },
            update: function (d) { return writeRow(t, i, d, true); },
            delete: async function () {
              var q = sb.from(t).delete().eq('id', i);
              if (isSeasonT(t)) q = q.eq('season', SEAS_CUR);
              var r = await q.select('id');
              if (r.error) throw errOf(r.error);
              if (!r.data || !r.data.length) {
                if (cache[t] && cache[t][i] === undefined) return;      // غير موجود أصلاً
                throw mk('permission-denied', 'ليست لديك صلاحية');
              }
              if (cache[t]) delete cache[t][i]; emit(t);
              if (isSeasonT(t)) refreshCountsSoon();
            }
          };
        },
        onSnapshot: function (f, e) { return listen(t, {}, f, e); },
        orderBy: function (fl, dir) { return { limit: function (k) { return { onSnapshot: function (f, e) { return listen(t, { order: fl, dir: dir, limit: k }, f, e); } }; } }; }
      };
    }
  };
  BE.shimDb = shimDb;
  BE.flush = function () { return true; };    // الحفظ يتم فوراً على الخادم مع كل تعديل
  BE.stopAll = function () { stopRealtime(); };

  // ---- صور الموديلات: الوصول الكامل يمر عبر دالة Edge المحمية (model-images) لا عبر Storage مباشرة ----
  var IMG_BUCKET = 'model-images';
  async function modelImagesFn(body) {
    var r;
    try { r = await sb.functions.invoke('model-images', { body: body }); }
    catch (e) { throw mk('fn_unavailable', 'تعذّر الاتصال بخدمة صور الموديلات (model-images)'); }
    if (r.error) {
      var ctx = r.error.context, payload = null;
      try { payload = ctx && ctx.json ? await ctx.json() : null; } catch (e) { }
      var code = (payload && payload.error) || '';
      var msg = (payload && payload.message) || r.error.message || 'error';
      var st = ctx && ctx.status;
      if (code === 'bucket-missing' || /bucket.*not found/i.test(msg)) throw mk('bucket-missing', msg);
      if (code === 'permission-denied' || code === 'forbidden' || st === 403 || st === 401) throw mk('permission-denied', msg || 'ليست لديك صلاحية');
      if (code) throw mk(code, msg);
      if (st === 404 || /Failed to send a request|FunctionsFetchError|not found/i.test(msg)) throw mk('fn_unavailable', 'دالة model-images غير منشورة');
      throw mk('storage-error', msg);
    }
    return r.data;
  }
  function updateModelImageCache(modelId, res) {
    var cur = (cache.models || {})[modelId];
    if (cur && res) {
      var patch = { imgOld: Array.isArray(res.imgOld) ? res.imgOld : (cur.imgOld || []) };
      if (res.img !== undefined) patch.img = res.img;
      if (res.permitImg !== undefined) patch.permitImg = res.permitImg;
      var next = Object.assign({}, cur, patch);
      applyRow('models', modelId, clone(next));
      emit('models');
    }
  }
  BE.imgPath = function (modelId, slot) { return SEAS_CUR + '/' + modelId + '/' + slot + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.jpg'; };
  BE.imgPut = async function (path, blob, opts) {
    if (typeof path !== 'string' || path.indexOf(SEAS_CUR + '/') !== 0) throw mk('invalid_argument', 'مسار الصورة لا يطابق الموسم الحالي');
    var parts = path.split('/');
    var modelId = (opts && opts.modelId) || parts[1] || '';
    var slot = (opts && opts.slot) || String(parts[2] || '').split('-')[0] || 'main';
    var fd = new FormData();
    fd.append('action', 'upload-slot');
    fd.append('season', SEAS_CUR);
    fd.append('modelId', modelId);
    fd.append('slot', slot);
    fd.append('idempotencyKey', (opts && opts.idempotencyKey) || uid());
    if (opts && opts.batchKey) fd.append('batchKey', opts.batchKey);
    fd.append('file', blob, 'image.jpg');
    var d = await modelImagesFn(fd);
    return d.path;
  };
  BE.imgSaveBundle = async function (opts) {
    var modelId = opts && opts.modelId, kind = opts && opts.kind, files = opts && opts.files, batchKey = (opts && opts.batchKey) || uid();
    if (!modelId || (kind !== 'set' && kind !== 'one' && kind !== 'permit') || !files) throw mk('invalid_argument', 'بيانات حفظ الصورة غير مكتملة');
    var reqSlots = kind === 'set' ? ['full', 'top', 'bottom'] : kind === 'one' ? ['full', 'main'] : ['permit'];
    var totalBytes = 0;
    reqSlots.forEach(function (sl) { if (!files[sl]) throw mk('invalid_argument', 'الخانة المطلوبة مفقودة: ' + sl); totalBytes += files[sl].size || 0; });
    var res;
    if (totalBytes <= 12 * 1024 * 1024) {
      var fd = new FormData();
      fd.append('action', 'upload-and-commit');
      fd.append('season', SEAS_CUR);
      fd.append('modelId', modelId);
      fd.append('kind', kind);
      fd.append('batchKey', batchKey);
      reqSlots.forEach(function (sl) { fd.append(sl, files[sl], sl + '.jpg'); });
      res = await modelImagesFn(fd);
    } else {
      var slotsOut = {};
      for (var i = 0; i < reqSlots.length; i++) {
        var sl = reqSlots[i];
        var sfd = new FormData();
        sfd.append('action', 'upload-slot');
        sfd.append('season', SEAS_CUR);
        sfd.append('modelId', modelId);
        sfd.append('slot', sl);
        sfd.append('batchKey', batchKey);
        sfd.append('idempotencyKey', batchKey + ':' + sl);
        sfd.append('file', files[sl], sl + '.jpg');
        var sr = await modelImagesFn(sfd);
        slotsOut[sl] = sr.path;
      }
      res = await modelImagesFn({ action: 'commit-bundle', season: SEAS_CUR, modelId: modelId, batchKey: batchKey, kind: kind, slots: slotsOut });
    }
    updateModelImageCache(modelId, res);
    return res;
  };
  BE.imgSavePermit = async function (opts) {
    var modelId = opts && opts.modelId, file = opts && (opts.file || (opts.files && opts.files.permit)), batchKey = (opts && opts.batchKey) || uid();
    if (!modelId || !file) throw mk('invalid_argument', 'بيانات حفظ صورة إذن الموديل غير مكتملة');
    return BE.imgSaveBundle({ modelId: modelId, kind: 'permit', files: { permit: file }, batchKey: batchKey });
  };
  BE.imgRemove = async function (modelId, batchKey, target) {
    var body = { action: 'remove-images', season: SEAS_CUR, modelId: modelId, batchKey: batchKey || uid() };
    if (target && target !== 'img') body.target = target;
    var res = await modelImagesFn(body);
    updateModelImageCache(modelId, res);
    return res;
  };
  BE.imgRemovePermit = async function (modelId, batchKey) {
    return BE.imgRemove(modelId, batchKey, 'permit');
  };
  var imgBatchQueues = {};
  function flushImgQueue(key) {
    var q = imgBatchQueues[key];
    delete imgBatchQueues[key];
    if (!q || !q.items.length) return;
    var items = q.items.slice(0);
    var paths = [];
    var seen = {};
    items.forEach(function (it) { if (!seen[it.path]) { seen[it.path] = 1; paths.push(it.path); } });
    for (var i = 0; i < paths.length; i += 50) {
      (function (chunk) {
        var chunkSet = {};
        chunk.forEach(function (p) { chunkSet[p] = 1; });
        var chunkItems = items.filter(function (it) { return chunkSet[it.path]; });
        var body = { action: 'resolve-image-urls', paths: chunk, context: q.context || 'auto' };
        if (q.season) body.season = q.season;
        modelImagesFn(body).then(function (d) {
          var urls = (d && d.urls) || {}, denied = (d && d.denied) || {}, missing = (d && d.missing) || {};
          chunkItems.forEach(function (it) {
            var u = urls[it.path];
            if (u && u.signedUrl) it.res(u.signedUrl);
            else if (denied[it.path]) it.rej(mk('permission-denied', 'ليست لديك صلاحية عرض هذه الصورة'));
            else if (missing[it.path]) it.rej(mk('not-found', 'الصورة غير موجودة'));
            else it.rej(mk('not-found', 'تعذّر حل رابط الصورة'));
          });
        }, function (e) {
          chunkItems.forEach(function (it) { it.rej(e); });
        });
      })(paths.slice(i, i + 50));
    }
  }
  BE.imgUrl = function (path, opts) {
    var season = (opts && opts.season) || '';
    var context = (opts && opts.context) || 'auto';
    var key = season + '|' + context;
    return new Promise(function (res, rej) {
      var q = imgBatchQueues[key];
      if (!q) {
        q = imgBatchQueues[key] = { season: season || null, context: context, items: [] };
        Promise.resolve().then(function () { flushImgQueue(key); });
      }
      q.items.push({ path: path, res: res, rej: rej });
    });
  };

  async function chunked(table, rows, conflict) {
    for (var i = 0; i < rows.length; i += 200) {
      var r = await sb.from(table).upsert(rows.slice(i, i + 200), { onConflict: conflict });
      if (r.error) throw errOf(r.error);
    }
  }
  BE.batchSet = async function (items) {
    var by = {};
    items.forEach(function (it) { (by[it[0]] = by[it[0]] || []).push(docToRow(it[0], it[1], it[2])); });
    var tables = Object.keys(by);
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i];
      await chunked(t, by[t], conflictTargetFor(t));
      by[t].forEach(function (r) { applyRow(t, r.id, clone(r.data)); });
      emit(t);
    }
    refreshCountsSoon();
  };
  BE.batchDelete = async function (table, ids) {
    for (var i = 0; i < ids.length; i += 200) {
      var part = ids.slice(i, i + 200);
      var q = sb.from(table).delete().in('id', part);
      if (isSeasonT(table)) q = q.eq('season', SEAS_CUR);
      var r = await q.select('id');
      if (r.error) throw errOf(r.error);
      if ((r.data || []).length < part.length) {
        var have = {}; (r.data || []).forEach(function (x) { have[x.id] = 1; });
        var denied = part.some(function (id) { return !have[id] && cache[table] && cache[table][id] !== undefined; });
        if (denied) { await loadTable(table); throw mk('permission-denied', 'ليست لديك صلاحية لحذف بعض السجلات'); }
      }
      part.forEach(function (id) { if (cache[table]) delete cache[table][id]; });
    }
    emit(table); refreshCountsSoon();
  };

  // =====================================================================
  //  المصادقة
  // =====================================================================
  var authCb = null, recovering = false, recoveryCb = null, lastUid = undefined, authReady = false;
  try { recovering = /type=recovery/.test(location.hash || ''); } catch (e) { }

  function authErr(e) {
    if (!e) return mk('error', 'error');
    var code = e.code || '';
    if (!code && /Failed to fetch|NetworkError|network/i.test(e.message || '')) code = 'network';
    if (!code && /Invalid login credentials/i.test(e.message || '')) code = 'invalid_credentials';
    if (!code && /already registered/i.test(e.message || '')) code = 'user_already_exists';
    if (!code && /Email not confirmed/i.test(e.message || '')) code = 'email_not_confirmed';
    if (!code && /rate limit/i.test(e.message || '')) code = 'over_request_rate_limit';
    var x = new Error(e.message || code); x.code = code || 'error'; return x;
  }
  function fire(user) {
    var key = user ? user.uid : null;
    if (authReady && key === lastUid) return;
    lastUid = key; authReady = true;
    if (user) {
      loaded = {}; cache = {}; epoch++; startRealtime(); startSafetyPoll();
      var done = function () { if (lastUid === key) authCb && authCb(user); };
      Promise.race([refreshCounts(), new Promise(function (r) { setTimeout(r, 3000); })]).then(done, done);
    } else {
      stopRealtime(); loaded = {}; cache = {}; counts = {}; legacyRows = null; epoch++; subs.length = 0;
      setTimeout(function () { authCb && authCb(null); }, 0);
    }
  }
  function syncThisTabSession() {
    // خارج callback الحدث (تفادي القفل الداخلي)، ثم قرار الواجهة من مخزن هذا التاب فقط
    setTimeout(function () {
      sb.auth.getSession().then(function (r) {
        var s = r && r.data && r.data.session;
        if (s && s.user) { signedIn = { uid: s.user.id, email: s.user.email }; if (authCb) fire(signedIn); }
        else { signedIn = null; if (authCb) fire(null); }
      }, function () { });
    }, 0);
  }
  sb.auth.onAuthStateChange(function (event, session) {
    // ملاحظة: لا نستدعي أي دالة من supabase داخل هذا الـ callback مباشرة (لتفادي القفل الداخلي)
    if (event === 'PASSWORD_RECOVERY') {
      recovering = true; try { recoveryCb && setTimeout(recoveryCb, 0); } catch (e) { }
      signedIn = session && session.user ? { uid: session.user.id, email: session.user.email } : null;
      return;                                        // لا ندخل التطبيق أثناء تعيين كلمة المرور
    }
    // كل تاب له جلسته: أي حدث قادم من تاب آخر لا يغيّر واجهة هذا التاب.
    // نقرأ الجلسة من مخزن هذا التاب نفسه ونبني الواجهة عليها فقط.
    if (event === 'SIGNED_OUT' || (session && session.user)) {
      if (recovering && session && session.user) return;  // جلسة الاستعادة لا تفتح التطبيق
      syncThisTabSession();
      return;
    }
    if (event === 'INITIAL_SESSION') { syncThisTabSession(); }
  });
  BE.onAuth = function (f) {
    authCb = f;
    sb.auth.getSession().then(function (r) {
      var s = r && r.data && r.data.session;
      if (s && s.user) { signedIn = { uid: s.user.id, email: s.user.email }; if (!recovering) fire(signedIn); }
      else { signedIn = null; fire(null); }
    }).catch(function () { fire(null); });
  };
  BE.onRecovery = function (f) { recoveryCb = f; if (recovering && signedIn) setTimeout(f, 0); };
  BE.isRecovering = function () { return recovering; };

  BE.signIn = async function (e, p) {
    var r = await sb.auth.signInWithPassword({ email: String(e).trim().toLowerCase(), password: p });
    if (r.error) throw authErr(r.error);
  };
  BE.signOut = async function () {
    try { await sb.auth.signOut(); } catch (e) { }
    signedIn = null; fire(null);
  };
  BE.reset = async function (email) {
    var redirect = location.origin + location.pathname;
    var r = await sb.auth.resetPasswordForEmail(String(email).trim().toLowerCase(), { redirectTo: redirect });
    if (r.error) throw authErr(r.error);
  };
  BE.updatePassword = async function (p) {
    var r = await sb.auth.updateUser({ password: p });
    if (r.error) throw authErr(r.error);
    recovering = false;
    try { history.replaceState(null, '', location.pathname); } catch (e) { }
    await BE.signOut();                               // يعود المستخدم لشاشة الدخول بكلمته الجديدة
  };

  BE.getMember = async function (id) {
    var r = await sb.from('users').select('id,role,off,is_super_admin,data').eq('id', id).maybeSingle();
    if (r.error) throw errOf(r.error);
    if (!r.data) return null;
    var d = r.data.data || {};
    return { u: d.u || (signedIn && signedIn.email) || '', role: r.data.role, off: !!r.data.off, is_super_admin: r.data.is_super_admin === true, perms: d.perms || null, acts: d.acts || null, tpl: d.tpl || null };
  };
  BE.metaInitialized = async function () {
    var r = await sb.rpc('silio_initialized');
    if (r.error) throw r.error;
    return !!r.data;
  };

  // ---- الدالة الخادمية admin-users (تحتاج Service Role على الخادم فقط) ----
  async function adminFn(body) {
    var r;
    try { r = await sb.functions.invoke('admin-users', { body: body }); }
    catch (e) { var x = new Error(e.message || 'network'); x.code = 'fn_unavailable'; throw x; }
    if (r.error) {
      var ctx = r.error.context, payload = null;
      try { payload = ctx && ctx.json ? await ctx.json() : null; } catch (e) { }
      if (payload && payload.error) throw mk(payload.error, payload.message || payload.error);
      var st = ctx && ctx.status;
      if (st === 404 || /Failed to send a request|FunctionsFetchError|not found/i.test(r.error.message || '')) throw mk('fn_unavailable', 'دالة admin-users غير منشورة');
      throw mk('error', r.error.message || 'error');
    }
    return r.data;
  }
  BE.createFirstAdmin = async function (email, password) {
    email = String(email).trim().toLowerCase();
    try {
      await adminFn({ action: 'bootstrap', email: email, password: password });
      await BE.signIn(email, password);
      var s = (await sb.auth.getSession()).data.session; return s.user.id;
    } catch (e) {
      if (e.code !== 'fn_unavailable') throw e;
    }
    // بديل بدون الدالة: تسجيل حساب عادي ثم المطالبة بدور المدير (يتطلب إيقاف Confirm email)
    var r = await sb.auth.signUp({ email: email, password: password });
    if (r.error) throw authErr(r.error);
    if (!r.data.session) throw mk('email_confirmation_required', 'confirm email');
    var c = await sb.rpc('silio_claim_first_admin');
    if (c.error) throw mk(/already_initialized/.test(c.error.message || '') ? 'already_initialized' : (c.error.code || 'error'), c.error.message);
    return r.data.user.id;
  };
  BE.createAccount = async function (email, password) {
    email = String(email).trim().toLowerCase();
    try { var r = await adminFn({ action: 'create_user', email: email, password: password }); return r.id; }
    catch (e) { if (e.code !== 'fn_unavailable') throw e; }
    // بديل بدون الدالة: عميل مؤقت لا يحفظ جلسة حتى لا يتبدّل المستخدم الحالي
    var tmp = window.supabase.createClient(URL_, cfg.SUPABASE_ANON_KEY.trim(),
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'silio-tmp-signup' } });
    var s = await tmp.auth.signUp({ email: email, password: password });
    if (s.error) throw authErr(s.error);
    if (s.data.user && s.data.user.identities && s.data.user.identities.length === 0) throw mk('user_already_exists', 'exists');
    if (!s.data.session) throw mk('email_confirmation_required', 'confirm email');
    return s.data.user.id;
  };
  var needFn = function (e) { if (e.code === 'fn_unavailable') throw mk('fn_unavailable', 'هذه العملية تتطلب نشر دالة admin-users على Supabase (راجع ملف التعليمات).'); throw e; };
  BE.removeUser = async function (id) { try { await adminFn({ action: 'delete_user', id: id }); } catch (e) { needFn(e); } delete (cache.users || {})[id]; emit('users'); };
  BE.setUserEmail = async function (id, email) { try { await adminFn({ action: 'set_email', id: id, email: email }); } catch (e) { needFn(e); } };
  BE.setUserPassword = async function (id, p) { try { await adminFn({ action: 'set_password', id: id, password: p }); } catch (e) { needFn(e); } };

  // ---- دوال تشغيل الإسبانية المدمجة (OPERATIONS RPCs) ----
  BE.sb = sb;
  BE.opsPostBatch = async function (season, batchId, recordIds, recordsJson, userName) {
    var r = await sb.rpc('ops_rpc_post_batch', {
      p_season: season || SEAS_CUR,
      p_batch_id: String(batchId || ('batch_' + Date.now())),
      p_record_ids: recordIds || [],
      p_records_json: recordsJson || [],
      p_user_name: userName || (signedIn && signedIn.email) || 'مستخدم سيليو'
    });
    if (r.error) throw r.error;
    return r.data;
  };
  BE.opsRollbackBatch = async function (season, batchId, userName) {
    var r = await sb.rpc('ops_rpc_rollback_last_batch', {
      p_season: season || SEAS_CUR,
      p_batch_id: batchId ? String(batchId) : null,
      p_user_name: userName || (signedIn && signedIn.email) || 'مستخدم سيليو'
    });
    if (r.error) throw r.error;
    return r.data;
  };
  BE.opsSyncModelCard = async function (season, modelCode, modelJson) {
    var r = await sb.rpc('ops_rpc_sync_model_from_silio', {
      p_season: season || SEAS_CUR,
      p_model_code: String(modelCode),
      p_model_json: modelJson || {}
    });
    if (r.error) throw r.error;
    return r.data;
  };

  resolve(BE);
})();
