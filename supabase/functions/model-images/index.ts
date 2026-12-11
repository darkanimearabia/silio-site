// Supabase Edge Function: model-images
// بوابة خادمية محمية لرفع صور الموديلات وحذفها من العرض وتوليد روابط قراءة موقّعة مؤقتة (300 ثانية).
// • إغلاق القراءة والكتابة والحذف المباشر من المتصفح على حاوية model-images؛ الوصول للحاوية يتم عبر service_role هنا فقط.
// • تتحقق الدالة من JWT (auth.getUser) + الحساب الفعّال (!off) + الصلاحيات الفعلية (models:write / التبويبات والخانات).
// • تفحص الحجم الفعلي (حد 5 MiB لكل ملف) والبصمة الثنائية (Magic Bytes: JPEG / PNG / WebP فقط).
// • تولّد المسارات على الخادم مع upsert:false + idempotency + اعتماد ذرّي (FOR UPDATE + دمج img/imgOld فقط).
//
// الأسرار المطلوبة: APP_ORIGINS (روابط الموقع المصرح بها مفصولة بفواصل)
// يحقنها Supabase تلقائياً: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

export const BUCKET = 'model-images';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_SLOT_REQ_BYTES = MAX_IMAGE_BYTES + 512 * 1024; // 5.5 MiB شاملة ترويسات multipart
export const MAX_BUNDLE_REQ_BYTES = 16 * 1024 * 1024; // 16 MiB لدفعة ترنج (3 ملفات <= 5 MiB)
export const SIGNED_READ_TTL_SECONDS = 300; // 300 ثانية إلزامياً
const UPLOAD_STALE_MS = 120_000;
const env = (k: string) => (typeof Deno !== 'undefined' ? Deno.env.get(k) ?? '' : '');
const enc = new TextEncoder();

export type ImageSlot = 'full' | 'top' | 'bottom' | 'main' | 'permit';
export type ImageKind = 'one' | 'set' | 'permit';
export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type ImageExt = 'jpg' | 'png' | 'webp';

export interface ImagePermissions {
  active: boolean;
  role: string | null;
  can_short: boolean;
  can_done: boolean;
  can_arch: boolean;
  can_edit_short: boolean;
}

export interface UploadRecord {
  id: string;
  idempotency_key: string;
  batch_key: string | null;
  user_id: string;
  season: string;
  model_id: string;
  slot: ImageSlot;
  storage_path: string;
  payload_sha256: string;
  mime_type: ImageMime;
  size_bytes: number;
  status: 'uploading' | 'uploaded' | 'committed' | 'failed' | 'gc_deleted';
  updated_at: string;
}

export interface ResolvedPathRow {
  logical_path: string;
  authorized: boolean;
  reason: string | null;
  physical_path: string | null;
  linked: boolean;
}

export interface OrphanCandidate {
  id: string;
  storage_path: string;
  status: string;
  updated_at: string;
}

export interface ImageStore {
  getUser(jwt: string): Promise<{ id: string } | null>;
  getPermissions(userId: string): Promise<ImagePermissions>;
  modelExists(season: string, modelId: string): Promise<boolean>;
  uploadStartIdempotent(args: {
    idempotencyKey: string;
    batchKey: string | null;
    userId: string;
    season: string;
    modelId: string;
    slot: ImageSlot;
    proposedPath: string;
    payloadSha256: string;
    mimeType: ImageMime;
    sizeBytes: number;
    nowIso: string;
  }): Promise<
    | { action: 'proceed'; recordId: string; storagePath: string }
    | { action: 'replay'; record: UploadRecord }
    | { action: 'conflict'; reason: string }
  >;
  uploadFinish(recordId: string, status: 'uploaded' | 'failed', nowIso: string, errorText?: string): Promise<void>;
  storageHas(path: string): Promise<boolean>;
  storagePut(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  storageDel(path: string): Promise<void>;
  storageSignRead(physicalPath: string, expiresIn: number): Promise<string | null>;
  commitBundle(args: {
    userId: string;
    season: string;
    modelId: string;
    batchKey: string;
    kind: ImageKind;
    slots: Record<string, string>;
    nowIso: string;
  }): Promise<{ ok: boolean; replayed: boolean; img: any; permitImg?: any; imgOld: string[] }>;
  removeModelImages(args: {
    userId: string;
    season: string;
    modelId: string;
    batchKey: string;
    nowIso: string;
    target?: 'img' | 'permit';
  }): Promise<{ ok: boolean; replayed: boolean; img: any; permitImg?: any; imgOld: string[] }>;
  resolveAuthorizedPaths(
    userId: string,
    paths: string[],
    season: string | null,
    context: 'auto' | 'live' | 'arch',
  ): Promise<ResolvedPathRow[]>;
  listOrphanCandidates(graceSeconds: number, limit: number, nowIso: string): Promise<OrphanCandidate[]>;
  pathsInUse(paths: string[], graceSeconds: number, nowIso: string): Promise<string[]>;
  markUploadsGcDeleted(ids: string[], nowIso: string): Promise<void>;
}

export interface ImageCtx {
  store: ImageStore;
  now: () => Date;
}

export class HttpErr extends Error {
  constructor(public code: string, msg: string, public status = 400) {
    super(msg);
  }
}

// ======================================================================
//  CORS الصارم (APP_ORIGINS فقط — بدون '*')
// ======================================================================
const allowedOrigins = () =>
  env('APP_ORIGINS')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);

export function matchOrigin(rawOrigin: string): string | null {
  const origin = String(rawOrigin || '').trim().replace(/\/$/, '');
  if (!origin) return null;
  return allowedOrigins().includes(origin) ? origin : null;
}

export function corsHeaders(req?: Request): Record<string, string> {
  const base: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  const matched = req ? matchOrigin(req.headers.get('origin') || '') : null;
  if (matched) base['Access-Control-Allow-Origin'] = matched;
  return base;
}

const json = (o: unknown, s = 200, req?: Request) =>
  new Response(JSON.stringify(o), {
    status: s,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  });

// ======================================================================
//  أدوات التحقق من الملفات والمسارات والهاش
// ======================================================================
const hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function sha256Hex(b: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', b as BufferSource));
}

export function detectStrictImageFormat(bytes: Uint8Array): { mime: ImageMime; ext: ImageExt } | null {
  if (!bytes || bytes.length < 4) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

const VALID_SEASONS = new Set(['summer', 'winter']);
const VALID_SLOTS = new Set<ImageSlot>(['full', 'top', 'bottom', 'main', 'permit']);
const VALID_KINDS = new Set<ImageKind>(['one', 'set', 'permit']);

function assertSeason(raw: unknown): 'summer' | 'winter' {
  const s = String(raw || '').trim();
  if (!VALID_SEASONS.has(s)) throw new HttpErr('invalid_argument', 'الموسم غير صالح', 400);
  return s as 'summer' | 'winter';
}

function assertModelId(raw: unknown): string {
  const id = String(raw || '').trim();
  if (!id || id.length > 80 || !/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new HttpErr('invalid_argument', 'معرّف الموديل غير صالح', 400);
  }
  return id;
}

function assertSlot(raw: unknown): ImageSlot {
  const s = String(raw || '').trim() as ImageSlot;
  if (!VALID_SLOTS.has(s)) throw new HttpErr('invalid_argument', 'خانة الصورة غير صالحة', 400);
  return s;
}

function assertKey(raw: unknown, label: string): string {
  const k = String(raw || '').trim();
  if (!k || k.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(k)) {
    throw new HttpErr('invalid_argument', `مفتاح ${label} غير صالح أو مفقود`, 400);
  }
  return k;
}

export function generateServerImagePath(season: string, modelId: string, slot: ImageSlot, ext: ImageExt, now: Date): string {
  const rnd = new Uint8Array(8);
  crypto.getRandomValues(rnd);
  const rndHex = [...rnd].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${season}/${modelId}/${slot}-${now.getTime().toString(36)}-${rndHex}.${ext}`;
}

export async function readLimitedBody(req: Request, maxBytes: number): Promise<Uint8Array> {
  const cl = req.headers.get('content-length');
  if (cl !== null && /^\d+$/.test(cl.trim()) && Number(cl.trim()) > maxBytes) {
    throw new HttpErr('payload_too_large', 'حجم الطلب يتجاوز الحد الأقصى المسموح', 413);
  }
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpErr('payload_too_large', 'حجم الطلب يتجاوز الحد الأقصى المسموح', 413);
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof HttpErr) throw e;
    throw new HttpErr('bad_request', 'تعذّرت قراءة جسم الطلب', 400);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function validateAndReadImageFile(file: File): Promise<{
  bytes: Uint8Array;
  mime: ImageMime;
  ext: ImageExt;
  sha256: string;
}> {
  if (!(file instanceof Blob)) {
    throw new HttpErr('invalid_argument', 'ملف الصورة مفقود', 400);
  }
  if (file.size <= 0) {
    throw new HttpErr('invalid_argument', 'ملف الصورة فارغ', 400);
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new HttpErr('payload_too_large', 'حجم الصورة يتجاوز الحد الأقصى (5 MiB)', 413);
  }

  // قراءة دفقية بحد صارم 5 MiB حتى لا نعتمد على file.size فقط
  const reader = file.stream().getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value || !value.byteLength) continue;
    total += value.byteLength;
    if (total > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new HttpErr('payload_too_large', 'حجم الصورة يتجاوز الحد الأقصى (5 MiB)', 413);
    }
    chunks.push(value);
  }
  if (total <= 0) {
    throw new HttpErr('invalid_argument', 'ملف الصورة فارغ', 400);
  }
  const bytes = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.byteLength;
  }

  const detected = detectStrictImageFormat(bytes);
  if (!detected) {
    throw new HttpErr('unsupported_media_type', 'نوع الصورة غير مدعوم أو التوقيع الثنائي غير صالح (JPEG/PNG/WebP فقط)', 415);
  }

  const rawType = String(file.type || '').trim().toLowerCase().split(';')[0];
  if (rawType && rawType !== 'application/octet-stream') {
    const normType = rawType === 'image/jpg' ? 'image/jpeg' : rawType;
    if (normType !== detected.mime) {
      throw new HttpErr('unsupported_media_type', 'نوع MIME المعلن لا يطابق محتوى الصورة الفعلي', 415);
    }
  }

  const rawName = String((file as any).name || '').trim().toLowerCase();
  if (rawName && rawName !== 'blob') {
    const m = rawName.match(/\.([a-z0-9]{1,8})$/);
    if (m) {
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
      if (ext !== detected.ext) {
        throw new HttpErr('unsupported_media_type', 'امتداد الملف لا يطابق نوع الصورة الفعلي', 415);
      }
    }
  }

  const sha256 = await sha256Hex(bytes);
  return { bytes, mime: detected.mime, ext: detected.ext, sha256 };
}

function mapDbErr(e: unknown): HttpErr {
  if (e instanceof HttpErr) return e;
  const msg = String((e as Error)?.message || e || '');
  if (/forbidden|42501|permission/i.test(msg)) {
    return new HttpErr('permission-denied', 'ليست لديك صلاحية لتنفيذ هذه العملية', 403);
  }
  if (/idempotency_conflict/i.test(msg)) {
    return new HttpErr('idempotency_conflict', 'تعارض في مفتاح عدم التكرار: البيانات مختلفة لنفس المفتاح', 409);
  }
  if (/upload_not_found/i.test(msg)) {
    return new HttpErr('not_found', 'ملف مرفوع مفقود أو لا يخص هذا المستخدم/الموديل', 404);
  }
  if (/not_found/i.test(msg)) {
    return new HttpErr('not_found', 'الموديل غير موجود في هذا الموسم', 404);
  }
  if (/bucket.*not found|bucket-missing/i.test(msg)) {
    return new HttpErr('bucket-missing', 'حاوية الصور model-images غير موجودة', 412);
  }
  if (/invalid_argument|22023/i.test(msg)) {
    return new HttpErr('invalid_argument', 'معاملات الطلب غير صالحة', 400);
  }
  return new HttpErr('internal', 'خطأ غير متوقع في الخادم', 500);
}

// ======================================================================
//  مخزن Supabase الحقيقي (service_role)
// ======================================================================
export function supabaseStore(): ImageStore {
  const url = env('SUPABASE_URL'), key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const ck = <T>(r: { data: T; error: any }): T => {
    if (r.error) throw new Error(r.error.message || r.error.code || 'db error');
    return r.data;
  };

  return {
    async getUser(jwt) {
      const { data, error } = await sb.auth.getUser(jwt);
      return error || !data?.user ? null : { id: data.user.id };
    },
    async getPermissions(userId) {
      return ck(await sb.rpc('silio_model_image_permissions', { p_user_id: userId })) as ImagePermissions;
    },
    async modelExists(season, modelId) {
      const d = ck(await sb.from('models').select('id').eq('season', season).eq('id', modelId).maybeSingle());
      return Boolean(d);
    },
    async uploadStartIdempotent(a) {
      const ins = await sb
        .from('model_image_uploads')
        .insert({
          idempotency_key: a.idempotencyKey,
          batch_key: a.batchKey,
          user_id: a.userId,
          season: a.season,
          model_id: a.modelId,
          slot: a.slot,
          storage_path: a.proposedPath,
          payload_sha256: a.payloadSha256,
          mime_type: a.mimeType,
          size_bytes: a.sizeBytes,
          status: 'uploading',
          created_at: a.nowIso,
          updated_at: a.nowIso,
        })
        .select('id,storage_path')
        .maybeSingle();

      if (!ins.error && ins.data) {
        return { action: 'proceed', recordId: ins.data.id, storagePath: ins.data.storage_path };
      }
      if (ins.error && !/duplicate|unique|23505/i.test(String(ins.error.message || ins.error.code || ''))) {
        throw new Error(ins.error.message || 'upload insert error');
      }

      const existing = ck(
        await sb
          .from('model_image_uploads')
          .select('*')
          .eq('user_id', a.userId)
          .eq('season', a.season)
          .eq('model_id', a.modelId)
          .eq('slot', a.slot)
          .eq('idempotency_key', a.idempotencyKey)
          .single(),
      ) as UploadRecord;

      if (existing.payload_sha256 !== a.payloadSha256 || existing.mime_type !== a.mimeType || existing.size_bytes !== a.sizeBytes) {
        return { action: 'conflict', reason: 'idempotency_payload_mismatch' };
      }

      if (existing.status === 'uploaded' || existing.status === 'committed') {
        return { action: 'replay', record: existing };
      }

      const ageMs = Date.parse(a.nowIso) - Date.parse(existing.updated_at);
      if (existing.status === 'uploading' && Number.isFinite(ageMs) && ageMs < UPLOAD_STALE_MS) {
        return { action: 'conflict', reason: 'upload_in_progress' };
      }

      // استرداد محاولة فاشلة أو متوقفة: نمنع سباق التحديث بفحص status & updated_at
      const upd = await sb
        .from('model_image_uploads')
        .update({
          storage_path: a.proposedPath,
          status: 'uploading',
          error_text: null,
          updated_at: a.nowIso,
        })
        .eq('id', existing.id)
        .eq('status', existing.status)
        .eq('updated_at', existing.updated_at)
        .select('id,storage_path')
        .maybeSingle();

      if (upd.error || !upd.data) {
        return { action: 'conflict', reason: 'upload_in_progress' };
      }
      return { action: 'proceed', recordId: upd.data.id, storagePath: upd.data.storage_path };
    },
    async uploadFinish(recordId, status, nowIso, errorText) {
      ck(
        await sb
          .from('model_image_uploads')
          .update({
            status,
            error_text: errorText ? errorText.slice(0, 400) : null,
            updated_at: nowIso,
          })
          .eq('id', recordId),
      );
    },
    async storageHas(path) {
      const clean = path.replace(/^\/+/, '');
      const idx = clean.lastIndexOf('/');
      const dir = idx >= 0 ? clean.slice(0, idx) : '';
      const file = idx >= 0 ? clean.slice(idx + 1) : clean;
      const { data, error } = await sb.storage.from(BUCKET).list(dir, { search: file, limit: 100 });
      if (error) {
        if (/bucket.*not found|not found/i.test(error.message || '')) throw new HttpErr('bucket-missing', 'حاوية الصور غير موجودة', 412);
        return false;
      }
      return Array.isArray(data) && data.some((x) => x.name === file);
    },
    async storagePut(path, bytes, mime) {
      const { error } = await sb.storage.from(BUCKET).upload(path, bytes, {
        contentType: mime,
        upsert: false,
        cacheControl: '31536000',
      });
      if (error) {
        const msg = String(error.message || '');
        if (/bucket.*not found/i.test(msg)) {
          throw new HttpErr('bucket-missing', 'حاوية الصور غير موجودة', 412);
        }
        throw new HttpErr('storage-error', msg || 'تعذّر رفع الصورة', 502);
      }
    },
    async storageDel(path) {
      await sb.storage.from(BUCKET).remove([path]).catch(() => {});
    },
    async storageSignRead(physicalPath, expiresIn) {
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(physicalPath, expiresIn);
      if (error || !data?.signedUrl) {
        if (/bucket.*not found/i.test(String(error?.message || ''))) {
          throw new HttpErr('bucket-missing', 'حاوية الصور غير موجودة', 412);
        }
        return null;
      }
      return data.signedUrl;
    },
    async commitBundle(a) {
      return ck(
        await sb.rpc('silio_commit_model_images', {
          p_user_id: a.userId,
          p_season: a.season,
          p_model_id: a.modelId,
          p_batch_key: a.batchKey,
          p_kind: a.kind,
          p_slots: a.slots,
          p_now: a.nowIso,
        }),
      ) as { ok: boolean; replayed: boolean; img: any; permitImg?: any; imgOld: string[] };
    },
    async removeModelImages(a) {
      const params: Record<string, unknown> = {
        p_user_id: a.userId,
        p_season: a.season,
        p_model_id: a.modelId,
        p_batch_key: a.batchKey,
        p_now: a.nowIso,
      };
      if (a.target && a.target !== 'img') params.p_target = a.target;
      return ck(
        await sb.rpc('silio_remove_model_images', params),
      ) as { ok: boolean; replayed: boolean; img: any; permitImg?: any; imgOld: string[] };
    },
    async resolveAuthorizedPaths(userId, paths, season, context) {
      return ck(
        await sb.rpc('silio_resolve_authorized_image_paths', {
          p_user_id: userId,
          p_paths: paths,
          p_season: season,
          p_context: context,
        }),
      ) as ResolvedPathRow[];
    },
    async listOrphanCandidates(graceSeconds, limit, nowIso) {
      return ck(
        await sb.rpc('silio_list_orphan_image_candidates', {
          p_grace_seconds: graceSeconds,
          p_limit: limit,
          p_now: nowIso,
        }),
      ) as OrphanCandidate[];
    },
    async pathsInUse(paths, graceSeconds, nowIso) {
      const rows = ck(
        await sb.rpc('silio_model_image_paths_in_use', {
          p_paths: paths,
          p_grace_seconds: graceSeconds,
          p_now: nowIso,
        }),
      ) as { storage_path: string }[];
      return (rows || []).map((r) => r.storage_path);
    },
    async markUploadsGcDeleted(ids, nowIso) {
      if (!ids.length) return;
      ck(
        await sb
          .from('model_image_uploads')
          .update({ status: 'gc_deleted', updated_at: nowIso })
          .in('id', ids),
      );
    },
  };
}

// ======================================================================
//  منطق العمليات المحمية
// ======================================================================
async function requireActiveAuth(req: Request, c: ImageCtx): Promise<{ userId: string; perms: ImagePermissions }> {
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const u = jwt ? await c.store.getUser(jwt) : null;
  if (!u) throw new HttpErr('unauthorized', 'سجّل الدخول أولاً', 401);
  const perms = await c.store.getPermissions(u.id);
  if (!perms || !perms.active) {
    throw new HttpErr('permission-denied', 'الحساب غير مفعّل أو غير مسجّل', 403);
  }
  return { userId: u.id, perms };
}

async function uploadValidatedSlot(
  c: ImageCtx,
  args: {
    userId: string;
    season: 'summer' | 'winter';
    modelId: string;
    slot: ImageSlot;
    idempotencyKey: string;
    batchKey: string | null;
    file: File;
  },
): Promise<{
  recordId: string;
  path: string;
  sha256: string;
  mime: ImageMime;
  size: number;
  replayed: boolean;
  freshlyUploaded: boolean;
}> {
  const parsed = await validateAndReadImageFile(args.file);
  const now = c.now();
  const nowIso = now.toISOString();
  const proposedPath = generateServerImagePath(args.season, args.modelId, args.slot, parsed.ext, now);

  const st = await c.store.uploadStartIdempotent({
    idempotencyKey: args.idempotencyKey,
    batchKey: args.batchKey,
    userId: args.userId,
    season: args.season,
    modelId: args.modelId,
    slot: args.slot,
    proposedPath,
    payloadSha256: parsed.sha256,
    mimeType: parsed.mime,
    sizeBytes: parsed.bytes.byteLength,
    nowIso,
  });

  if (st.action === 'conflict') {
    throw new HttpErr('idempotency_conflict', 'تعارض في عدم التكرار أو عملية رفع قيد التنفيذ الآن', 409);
  }
  if (st.action === 'replay') {
    const rec = st.record;
    // التحقق من وجود الملف فعلياً عند إعادة التشغيل حتى لا نعيد مساراً مبتوراً
    if (await c.store.storageHas(rec.storage_path)) {
      return {
        recordId: rec.id,
        path: rec.storage_path,
        sha256: rec.payload_sha256,
        mime: rec.mime_type,
        size: rec.size_bytes,
        replayed: true,
        freshlyUploaded: false,
      };
    }
    // إذا فُقد الملف بشكل غير متوقع رغم حالة uploaded، نحدّث إلى failed ليُعاد الرفع بمسار جديد
    await c.store.uploadFinish(rec.id, 'failed', nowIso, 'missing_in_storage_on_replay');
    const retrySt = await c.store.uploadStartIdempotent({
      idempotencyKey: args.idempotencyKey,
      batchKey: args.batchKey,
      userId: args.userId,
      season: args.season,
      modelId: args.modelId,
      slot: args.slot,
      proposedPath: generateServerImagePath(args.season, args.modelId, args.slot, parsed.ext, now),
      payloadSha256: parsed.sha256,
      mimeType: parsed.mime,
      sizeBytes: parsed.bytes.byteLength,
      nowIso,
    });
    if (retrySt.action !== 'proceed') {
      throw new HttpErr('idempotency_conflict', 'تعذّر استئناف رفع الملف المفقود', 409);
    }
    try {
      await c.store.storagePut(retrySt.storagePath, parsed.bytes, parsed.mime);
      await c.store.uploadFinish(retrySt.recordId, 'uploaded', c.now().toISOString());
      return {
        recordId: retrySt.recordId,
        path: retrySt.storagePath,
        sha256: parsed.sha256,
        mime: parsed.mime,
        size: parsed.bytes.byteLength,
        replayed: false,
        freshlyUploaded: true,
      };
    } catch (e) {
      await c.store.uploadFinish(retrySt.recordId, 'failed', c.now().toISOString(), String((e as Error)?.message || e));
      throw mapDbErr(e);
    }
  }

  try {
    await c.store.storagePut(st.storagePath, parsed.bytes, parsed.mime);
    await c.store.uploadFinish(st.recordId, 'uploaded', c.now().toISOString());
    return {
      recordId: st.recordId,
      path: st.storagePath,
      sha256: parsed.sha256,
      mime: parsed.mime,
      size: parsed.bytes.byteLength,
      replayed: false,
      freshlyUploaded: true,
    };
  } catch (e) {
    await c.store.uploadFinish(st.recordId, 'failed', c.now().toISOString(), String((e as Error)?.message || e));
    throw mapDbErr(e);
  }
}

async function handleMultipart(req: Request, c: ImageCtx): Promise<Response> {
  const { userId, perms } = await requireActiveAuth(req, c);
  const ct = String(req.headers.get('content-type') || '');
  const raw = await readLimitedBody(req, MAX_BUNDLE_REQ_BYTES);
  let fd: FormData;
  try {
    fd = await new Request('http://local/upload', {
      method: 'POST',
      headers: { 'content-type': ct },
      body: raw as unknown as BodyInit,
    }).formData();
  } catch {
    throw new HttpErr('bad_request', 'صيغة multipart/form-data غير صالحة', 400);
  }

  const action = String(fd.get('action') || '').trim();
  if (action !== 'upload-slot' && action !== 'upload-and-commit') {
    throw new HttpErr('unknown_action', 'إجراء غير معروف', 400);
  }

  // التحقق من الصلاحية أولاً قبل كشف أي تفاصيل عن بنية الموديل
  if (!perms.can_edit_short) {
    throw new HttpErr('permission-denied', 'ليست لديك صلاحية رفع أو تعديل صور الموديلات', 403);
  }

  const season = assertSeason(fd.get('season'));
  const modelId = assertModelId(fd.get('modelId'));

  if (!(await c.store.modelExists(season, modelId))) {
    throw new HttpErr('not_found', 'الموديل غير موجود في هذا الموسم', 404);
  }

  if (action === 'upload-slot') {
    if (raw.byteLength > MAX_SLOT_REQ_BYTES) {
      throw new HttpErr('payload_too_large', 'حجم الطلب يتجاوز الحد الأقصى للصورة الواحدة (5 MiB)', 413);
    }
    const slot = assertSlot(fd.get('slot'));
    const idempotencyKey = assertKey(fd.get('idempotencyKey'), 'idempotencyKey');
    const rawBatch = fd.get('batchKey');
    const batchKey = rawBatch ? assertKey(rawBatch, 'batchKey') : null;
    const file = fd.get('file');
    if (!(file instanceof File)) {
      throw new HttpErr('invalid_argument', 'حقل file مطلوب', 400);
    }
    const { recordId: _rid, ...slotOut } = await uploadValidatedSlot(c, {
      userId,
      season,
      modelId,
      slot,
      idempotencyKey,
      batchKey,
      file,
    });
    return json({ ok: true, ...slotOut }, 200, req);
  }

  // upload-and-commit: رفع كل الخانات (one: full+main | set: full+top+bottom | permit: permit) + اعتماد ذرّي
  const kind = String(fd.get('kind') || '').trim() as ImageKind;
  if (!VALID_KINDS.has(kind)) {
    throw new HttpErr('invalid_argument', 'نوع صورة الموديل يجب أن يكون one أو set أو permit', 400);
  }
  const batchKey = assertKey(fd.get('batchKey'), 'batchKey');
  const reqSlots: ImageSlot[] = kind === 'set' ? ['full', 'top', 'bottom'] : kind === 'one' ? ['full', 'main'] : ['permit'];
  const forbidSlots: ImageSlot[] = kind === 'set'
    ? ['main', 'permit']
    : kind === 'one'
      ? ['top', 'bottom', 'permit']
      : ['full', 'top', 'bottom', 'main'];
  for (const fs of forbidSlots) {
    if (fd.get(fs) !== null) {
      throw new HttpErr('invalid_argument', `الخانة ${fs} لا تتوافق مع نوع ${kind}`, 400);
    }
  }

  const filesMap: Partial<Record<ImageSlot, File>> = {};
  for (const sl of reqSlots) {
    const f = fd.get(sl);
    if (!(f instanceof File)) {
      throw new HttpErr('invalid_argument', `الخانة المطلوبة مفقودة: ${sl} — لا يُسمح بحفظ مجموعة جزئية`, 400);
    }
    filesMap[sl] = f;
  }

  // أولاً: فحص كل الملفات قبل أي رفع إلى Storage حتى لا تبقى بقايا عند رفض ملف متأخر
  for (const sl of reqSlots) {
    await validateAndReadImageFile(filesMap[sl]!);
  }

  const slotsOut: Record<string, string> = {};
  const newlyCreated: { recordId: string; path: string; idempotencyKey: string }[] = [];
  try {
    for (const sl of reqSlots) {
      const idem = `${batchKey}:${sl}`;
      const up = await uploadValidatedSlot(c, {
        userId,
        season,
        modelId,
        slot: sl,
        idempotencyKey: idem,
        batchKey,
        file: filesMap[sl]!,
      });
      slotsOut[sl] = up.path;
      if (up.freshlyUploaded) newlyCreated.push({ recordId: up.recordId, path: up.path, idempotencyKey: idem });
    }

    const commitRes = await c.store.commitBundle({
      userId,
      season,
      modelId,
      batchKey,
      kind,
      slots: slotsOut,
      nowIso: c.now().toISOString(),
    });
    return json(commitRes, 200, req);
  } catch (e) {
    // تراجع فوري آمن فقط للملفات الطازجة التي أُنشئت في هذه المحاولة الفاشلة إن لم تُعتمد
    for (const created of newlyCreated) {
      await c.store.uploadFinish(created.recordId, 'failed', c.now().toISOString(), 'bundle_aborted').catch(() => {});
      const stillUsed = await c.store.pathsInUse([created.path], 86400, c.now().toISOString()).catch(() => [created.path]);
      if (!stillUsed.includes(created.path)) {
        await c.store.storageDel(created.path);
      }
    }
    throw mapDbErr(e);
  }
}

async function handleJson(req: Request, c: ImageCtx): Promise<Response> {
  const { userId, perms } = await requireActiveAuth(req, c);
  const raw = await readLimitedBody(req, 512 * 1024);
  let b: any = {};
  try {
    b = raw.byteLength ? JSON.parse(new TextDecoder().decode(raw)) : {};
  } catch {
    throw new HttpErr('bad_request', 'جسم JSON غير صالح', 400);
  }

  const action = String(b?.action || '').trim();
  switch (action) {
    case 'commit-bundle': {
      if (!perms.can_edit_short) {
        throw new HttpErr('permission-denied', 'ليست لديك صلاحية اعتماد صور الموديلات', 403);
      }
      const season = assertSeason(b.season);
      const modelId = assertModelId(b.modelId);
      const batchKey = assertKey(b.batchKey, 'batchKey');
      const kind = String(b.kind || '').trim() as ImageKind;
      if (!VALID_KINDS.has(kind)) throw new HttpErr('invalid_argument', 'نوع الصورة غير صالح', 400);
      if (!b.slots || typeof b.slots !== 'object' || Array.isArray(b.slots)) {
        throw new HttpErr('invalid_argument', 'كائن slots مطلوب', 400);
      }
      const res = await c.store.commitBundle({
        userId,
        season,
        modelId,
        batchKey,
        kind,
        slots: b.slots,
        nowIso: c.now().toISOString(),
      }).catch((e) => { throw mapDbErr(e); });
      return json(res, 200, req);
    }

    case 'remove-images': {
      if (!perms.can_edit_short) {
        throw new HttpErr('permission-denied', 'ليست لديك صلاحية إزالة صور الموديلات', 403);
      }
      const season = assertSeason(b.season);
      const modelId = assertModelId(b.modelId);
      const batchKey = assertKey(b.batchKey, 'batchKey');
      const targetRaw = b.target != null ? String(b.target).trim() : 'img';
      if (targetRaw !== 'img' && targetRaw !== 'permit') {
        throw new HttpErr('invalid_argument', 'الهدف المطلوب إزالته غير صالح', 400);
      }
      const res = await c.store.removeModelImages({
        userId,
        season,
        modelId,
        batchKey,
        nowIso: c.now().toISOString(),
        target: targetRaw,
      }).catch((e) => { throw mapDbErr(e); });
      return json(res, 200, req);
    }

    case 'resolve-image-urls': {
      const rawPaths = Array.isArray(b.paths) ? b.paths : (typeof b.path === 'string' ? [b.path] : []);
      if (!rawPaths.length || rawPaths.length > 60) {
        throw new HttpErr('invalid_argument', 'قائمة المسارات مطلوبة (1 إلى 60 مساراً)', 400);
      }
      const paths = rawPaths.map((x: unknown) => String(x || '').trim());
      const season = b.season != null && String(b.season).trim() !== '' ? assertSeason(b.season) : null;
      const contextRaw = String(b.context || 'auto').trim();
      if (!['auto', 'live', 'arch'].includes(contextRaw)) {
        throw new HttpErr('invalid_argument', 'سياق العرض غير صالح', 400);
      }
      const context = contextRaw as 'auto' | 'live' | 'arch';

      const rows = await c.store.resolveAuthorizedPaths(userId, paths, season, context).catch((e) => {
        throw mapDbErr(e);
      });

      const urls: Record<string, { signedUrl: string; expiresIn: number }> = {};
      const denied: Record<string, string> = {};
      const missing: Record<string, string> = {};

      for (const row of rows) {
        if (!row.authorized || !row.physical_path) {
          denied[row.logical_path] = row.reason || 'forbidden';
          continue;
        }
        // أولوية model_image_links على المسار المنطقي: إذا وُجد رابط مكسور (dangling) لا نعود لمسار قديم غير معتمد
        const signed = await c.store.storageSignRead(row.physical_path, SIGNED_READ_TTL_SECONDS);
        if (!signed) {
          missing[row.logical_path] = row.linked ? 'dangling_link' : 'not_found';
          continue;
        }
        urls[row.logical_path] = { signedUrl: signed, expiresIn: SIGNED_READ_TTL_SECONDS };
      }

      // في طلب مسار مفرد غير مصرح أو مفقود، نُرجع خطأ واضحاً متوافقاً مع BE.imgUrl
      if (typeof b.path === 'string' && !Array.isArray(b.paths)) {
        const single = paths[0];
        if (denied[single]) throw new HttpErr('permission-denied', 'ليست لديك صلاحية عرض هذه الصورة', 403);
        if (missing[single]) throw new HttpErr('not_found', 'الصورة غير موجودة في التخزين', 404);
      }

      return json(
        {
          ok: true,
          expiresIn: SIGNED_READ_TTL_SECONDS,
          urls,
          denied,
          missing,
        },
        200,
        req,
      );
    }

    case 'cleanup-orphans': {
      if (perms.role !== 'a') {
        throw new HttpErr('forbidden', 'تنظيف الملفات اليتيمة للمدير فقط', 403);
      }
      const graceSeconds = Math.max(3600, Math.min(365 * 86400, Number(b.graceSeconds ?? 86400) || 86400));
      const limit = Math.max(1, Math.min(500, Number(b.limit ?? 200) || 200));
      const nowIso = c.now().toISOString();
      const candidates = await c.store.listOrphanCandidates(graceSeconds, limit, nowIso);
      if (!candidates.length) {
        return json({ ok: true, checked: 0, deleted: 0, skippedInUse: 0 }, 200, req);
      }
      const inUseSet = new Set(await c.store.pathsInUse(candidates.map((x) => x.storage_path), graceSeconds, nowIso));
      const deletedIds: string[] = [];
      let skippedInUse = 0;

      for (const cand of candidates) {
        // تحقق مزدوج قبل الحذف حتى لا تُمس أي صورة في models/imgOld/archive_rows/model_image_links
        if (inUseSet.has(cand.storage_path)) {
          skippedInUse++;
          continue;
        }
        await c.store.storageDel(cand.storage_path);
        deletedIds.push(cand.id);
      }
      await c.store.markUploadsGcDeleted(deletedIds, nowIso);
      return json(
        {
          ok: true,
          checked: candidates.length,
          deleted: deletedIds.length,
          skippedInUse,
        },
        200,
        req,
      );
    }

    default:
      throw new HttpErr('unknown_action', 'إجراء غير معروف', 400);
  }
}

export async function handle(req: Request, c: ImageCtx): Promise<Response> {
  const reqOrigin = req.headers.get('origin');
  if (req.method === 'OPTIONS') {
    if (reqOrigin && !matchOrigin(reqOrigin)) {
      return new Response(
        JSON.stringify({ error: 'bad_origin', message: 'عنوان الموقع غير مضاف في APP_ORIGINS' }),
        { status: 403, headers: { 'Content-Type': 'application/json', Vary: 'Origin' } },
      );
    }
    return new Response('ok', { status: 200, headers: corsHeaders(req) });
  }
  try {
    if (req.method !== 'POST') throw new HttpErr('method_not_allowed', 'POST only', 405);
    if (reqOrigin && !matchOrigin(reqOrigin)) {
      throw new HttpErr('bad_origin', 'عنوان الموقع غير مضاف في APP_ORIGINS', 403);
    }

    const ct = String(req.headers.get('content-type') || '').toLowerCase();
    if (ct.startsWith('multipart/form-data')) {
      return await handleMultipart(req, c);
    }
    return await handleJson(req, c);
  } catch (e) {
    const he = mapDbErr(e);
    if (he.status >= 500) console.error('model-images', e);
    return json({ error: he.code, message: he.message }, he.status, req);
  }
}

if (env('SILIO_TEST') !== '1' && typeof Deno !== 'undefined' && Deno.serve) {
  const store = supabaseStore();
  Deno.serve((req) => handle(req, { store, now: () => new Date() }));
}
