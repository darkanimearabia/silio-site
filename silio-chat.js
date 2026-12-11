/* =====================================================================
   سيليو — الشات (غرفة عامة لكل الأعضاء + محادثات خاصة 1:1 + مرفقات + بحث)
   • كل قواعد الوصول في قاعدة البيانات: chat_can_read(room_id) وحدها تحكم
     قراءة الرسائل والمرفقات وملفات التخزين. الواجهة لا تقرر صلاحية أبداً.
   • الواجهة: بطاقة على الشاشة الرئيسية مع عدّاد غير المقروء، ونافذة محادثة.
   ===================================================================== */
(function () {
  'use strict';

  var CH = window.SILIO_CHAT = {};

  var MAX_FILE = 26214400;          // 25 م.ب — مطابق لحد المخزن والسياسة
  var MAX_FILES = 3;
  var IMG = /^image\/(jpeg|png|webp|gif)$/i;
  var VID = /^video\/(mp4|webm)$/i;

  var STATE = {
    ctx: null, sb: null, uid: null, email: '', admin: false,
    room: null, roomKind: '', roomTitle: '',
    rooms: [], members: [], names: {},
    msgs: [], unread: {}, online: {},
    q: '', results: null, searching: false,
    pending: [], sending: false,
    chan: null, pres: null, started: false, ready: false,
    err: ''
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtSize(b) {
    var v = Number(b) || 0;
    if (v >= 1048576) return (v / 1048576).toFixed(v >= 10485760 ? 0 : 1) + ' م.ب';
    if (v >= 1024) return (v / 1024).toFixed(0) + ' ك.ب';
    return v + ' بايت';
  }
  function fmtTime(ts) {
    if (!ts) return '';
    var d = new Date(ts), now = new Date();
    var same = d.toDateString() === now.toDateString();
    var t = d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', hour12: true });
    if (same) return t;
    var days = Math.floor((now - d) / 86400000);
    if (days < 7) return d.toLocaleDateString('ar-EG', { weekday: 'long' }) + ' ' + t;
    return d.toLocaleDateString('ar-EG', { day: '2-digit', month: '2-digit' }) + ' ' + t;
  }
  function nameOf(uid) {
    if (!uid) return 'عضو';
    if (uid === STATE.uid) return 'أنت';
    var n = STATE.names[uid];
    if (!n) return 'عضو';
    return String(n).split('@')[0];
  }
  function initial(uid) {
    var n = uid === STATE.uid ? 'أ' : nameOf(uid);
    return esc(n.charAt(0).toUpperCase());
  }
  function el(id) { return document.getElementById(id); }
  function backdrop() { return el('chatBackdrop'); }

  /* ------------------------------------------------------------ shell --- */
  function shellHtml() {
    return '' +
      '<div class="chat-modal" role="dialog" aria-modal="true" aria-label="الشات">' +
        '<div class="chat-head">' +
          '<div class="chat-head-title">' +
            '<span class="chat-head-ico">' + (CH.svg || '') + '</span>' +
            '<div><h2>الشات</h2><p>غرفة جماعية لكل الأعضاء، ومحادثات خاصة بينك وبين أي عضو</p></div>' +
          '</div>' +
          '<div class="chat-head-actions">' +
            '<input type="search" id="chatSearch" class="chat-search" placeholder="ابحث في كل محادثاتك…" autocomplete="off">' +
            '<button type="button" class="chat-btn" data-chat-act="close">إغلاق</button>' +
          '</div>' +
        '</div>' +
        '<div class="chat-layout">' +
          '<aside class="chat-side">' +
            '<button type="button" class="chat-room chat-room--public" data-chat-room="public">' +
              '<span class="chat-room-name">الشات العام</span>' +
              '<span class="chat-room-meta">كل الأعضاء</span>' +
              '<span class="chat-badge" id="chatPublicBadge" hidden></span>' +
            '</button>' +
            '<div class="chat-side-head"><span>محادثات خاصة</span>' +
              '<button type="button" class="chat-btn chat-btn--sm" data-chat-act="newdm">+ جديدة</button></div>' +
            '<div id="chatDmList" class="chat-dm-list"></div>' +
            '<div id="chatNewDm" class="chat-newdm" hidden></div>' +
          '</aside>' +
          '<section class="chat-main">' +
            '<div class="chat-main-head">' +
              '<div class="chat-main-title" id="chatMainTitle">الشات العام</div>' +
              '<div class="chat-main-sub" id="chatMainSub">كل الأعضاء المفعّلين</div>' +
            '</div>' +
            '<div class="chat-scroll" id="chatScroll"><div class="chat-loading">جارٍ التحميل…</div></div>' +
            '<div class="chat-composer">' +
              '<div class="chat-chips" id="chatChips"></div>' +
              '<div class="chat-composer-row">' +
                '<button type="button" class="chat-btn chat-btn--ico" data-chat-act="attach" title="إرفاق ملف">📎</button>' +
                '<input type="file" id="chatFile" multiple hidden>' +
                '<textarea id="chatText" class="chat-text" rows="1" placeholder="اكتب رسالة… (Enter للإرسال، Shift+Enter لسطر جديد)"></textarea>' +
                '<button type="button" class="chat-btn chat-btn--send" data-chat-act="send" id="chatSend">إرسال</button>' +
              '</div>' +
              '<div class="chat-hint" id="chatHint"></div>' +
            '</div>' +
          '</section>' +
        '</div>' +
      '</div>';
  }

  function ensureModal() {
    var bd = backdrop();
    if (bd) return bd;
    bd = document.createElement('div');
    bd.id = 'chatBackdrop';
    bd.className = 'chat-backdrop';
    bd.setAttribute('hidden', '');
    bd.innerHTML = shellHtml();
    document.body.appendChild(bd);
    bind();
    return bd;
  }

  function bind() {
    var bd = backdrop();
    if (!bd || bd.dataset.bound === '1') return;
    bd.dataset.bound = '1';

    bd.addEventListener('click', function (ev) {
      var t = ev.target;
      if (t === bd) { CH.close(); return; }

      var roomBtn = t.closest ? t.closest('[data-chat-room]') : null;
      if (roomBtn) {
        var kind = roomBtn.getAttribute('data-chat-room');
        if (kind === 'public') { CH.openRoom('public'); }
        else { CH.openRoom(roomBtn.getAttribute('data-chat-room')); }
        return;
      }
      var dmBtn = t.closest ? t.closest('[data-chat-dm]') : null;
      if (dmBtn) { CH.openRoom(dmBtn.getAttribute('data-chat-dm')); return; }
      var peerBtn = t.closest ? t.closest('[data-chat-peer]') : null;
      if (peerBtn) { CH.startDm(peerBtn.getAttribute('data-chat-peer')); return; }
      var resBtn = t.closest ? t.closest('[data-chat-goto]') : null;
      if (resBtn) { CH.openRoom(resBtn.getAttribute('data-chat-goto')); return; }

      var btn = t.closest ? t.closest('[data-chat-act]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-chat-act');
      if (act === 'close') CH.close();
      else if (act === 'newdm') toggleNewDm();
      else if (act === 'send') CH.send();
      else if (act === 'attach') { var f = el('chatFile'); if (f) f.click(); }
      else if (act === 'drop') CH.dropPending(Number(btn.getAttribute('data-idx')));
      else if (act === 'del') CH.deleteMessage(btn.getAttribute('data-msg'));
    });

    var fileInput = el('chatFile');
    if (fileInput) fileInput.addEventListener('change', function () {
      CH.addFiles(fileInput.files);
      fileInput.value = '';
    });

    var ta = el('chatText');
    if (ta && typeof S !== 'undefined' && S && S.role === 'v') {
      ta.disabled = true;
      ta.placeholder = 'حسابك للقراءة فقط — يمكنك متابعة الرسائل دون إرسال.';
      var sendBtnV = el('chatSend'); if (sendBtnV) sendBtnV.disabled = true;
    }
    if (ta) {
      ta.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); CH.send(); }
      });
      ta.addEventListener('input', function () {
        ta.style.height = 'auto';
        ta.style.height = Math.min(140, ta.scrollHeight) + 'px';
      });
    }

    var se = el('chatSearch');
    if (se) {
      var tmr = null;
      se.addEventListener('input', function () {
        var q = se.value.trim();
        clearTimeout(tmr);
        if (q.length < 2) { STATE.results = null; renderMessages(); return; }
        tmr = setTimeout(function () { CH.search(q); }, 320);
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && backdrop() && !backdrop().hasAttribute('hidden')) CH.close();
    });
  }

  /* ------------------------------------------------------------ start ---- */
  function sbOf(ctx) {
    return (ctx && ctx.BE && ctx.BE.sb) || window.sb || null;
  }

  CH.start = function (ctx) {
    if (ctx) STATE.ctx = ctx;
    var sb = sbOf(STATE.ctx);
    if (!sb) return false;
    STATE.sb = sb;
    return sb.auth.getUser().then(function (r) {
      var u = r && r.data && r.data.user;
      if (!u) return false;
      STATE.uid = u.id;
      STATE.email = u.email || '';
      STATE.started = true;
      subscribeInserts();
      refreshUnread();
      return true;
    }, function () { return false; });
  };

  CH.stop = function () {
    try { if (STATE.chan && STATE.sb) STATE.sb.removeChannel(STATE.chan); } catch (e) {}
    try { if (STATE.pres && STATE.sb) STATE.sb.removeChannel(STATE.pres); } catch (e) {}
    STATE.chan = null; STATE.pres = null; STATE.started = false;
    STATE.uid = null; STATE.room = null; STATE.msgs = []; STATE.rooms = [];
    STATE.unread = {}; STATE.online = {};
    paintBadge();
  };

  /* realtime: one channel for every room the member can read (RLS applies) */
  function subscribeInserts() {
    if (!STATE.sb || STATE.chan) return;
    STATE.chan = STATE.sb.channel('silio-chat-inserts')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, function (p) {
        var m = p && p.new;
        if (!m) return;
        var cur = roomId();
        if (cur && m.room_id === cur) {
          if (!STATE.msgs.some(function (x) { return x.id === m.id; })) {
            STATE.msgs.push(m);
            renderMessages(true);
            if (m.sender_id !== STATE.uid) markRead(cur);
          }
        } else if (m.sender_id !== STATE.uid) {
          STATE.unread[m.room_id] = (STATE.unread[m.room_id] || 0) + 1;
          paintBadge();
          renderSide();
        }
      })
      .subscribe();
  }

  function subscribePresence() {
    if (!STATE.sb || STATE.pres) return;
    STATE.pres = STATE.sb.channel('silio-chat-online', {
      config: { presence: { key: STATE.uid } }
    });
    STATE.pres.on('presence', { event: 'sync' }, function () {
      var st = STATE.pres.presenceState() || {};
      STATE.online = {};
      Object.keys(st).forEach(function (k) {
        var arr = st[k] || [];
        if (arr.length) STATE.online[k] = true;
      });
      renderSide();
    });
    STATE.pres.subscribe(function (status) {
      if (status === 'SUBSCRIBED') {
        STATE.pres.track({ email: STATE.email, at: new Date().toISOString() });
      }
    });
  }

  /* ------------------------------------------------------------ open ----- */
  CH.open = function (ctx) {
    if (ctx) STATE.ctx = ctx;
    ensureModal();
    backdrop().removeAttribute('hidden');
    document.body.classList.add('chat-open');

    if (!STATE.started) {
      CH.start(STATE.ctx).then(function (ok) {
        if (!ok) { setErr('تعذّر فتح جلسة الشات. أعد تسجيل الدخول وحاول مرة أخرى.'); return; }
        boot();
      });
    } else {
      boot();
    }
    return true;
  };

  function boot() {
    subscribePresence();
    loadMembers().then(function () {
      return loadRooms();
    }).then(function () {
      renderSide();
      if (!STATE.room) return CH.openRoom('public');
    });
  }

  CH.close = function () {
    var bd = backdrop();
    if (bd) bd.setAttribute('hidden', '');
    document.body.classList.remove('chat-open');
  };

  function setErr(msg) {
    var sc = el('chatScroll');
    if (sc) sc.innerHTML = '<div class="chat-err">' + esc(msg) + '</div>';
  }

  /* ------------------------------------------------------------ data ----- */
  function loadMembers() {
    if (!STATE.sb) return Promise.resolve();
    return STATE.sb.rpc('chat_members').then(function (r) {
      STATE.members = (!r.error && Array.isArray(r.data)) ? r.data : [];
      STATE.members.forEach(function (m) { STATE.names[m.user_id] = m.email; });
      if (STATE.uid) STATE.names[STATE.uid] = STATE.email || 'أنت';
      STATE.admin = STATE.members.some(function (m) {
        return m.user_id === STATE.uid && m.is_admin;
      });
    }, function () { STATE.members = []; });
  }

  function loadRooms() {
    if (!STATE.sb) return Promise.resolve();
    return STATE.sb.rpc('chat_dm_list').then(function (r) {
      STATE.rooms = (!r.error && Array.isArray(r.data)) ? r.data : [];
      STATE.rooms.forEach(function (x) { if (x.peer_email) STATE.names[x.peer_id] = x.peer_email; });
    }, function () { STATE.rooms = []; });
  }

  function refreshUnread() {
    if (!STATE.sb || !STATE.uid) return;
    STATE.sb.rpc('chat_unread').then(function (r) {
      if (r.error || !Array.isArray(r.data)) return;
      STATE.unread = {};
      r.data.forEach(function (x) { STATE.unread[x.room_id] = Number(x.unread) || 0; });
      paintBadge();
      renderSide();
    }, function () {});
  }

  function markRead(roomId) {
    if (!STATE.sb || !roomId) return;
    STATE.sb.rpc('chat_mark_read', { p_room: roomId }).then(function () {
      STATE.unread[roomId] = 0;
      paintBadge();
    }, function () {});
  }

  CH.openRoom = function (id) {
    if (!STATE.sb) return;
    STATE.q = '';
    var se = el('chatSearch'); if (se) se.value = '';
    STATE.results = null;

    if (id === 'public') {
      STATE.room = 'public';
      STATE.roomKind = 'public';
      STATE.roomTitle = 'الشات العام';
      fetchMessages();
    } else {
      STATE.room = id;
      STATE.roomKind = 'dm';
      var r = STATE.rooms.filter(function (x) { return x.room_id === id; })[0];
      STATE.roomTitle = r ? ('محادثة مع ' + String(r.peer_email || '').split('@')[0]) : 'محادثة خاصة';
      fetchMessages();
    }
    var titleEl = el('chatMainTitle');
    if (titleEl) titleEl.textContent = STATE.roomTitle;
    var subEl = el('chatMainSub');
    if (subEl) subEl.textContent = STATE.roomKind === 'public' ? 'كل الأعضاء المفعّلين' : 'محادثة خاصة — يراها طرفاها فقط';
    renderSide();
    var ta = el('chatText'); if (ta) ta.focus();
  };

  function roomId() {
    if (STATE.room === 'public') {
      var pub = STATE.pubRoomId;
      return pub || null;
    }
    return STATE.room;
  }

  function ensurePublicRoom() {
    if (STATE.pubRoomId) return Promise.resolve(STATE.pubRoomId);
    return STATE.sb.from('chat_rooms').select('id').eq('kind', 'public').limit(1).then(function (r) {
      var row = (r && !r.error && r.data && r.data[0]) || null;
      STATE.pubRoomId = row ? row.id : null;
      return STATE.pubRoomId;
    }, function () { return null; });
  }

  function fetchMessages() {
    var sc = el('chatScroll');
    if (sc && !STATE.msgs.length) sc.innerHTML = '<div class="chat-loading">جارٍ تحميل الرسائل…</div>';
    var p = STATE.room === 'public' ? ensurePublicRoom() : Promise.resolve(STATE.room);
    return p.then(function (rid) {
      if (!rid) { setErr('تعذّر العثور على الغرفة.'); return; }
      return STATE.sb.from('chat_messages')
        .select('id,room_id,sender_id,body,created_at,deleted_at,attachment:chat_attachments(id,file_name,mime_type,byte_size,storage_path)')
        .eq('room_id', rid)
        .order('created_at', { ascending: true })
        .limit(300)
        .then(function (r) {
          if (r.error) { setErr('تعذّر تحميل الرسائل: ' + r.error.message); return; }
          STATE.msgs = r.data || [];
          renderMessages(true);
          markRead(rid);
        });
    });
  }

  /* ------------------------------------------------------------ search --- */
  CH.search = function (q) {
    if (!STATE.sb || !q) return;
    STATE.q = q;
    STATE.searching = true;
    renderMessages();
    STATE.sb.rpc('chat_search', { p_q: q, p_limit: 60 }).then(function (r) {
      STATE.searching = false;
      STATE.results = (r.error ? [] : (r.data || []));
      renderMessages();
    }, function () {
      STATE.searching = false;
      STATE.results = [];
      renderMessages();
    });
  };

  /* ------------------------------------------------------------- dm ------ */
  function toggleNewDm() {
    var box = el('chatNewDm');
    if (!box) return;
    if (!box.hasAttribute('hidden')) { box.setAttribute('hidden', ''); return; }
    var rows = STATE.members.map(function (m) {
      var dot = STATE.online[m.user_id] ? '<span class="chat-dot chat-dot--on"></span>' : '<span class="chat-dot"></span>';
      return '<button type="button" class="chat-peer" data-chat-peer="' + esc(m.user_id) + '">' +
        dot + '<span class="chat-peer-name">' + esc(String(m.email || '').split('@')[0]) + '</span>' +
        (m.is_admin ? '<span class="chat-peer-tag">مدير</span>' : '') +
        '</button>';
    }).join('');
    box.innerHTML = rows || '<div class="chat-hint">لا يوجد أعضاء آخرون.</div>';
    box.removeAttribute('hidden');
  }

  CH.startDm = function (peerId) {
    if (!STATE.sb || !peerId) return;
    STATE.sb.rpc('chat_open_dm', { p_peer: peerId }).then(function (r) {
      if (r.error) {
        setHint('تعذّر فتح المحادثة: ' + r.error.message);
        return;
      }
      var rid = r.data;
      var box = el('chatNewDm'); if (box) box.setAttribute('hidden', '');
      loadRooms().then(function () {
        CH.openRoom(rid);
      });
    }, function (e) { setHint('تعذّر فتح المحادثة.'); });
  };

  /* ------------------------------------------------------------ render --- */
  function paintBadge() {
    var total = 0;
    Object.keys(STATE.unread).forEach(function (k) { total += Number(STATE.unread[k]) || 0; });
    var pill = el('chatUnreadPill');
    if (pill) {
      if (total > 0) {
        pill.textContent = total > 99 ? '99+' : String(total);
        pill.removeAttribute('hidden');
      } else {
        pill.setAttribute('hidden', '');
      }
    }
    var pub = el('chatPublicBadge');
    if (pub) {
      var n = STATE.pubRoomId ? (STATE.unread[STATE.pubRoomId] || 0) : 0;
      if (n > 0) { pub.textContent = n > 99 ? '99+' : String(n); pub.removeAttribute('hidden'); }
      else pub.setAttribute('hidden', '');
    }
  }

  function renderSide() {
    var list = el('chatDmList');
    if (!list) return;
    if (!STATE.rooms.length) {
      list.innerHTML = '<div class="chat-hint">لا محادثات خاصة بعد. اضغط «+ جديدة».</div>';
      paintBadge();
      return;
    }
    list.innerHTML = STATE.rooms.map(function (r) {
      var on = STATE.online[r.peer_id] ? ' chat-dot--on' : '';
      var un = Number(r.unread) || 0;
      var active = STATE.room === r.room_id ? ' chat-room--active' : '';
      var nm = String(r.peer_email || '').split('@')[0];
      return '<button type="button" class="chat-room' + active + '" data-chat-dm="' + esc(r.room_id) + '">' +
        '<span class="chat-dot' + on + '"></span>' +
        '<span class="chat-room-name">' + esc(nm) + '</span>' +
        '<span class="chat-room-meta">' + esc(r.last_body ? String(r.last_body).slice(0, 28) : '—') + '</span>' +
        (un > 0 ? '<span class="chat-badge">' + (un > 99 ? '99+' : un) + '</span>' : '') +
        '</button>';
    }).join('');
    var pubBtn = document.querySelector('.chat-room--public');
    if (pubBtn) {
      if (STATE.room === 'public') pubBtn.classList.add('chat-room--active');
      else pubBtn.classList.remove('chat-room--active');
    }
    paintBadge();
  }

  function attachmentHtml(a) {
    if (!a) return '';
    var nm = esc(a.file_name || 'ملف');
    if (IMG.test(a.mime_type || '')) {
      return '<div class="chat-att"><img class="chat-img" data-path="' + esc(a.storage_path) + '" alt="' + nm + '" ' +
        'src="" loading="lazy"><div class="chat-att-name">' + nm + ' · ' + fmtSize(a.byte_size) + '</div></div>';
    }
    if (VID.test(a.mime_type || '')) {
      return '<div class="chat-att"><video class="chat-vid" controls preload="metadata" data-path="' + esc(a.storage_path) + '"></video>' +
        '<div class="chat-att-name">' + nm + ' · ' + fmtSize(a.byte_size) + '</div></div>';
    }
    return '<button type="button" class="chat-file" data-dl="' + esc(a.storage_path) + '">' +
      '<span class="chat-file-ico">📄</span>' +
      '<span class="chat-file-meta"><strong>' + nm + '</strong><span>' + fmtSize(a.byte_size) + '</span></span>' +
      '<span class="chat-file-cta">تحميل</span></button>';
  }

  function renderMessages(scrollToEnd) {
    var sc = el('chatScroll');
    if (!sc) return;

    if (STATE.results) {
      var head = '<div class="chat-results-head">نتائج البحث عن «' + esc(STATE.q) + '» — ' + STATE.results.length + '</div>';
      if (!STATE.results.length) {
        sc.innerHTML = head + '<div class="chat-hint">لا نتائج.</div>';
        return;
      }
      sc.innerHTML = head + STATE.results.map(function (m) {
        return '<button type="button" class="chat-result" data-chat-goto="' + esc(m.room_id) + '">' +
          '<span class="chat-result-room">' + (m.room_kind === 'public' ? 'العام' : 'خاصة') + '</span>' +
          '<span class="chat-result-body">' + esc(String(m.body || '').slice(0, 160)) + '</span>' +
          '<span class="chat-result-time">' + esc(fmtTime(m.created_at)) + '</span></button>';
      }).join('');
      return;
    }

    if (STATE.searching) { sc.innerHTML = '<div class="chat-loading">جارٍ البحث…</div>'; return; }
    if (!STATE.msgs.length) {
      sc.innerHTML = '<div class="chat-hint">لا رسائل بعد. ابدأ الكلام.</div>';
      return;
    }

    sc.innerHTML = STATE.msgs.map(function (m) {
      var mine = m.sender_id === STATE.uid;
      var del = '';
      if (!m.deleted_at) {
        var canDel = STATE.admin || (mine && (Date.now() - new Date(m.created_at).getTime()) < 3600000);
        if (canDel) {
          del = '<button type="button" class="chat-del" data-chat-act="del" data-msg="' + esc(m.id) + '" title="حذف">×</button>';
        }
      }
      var body = m.deleted_at
        ? '<div class="chat-body chat-body--gone">اتحذفت الرسالة</div>'
        : (m.body ? '<div class="chat-body">' + esc(m.body).replace(/\n/g, '<br>') + '</div>' : '') +
          attachmentHtml(m.attachment);
      return '<div class="chat-msg' + (mine ? ' chat-msg--mine' : '') + '" id="m-' + esc(m.id) + '">' +
        '<div class="chat-avatar">' + initial(m.sender_id) + '</div>' +
        '<div class="chat-bubble">' +
          '<div class="chat-meta"><span class="chat-who">' + esc(nameOf(m.sender_id)) + '</span>' +
          '<span class="chat-when">' + esc(fmtTime(m.created_at)) + '</span>' + del + '</div>' +
          body +
        '</div></div>';
    }).join('');

    hydrateAttachments(sc);
    if (scrollToEnd) sc.scrollTop = sc.scrollHeight;
  }

  /* signed urls are short-lived: fetch them lazily for what is on screen */
  function hydrateAttachments(scope) {
    var nodes = scope.querySelectorAll('[data-path]');
    Array.prototype.forEach.call(nodes, function (node) {
      if (node.dataset.hydrated === '1') return;
      node.dataset.hydrated = '1';
      var path = node.getAttribute('data-path');
      STATE.sb.storage.from('chat-files').createSignedUrl(path, 3600).then(function (r) {
        if (r.error || !r.data) return;
        var url = r.data.signedUrl;
        if (node.tagName === 'IMG') node.src = url;
        else if (node.tagName === 'VIDEO') { node.src = url; node.poster = ''; }
      }, function () {});
    });
    var dls = scope.querySelectorAll('[data-dl]');
    Array.prototype.forEach.call(dls, function (node) {
      if (node.dataset.bound === '1') return;
      node.dataset.bound = '1';
      node.addEventListener('click', function () {
        var p = node.getAttribute('data-dl');
        STATE.sb.storage.from('chat-files').createSignedUrl(p, 120).then(function (r) {
          if (r.data && r.data.signedUrl) window.open(r.data.signedUrl, '_blank');
        }, function () {});
      });
    });
  }

  /* ------------------------------------------------------------ compose -- */
  CH.addFiles = function (fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    var room = roomId();
    if (!room) { setHint('اختر محادثة أولاً.'); return; }
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (STATE.pending.length >= MAX_FILES) { setHint('الحد ' + MAX_FILES + ' ملفات في الرسالة الواحدة.'); break; }
      if (f.size > MAX_FILE) { setHint('«' + f.name + '» أكبر من 25 م.ب.'); continue; }
      STATE.pending.push(f);
    }
    renderChips();
  };

  CH.dropPending = function (idx) {
    if (idx >= 0 && idx < STATE.pending.length) STATE.pending.splice(idx, 1);
    renderChips();
  };

  function renderChips() {
    var box = el('chatChips');
    if (!box) return;
    box.innerHTML = STATE.pending.map(function (f, i) {
      return '<span class="chat-chip">' + esc(f.name) + ' · ' + fmtSize(f.size) +
        '<button type="button" data-chat-act="drop" data-idx="' + i + '" title="إزالة">×</button></span>';
    }).join('');
  }

  function setHint(msg) {
    var h = el('chatHint');
    if (h) h.textContent = msg || '';
  }

  function extOf(name, mime) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    if (m) return m[1].toLowerCase();
    if (/^image\//.test(mime)) return 'jpg';
    if (/^video\//.test(mime)) return 'mp4';
    return 'bin';
  }

  CH.send = function () {
    if (typeof S !== 'undefined' && S && S.role === 'v') { setHint('حسابك للقراءة فقط — لا يمكنك إرسال رسائل في الشات.'); return; }
    if (!STATE.sb || STATE.sending) return;
    var ta = el('chatText');
    var text = ta ? ta.value.trim() : '';
    var files = STATE.pending.slice();
    if (!text && !files.length) return;
    var ridP = STATE.room === 'public' ? ensurePublicRoom() : Promise.resolve(STATE.room);
    if (!STATE.room) { setHint('اختر محادثة أولاً.'); return; }

    STATE.sending = true;
    var btn = el('chatSend'); if (btn) { btn.disabled = true; btn.textContent = '…'; }
    setHint('');

    ridP.then(function (rid) {
      if (!rid) throw new Error('no_room');
      if (!files.length) return insertMessage(rid, text, null);
      var chain = Promise.resolve();
      files.forEach(function (f, i) {
        chain = chain.then(function () {
          return uploadOne(rid, f).then(function (attId) {
            var body = (i === files.length - 1) ? text : '';
            return insertMessage(rid, body, attId);
          });
        });
      });
      return chain;
    }).then(function () {
      STATE.sending = false;
      STATE.pending = [];
      renderChips();
      if (ta) { ta.value = ''; ta.style.height = 'auto'; }
      if (btn) { btn.disabled = false; btn.textContent = 'إرسال'; }
      setHint('');
      return fetchMessages();
    }).catch(function (e) {
      STATE.sending = false;
      if (btn) { btn.disabled = false; btn.textContent = 'إرسال'; }
      setHint('تعذّر الإرسال: ' + ((e && e.message) || 'خطأ غير معروف'));
    });
  };

  function uploadOne(rid, file) {
    var id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() :
      'a' + Date.now() + Math.random().toString(16).slice(2);
    var path = rid + '/' + id + '.' + extOf(file.name, file.type);
    return STATE.sb.storage.from('chat-files').upload(path, file, {
      contentType: file.type || 'application/octet-stream',
      upsert: false
    }).then(function (r) {
      if (r.error) throw new Error(r.error.message || 'upload_failed');
      return STATE.sb.from('chat_attachments').insert({
        room_id: rid,
        uploaded_by: STATE.uid,
        storage_path: path,
        file_name: file.name,
        mime_type: file.type || 'application/octet-stream',
        byte_size: file.size
      }).select('id').then(function (ins) {
        if (ins.error) throw new Error(ins.error.message || 'attachment_failed');
        return (ins.data && ins.data[0] && ins.data[0].id) || null;
      });
    });
  }

  function insertMessage(rid, body, attId) {
    return STATE.sb.from('chat_messages').insert({
      room_id: rid,
      sender_id: STATE.uid,
      body: body || null,
      attachment_id: attId || null
    }).select('id,room_id,sender_id,body,created_at,deleted_at').then(function (r) {
      if (r.error) throw new Error(r.error.message || 'send_failed');
      var row = r.data && r.data[0];
      if (row && row.room_id === roomId()) {
        if (!STATE.msgs.some(function (x) { return x.id === row.id; })) STATE.msgs.push(row);
        renderMessages(true);
      }
      return row;
    });
  }

  CH.deleteMessage = function (id) {
    if (!id || !STATE.sb) return;
    STATE.sb.rpc('chat_delete_message', { p_id: id }).then(function (r) {
      if (r.error) { setHint('تعذّر الحذف: ' + r.error.message); return; }
      var m = STATE.msgs.filter(function (x) { return x.id === id; })[0];
      if (m) { m.deleted_at = new Date().toISOString(); m.body = null; m.attachment = null; }
      renderMessages(false);
    }, function () { setHint('تعذّر الحذف.'); });
  };

  /* keep the home-screen badge live without opening the window */
  CH.paintBadge = paintBadge;

  CH.unreadNow = function (ctx) {
    if (ctx) STATE.ctx = ctx;
    if (STATE.started) return refreshUnread();
    return CH.start(ctx).then(function (ok) { if (ok) refreshUnread(); });
  };

  /* ------------------------------------------------------------- icon ---- */
  CH.svg = '<svg viewBox="0 0 80 80" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<defs><linearGradient id="chatGrad" x1="12" y1="10" x2="68" y2="72" gradientUnits="userSpaceOnUse">' +
    '<stop offset="0%" stop-color="#7dd3fc"/><stop offset="50%" stop-color="#0ea5e9"/><stop offset="100%" stop-color="#0369a1"/>' +
    '</linearGradient></defs>' +
    '<path d="M14 20c0-4 3.2-7 7.2-7h37.6c4 0 7.2 3 7.2 7v25c0 4-3.2 7-7.2 7H38l-13 11v-11h-3.8c-4 0-7.2-3-7.2-7V20Z" fill="url(#chatGrad)" stroke="#0d1f3d" stroke-opacity="0.35" stroke-width="1.6"/>' +
    '<circle cx="27" cy="32" r="3.4" fill="#0d1f3d" fill-opacity="0.75"/>' +
    '<circle cx="40" cy="32" r="3.4" fill="#0d1f3d" fill-opacity="0.75"/>' +
    '<circle cx="53" cy="32" r="3.4" fill="#0d1f3d" fill-opacity="0.75"/>' +
    '</svg>';
})();
