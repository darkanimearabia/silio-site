// Supabase Edge Function: admin-users (V2 — Super Admin Hardened for Staging Phase 1)
// إدارة حسابات الدخول (إنشاء / تغيير كلمة المرور / تغيير البريد / حذف) مع حماية المدير العام وتسجيل التدقيق.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (code: string, message: string, s = 400) => json({ error: code, message }, s);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return fail('method_not_allowed', 'POST only', 405);
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const b = await req.json().catch(() => ({}));
    const action = String(b.action || '');
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '');

    // --- إنشاء المدير الأول: يعمل فقط ما دام لا يوجد أي مدير ---
    if (action === 'bootstrap') {
      const { data: ex } = await admin.from('users').select('id').eq('role', 'a').limit(1);
      if (ex && ex.length) return fail('already_initialized', 'already_initialized', 409);
      if (!EMAIL.test(email)) return fail('email_address_invalid', 'invalid email');
      if (password.length < 6) return fail('weak_password', 'weak password');
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error || !data.user) return fail(error?.code || 'create_failed', error?.message || 'create failed');
      const { error: e2 } = await admin.from('users').insert({
        id: data.user.id, role: 'a', is_super_admin: true, off: false, data: { u: email, created: Date.now() },
      });
      if (e2) { await admin.auth.admin.deleteUser(data.user.id); return fail('create_failed', e2.message, 500); }
      return json({ id: data.user.id });
    }

    // --- بقية الإجراءات: للمدير الفعّال فقط (مع التحقق من is_super_admin بالـ UID) ---
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u, error: ue } = await admin.auth.getUser(jwt);
    if (ue || !u?.user) return fail('unauthorized', 'سجّل الدخول أولاً', 401);
    const callerUid = u.user.id;

    const { data: me } = await admin
      .from('users')
      .select('id,role,off,is_super_admin')
      .eq('id', callerUid)
      .maybeSingle();
    if (!me || me.role !== 'a' || me.off) return fail('forbidden', 'هذه العملية للمدير فقط', 403);
    const callerIsSuperAdmin = Boolean(me.is_super_admin === true);

    const writeAudit = async (eventType: string, targetUid: string | null, beforeState: unknown, afterState: unknown, details: Record<string, unknown> = {}) => {
      try {
        await admin.from('admin_audit_logs').insert({
          event_type: eventType,
          actor_uid: callerUid,
          target_uid: targetUid,
          before_state: beforeState ?? null,
          after_state: afterState ?? null,
          details: { source: 'edge_admin_users', ...details },
        });
      } catch {
        // never leak secret errors
      }
    };

    if (action === 'create_user') {
      if (!EMAIL.test(email)) return fail('email_address_invalid', 'invalid email');
      if (password.length < 6) return fail('weak_password', 'weak password');
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error || !data.user) return fail(error?.code || 'create_failed', error?.message || 'create failed');
      await writeAudit('auth_user_created', data.user.id, null, { email });
      return json({ id: data.user.id });
    }

    const id = String(b.id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail('invalid_argument', 'bad id');

    const { data: target } = await admin
      .from('users')
      .select('id,role,off,is_super_admin,data')
      .eq('id', id)
      .maybeSingle();

    const targetIsSuperAdmin = Boolean(target?.is_super_admin === true);
    const targetIsAdmin = Boolean(target?.role === 'a');

    // حماية المدير العام من أي مستخدم أو مدير آخر
    if (targetIsSuperAdmin && id !== callerUid) {
      return fail('super_admin_protected', 'لا يمكن لأي مدير آخر تعديل أو حذف حساب المدير العام.', 403);
    }
    // قصر إدارة حسابات المديرين (role = 'a') وحذفها على المدير العام فقط
    if (targetIsAdmin && !callerIsSuperAdmin && id !== callerUid) {
      return fail('super_admin_required', 'المدير العام وحده يملك صلاحية إدارة حسابات المديرين أو حذفها.', 403);
    }

    if (action === 'set_password') {
      if (password.length < 6) return fail('weak_password', 'weak password');
      const { error } = await admin.auth.admin.updateUserById(id, { password });
      if (error) return fail(error.code || 'update_failed', error.message);
      await writeAudit('auth_password_changed', id, null, { changed: true });
      return json({ ok: true });
    }

    if (action === 'set_email') {
      if (!EMAIL.test(email)) return fail('email_address_invalid', 'invalid email');
      const { error } = await admin.auth.admin.updateUserById(id, { email, email_confirm: true });
      if (error) return fail(error.code || 'update_failed', error.message);
      await writeAudit('auth_email_changed', id, { u: target?.data?.u ?? null }, { email });
      return json({ ok: true });
    }

    if (action === 'delete_user') {
      if (id === callerUid) return fail('cannot_delete_self', 'لا يُسمح للمدير بحذف حسابه الشخصي.', 403);
      if (targetIsSuperAdmin) {
        return fail('super_admin_last_protected', 'لا يمكن حذف حساب المدير العام.', 403);
      }
      const beforeSnap = target ? { role: target.role, is_super_admin: target.is_super_admin, off: target.off, u: target.data?.u ?? null } : null;
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) return fail(error.code || 'delete_failed', error.message);
      await writeAudit('auth_user_deleted', id, beforeSnap, null);
      return json({ ok: true });
    }

    return fail('unknown_action', 'unknown action');
  } catch (e) {
    return fail('server_error', String((e as Error)?.message || e), 500);
  }
});