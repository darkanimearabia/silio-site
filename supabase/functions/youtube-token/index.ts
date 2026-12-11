// =====================================================================
// Supabase Edge Function: youtube-token
// وسيط رموز يوتيوب فقط — لا يمرّ من خلاله أي ملف فيديو.
//
// • يُصدر رمز وصول قصير العمر (ساعة) من رمز التحديث المشفّر، بمفتاح الخدمة فقط.
// • رمز التحديث يُخزَّن مشفّراً AES-GCM في public.youtube_connection (سرّ DRIVE_TOKEN_KEY).
// • إجراءات المتصفح (auth-url / status / channel / disconnect) تتطلب JWT مدير فعّال.
// • نقطة الرد /oauth تستقبل كود جوجل وتخزّن الرمز مشفّراً.
//
// الأسرار المستخدمة: DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET, DRIVE_TOKEN_KEY
// تُحقن تلقائياً: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY
// =====================================================================
const env = (k: string) => Deno.env.get(k) ?? '';

const SB = env('SUPABASE_URL').replace(/\/+$/, '');
const SR = env('SUPABASE_SERVICE_ROLE_KEY');
const ANON = env('SUPABASE_ANON_KEY');
const CLIENT_ID = env('DRIVE_CLIENT_ID');
const CLIENT_SECRET = env('DRIVE_CLIENT_SECRET');
const TOKEN_KEY = env('DRIVE_TOKEN_KEY');

const SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl openid https://www.googleapis.com/auth/userinfo.email';
const REDIRECT_URI = () => SB + '/functions/v1/youtube-token/oauth';
const YT = 'https://www.googleapis.com/youtube/v3';
const TABLE = 'youtube_connection';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (code: string, message: string, s = 400) => json({ ok: false, error: code, message }, s);

// ======================================================================
//  أدوات عامة (نفس نمط drive-backup)
// ======================================================================
function b64d(s: string): Uint8Array {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
function b64e(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}
async function aesKey(): Promise<CryptoKey> {
  return await crypto.subtle.importKey('raw', b64d(TOKEN_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function encSecret(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(), new TextEncoder().encode(plain));
  return b64e(iv) + '.' + b64e(new Uint8Array(ct));
}
async function decSecret(payload: string): Promise<string> {
  const [ivs, cts] = String(payload).split('.');
  if (!ivs || !cts) throw new Error('bad_cipher');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64d(ivs) }, await aesKey(), b64d(cts));
  return new TextDecoder().decode(pt);
}

function sbHeaders(extra: Record<string, string> = {}) {
  return { apikey: SR, Authorization: 'Bearer ' + SR, 'Content-Type': 'application/json', ...extra };
}
async function restGet(path: string): Promise<any[]> {
  const r = await fetch(SB + '/rest/v1' + path, { headers: sbHeaders() });
  if (!r.ok) throw new Error('rest_get_failed ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return await r.json();
}
async function restUpsert(table: string, row: any): Promise<void> {
  const r = await fetch(SB + '/rest/v1/' + table + '?on_conflict=id', {
    method: 'POST',
    headers: sbHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error('rest_upsert_failed ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

async function adminFromJwt(jwt: string): Promise<{ id: string; name: string } | null> {
  if (!jwt) return null;
  const r = await fetch(SB + '/auth/v1/user', { headers: { apikey: ANON, Authorization: 'Bearer ' + jwt } });
  if (!r.ok) return null;
  const u = await r.json().catch(() => null);
  if (!u?.id) return null;
  const rows = await restGet(`/users?select=id,role,off,data&id=eq.${u.id}`);
  const me = rows[0];
  if (!me || me.role !== 'a' || me.off) return null;
  return { id: me.id, name: (me.data && me.data.u) || u.email || '' };
}

function htmlPage(title: string, body: string): Response {
  // بوابة Supabase تُعيد محتوى الدوال كنص، فالنص الخام يظهر مقروءاً دائماً.
  const text = `${title}\n\n${body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')}\n\nيمكنك إغلاق هذه الصفحة والعودة إلى البرنامج.`;
  return new Response(text, { headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
}

// ======================================================================
//  جوجل: تبادل الرمز وتحديثه
// ======================================================================
async function exchangeCode(code: string) {
  const body = new URLSearchParams({
    code,
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    redirect_uri: REDIRECT_URI(),
    grant_type: 'authorization_code',
  });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('exchange_failed ' + String(d.error || r.status) + ' ' + String(d.error_description || ''));
  return d as { access_token?: string; refresh_token?: string; scope?: string; expires_in?: number };
}

async function refreshAccessToken(refreshToken: string) {
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    grant_type: 'refresh_token',
  });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('refresh_failed ' + String(d.error || r.status) + ' ' + String(d.error_description || ''));
  return d as { access_token?: string; scope?: string; expires_in?: number; token_type?: string };
}

async function fetchChannel(accessToken: string) {
  const r = await fetch(YT + '/channels?part=snippet,contentDetails&mine=true', {
    headers: { Authorization: 'Bearer ' + accessToken },
  });
  if (!r.ok) return null;
  const d = await r.json().catch(() => null);
  const it = d?.items?.[0];
  if (!it) return null;
  return { id: it.id as string, title: (it.snippet?.title as string) || '' };
}

async function fetchEmail(accessToken: string) {
  try {
    const r = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: 'Bearer ' + accessToken },
    });
    if (!r.ok) return '';
    return ((await r.json())?.email as string) || '';
  } catch {
    return '';
  }
}

// مفتاح الخدمة قد يأتي بأكثر من صيغة (JWT قديم أو sb_secret_… جديد).
// الفحص الحقيقي: هل يستطيع هذا المفتاح قراءة جدول لا يقرأه إلا service_role؟
async function isServiceKey(token: string): Promise<boolean> {
  if (!token) return false;
  if (SR && token === SR) return true;
  try {
    const r = await fetch(SB + '/rest/v1/' + TABLE + '?select=id&limit=1', {
      headers: { apikey: token, Authorization: 'Bearer ' + token },
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function connection() {
  try {
    const rows = await restGet(`/${TABLE}?select=account_email,channel_id,channel_title,scope,connected_at&id=eq.1`);
    return rows[0] || null;
  } catch {
    return null;
  }
}

async function storedRefreshToken(): Promise<string> {
  const rows = await restGet(`/${TABLE}?select=refresh_token_enc&id=eq.1`);
  const row = rows[0];
  if (!row?.refresh_token_enc) throw new Error('not_connected');
  return await decSecret(row.refresh_token_enc);
}

// ======================================================================
//  المعالج
// ======================================================================
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const url = new URL(req.url);
  const isCallback = url.pathname.endsWith('/oauth');

  try {
    // ---------- رد جوجل بعد الموافقة ----------
    if (isCallback) {
      const code = url.searchParams.get('code') || '';
      const err = url.searchParams.get('error') || '';
      if (err) return htmlPage('تم إلغاء الربط', 'لم تُمنح الصلاحية، ولم يُحفظ أي شيء. يمكنك المحاولة لاحقاً.');
      if (!code) return htmlPage('رابط غير صالح', 'لم يصل رمز التفويض من جوجل.');
      if (!CLIENT_ID || !CLIENT_SECRET || !TOKEN_KEY) {
        return htmlPage('الإعداد ناقص', 'لم تُضبط مفاتيح جوجل على الخادم بعد.');
      }
      const td = await exchangeCode(code);
      if (!td.refresh_token) {
        return htmlPage('فشل الربط', 'جوجل لم يُرجع رمز تحديث. أعد المحاولة بعد إزالة صلاحية التطبيق من حساب جوجل.');
      }
      const channel = td.access_token ? await fetchChannel(td.access_token) : null;
      const email = td.access_token ? await fetchEmail(td.access_token) : '';
      await restUpsert(TABLE, {
        id: 1,
        account_email: email,
        channel_id: channel?.id || null,
        channel_title: channel?.title || null,
        refresh_token_enc: await encSecret(td.refresh_token),
        scope: td.scope || SCOPE,
        connected_at: new Date().toISOString(),
      });
      const who = channel ? `${channel.title} (${channel.id})` : (email || '—');
      return htmlPage('تم ربط يوتيوب', `القناة: ${who}`);
    }

    if (req.method !== 'POST') return fail('method_not_allowed', 'POST only', 405);
    const b = await req.json().catch(() => ({}));
    const action = String(b.action || '');
    const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');

    // ---------- إصدار رمز وصول قصير العمر: مفتاح الخدمة فقط ----------
    if (action === 'access-token') {
      if (!(await isServiceKey(bearer))) return fail('forbidden', 'مفتاح الخدمة مطلوب', 403);
      if (!CLIENT_ID || !CLIENT_SECRET || !TOKEN_KEY) return fail('not_configured', 'google keys missing', 400);
      let rt = '';
      try {
        rt = await storedRefreshToken();
      } catch (e) {
        return fail('not_connected', 'لا يوجد حساب يوتيوب مرتبط', 409);
      }
      let td: Awaited<ReturnType<typeof refreshAccessToken>>;
      try {
        td = await refreshAccessToken(rt);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/invalid_grant|invalid_client|unauthorized_client|token has been expired|revoked/i.test(msg)) {
          return fail('reauth_required', 'انتهت صلاحية ربط يوتيوب — أعد الربط من نفس رابط الموافقة', 409);
        }
        return fail('refresh_failed', msg.slice(0, 200), 502);
      }
      if (!td.access_token) return fail('refresh_failed', 'لم يُرجع جوجل رمز وصول', 502);
      return json({
        ok: true,
        access_token: td.access_token,
        token_type: td.token_type || 'Bearer',
        expires_in: td.expires_in ?? 3600,
        scope: td.scope || null,
        obtained_at: new Date().toISOString(),
      });
    }

    // ---------- بقية الإجراءات: مدير فعّال ----------
    const me = await adminFromJwt(bearer);
    if (!me) return fail('forbidden', 'هذه العملية للمدير فقط', 403);

    if (action === 'auth-url') {
      if (!CLIENT_ID) return fail('not_configured', 'لم يُضبط معرّف تطبيق جوجل بعد', 400);
      const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      u.searchParams.set('client_id', CLIENT_ID);
      u.searchParams.set('redirect_uri', REDIRECT_URI());
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', SCOPE);
      u.searchParams.set('access_type', 'offline');
      u.searchParams.set('prompt', 'consent');
      u.searchParams.set('login_hint', 'battahm68@gmail.com');
      return json({ ok: true, url: u.toString(), redirect_uri: REDIRECT_URI(), scope: SCOPE });
    }

    if (action === 'status') {
      return json({
        ok: true,
        configured: { client_id: !!CLIENT_ID, client_secret: !!CLIENT_SECRET, token_key: !!TOKEN_KEY },
        connected: await connection(),
        scope_requested: SCOPE,
        redirect_uri: REDIRECT_URI(),
      });
    }

    if (action === 'channel') {
      const rt = await storedRefreshToken().catch(() => '');
      if (!rt) return fail('not_connected', 'لا يوجد حساب يوتيوب مرتبط', 409);
      const td = await refreshAccessToken(rt);
      if (!td.access_token) return fail('refresh_failed', 'لم يُرجع جوجل رمز وصول', 502);
      const ch = await fetchChannel(td.access_token);
      return json({ ok: true, channel: ch, email: await fetchEmail(td.access_token) });
    }

    if (action === 'disconnect') {
      await fetch(SB + '/rest/v1/' + TABLE + '?id=eq.1', { method: 'DELETE', headers: sbHeaders() });
      return json({ ok: true });
    }

    return fail('bad_request', 'إجراء غير معروف', 400);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return fail('server_error', msg.slice(0, 300), 500);
  }
});
