// Supabase Edge Function: vision-scan
// بوابة خادمية محمية لنظام VISION SCAN (التعرف البصري على الملابس + قراءة أذون القص + الفهرسة البصرية).
// • تتحقق الدالة من JWT (auth.getUser) + الحساب الفعّال (!off) + صلاحية vision.access على الخادم (silio_can_vision_user).
// • تفرض CORS صارماً من APP_ORIGINS فقط (بلا '*') وتتحقق من Magic Bytes (JPEG/PNG/WebP) وحد 5 MiB الفعلي.
// • تبحث تلقائياً في جميع المواسم (summer و winter) مباشرةً من public.models و vision_model_signatures بلا قاعدة مكررة.
// • تستدعي Gemini من الخادم فقط عبر متغير البيئة السري GEMINI_API_KEY (في ترويسة x-goog-api-key وليس الرابط).
// • لا تخزّن صوراً أو Base64 في قاعدة البيانات، ولا تسمح بالوصول لمسارات عشوائية خارج صور الموديلات المسموح بها.
//
// الأسرار المطلوبة على الخادم عند النشر:
//   APP_ORIGINS, GEMINI_API_KEY  (واختيارياً GEMINI_MODEL، الافتراضي gemini-3.1-flash-lite)
// يحقنها Supabase تلقائياً:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

export const BUCKET = 'model-images';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_VARIANT_IMAGES = 2;
export const MAX_ROI_IMAGES = 3;
export const MAX_MULTIPART_BYTES = MAX_IMAGE_BYTES + 2 * 1024 * 1024 + 512 * 1024; // حد كلي للأصل + النسخ المحسّنة والمناطق المكبرة
export const MAX_JSON_BYTES = 256 * 1024; // 256 KiB لطلبات JSON
export const SCAN_DEDUP_TTL_MS = 120_000; // نافذة منع تكرار نتائج أو سجلات نفس الفحص أثناء إعادة المحاولة
export const SIGNED_READ_TTL_SECONDS = 300; // 300 ثانية
export const DEFAULT_GEMINI_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_GEMINI_TIMEOUT_MS = 28_000;
export const DEFAULT_REQUEST_BUDGET_MS = 30_000; // ميزانية زمنية كلية للخادم تبقى دون مهلة المتصفح (34 ثانية)
export const STORED_SCAN_REQUEST_BUDGET_MS = 48_000; // ميزانية آمنة لفحص الصور المحفوظة (scan-stored) تشمل تنزيل التخزين ومرحلتي التحليل والمقارنة
export const GEMINI_TRANSIENT_MAX_ATTEMPTS = 3; // المحاولة الأولى + محاولتا إعادة محدودتان للأخطاء المؤقتة فقط
export const GEMINI_TRANSIENT_BACKOFF_MS = [750, 1650]; // تأخير تدريجي بين المحاولات المؤقتة على الخادم
export const GEMINI_RETRY_MIN_REMAINING_MS = 5_000; // أقل وقت متبقٍ لبدء إعادة محاولة آمنة دون استنزاف المهلة
export const SCHEMA_VERSION = 1;
export const GARMENT_CONFIDENT_THRESHOLD = 0.65;
export const GARMENT_MIN_RELIABLE_THRESHOLD = 0.58;
export const GARMENT_MIN_CANDIDATE_THRESHOLD = 0.40;
export const MAX_GARMENT_RESULTS = 3;
export const PERMIT_CONFIDENT_THRESHOLD = 0.70;
export const MAX_GARMENT_COMPARE_CANDIDATES = 6;
export const MAX_INDEX_BATCH = 12;
export const MAX_INDEX_RETRY_ATTEMPTS = 3;
export const MAX_INDEX_RETRY_ITEMS = 250;
export const DEFAULT_PAGE_SIZE = 200;
export const MAX_PAGINATION_PAGES = 200;

export interface SyncRetryItemInput {
  season: 'summer' | 'winter';
  model_id: string;
  image_slot: VisionSlot;
  attempts: number;
}

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const env = (k: string) => (typeof Deno !== 'undefined' ? Deno.env.get(k) ?? '' : '');

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';
export type ImageExt = 'jpg' | 'png' | 'webp';
export type VisionSlot = 'main' | 'top' | 'bottom' | 'permit';

export interface ValidatedScanImage {
  bytes: Uint8Array;
  mime: ImageMime;
  ext: ImageExt;
  sha256: string;
  role: 'original' | 'variant' | 'roi';
  label: string;
}

export interface ScanRequestMeta {
  scanGroupId: string | null;
  attempt: number;
  maxAttempts: number;
  finalAttempt: boolean;
  clientBudgetMs: number | null;
  serverMaxBudgetMs?: number;
  variants: ValidatedScanImage[];
  rois: ValidatedScanImage[];
  preprocessMeta: Record<string, unknown> | null;
}

export function isRetryableScanHttpError(err: HttpErr): boolean {
  if (typeof err.retryable === 'boolean') return err.retryable;
  if (
    err.code === 'gemini_not_configured' ||
    err.code === 'gemini_auth_error' ||
    err.code === 'gemini_bad_response' ||
    err.code === 'model_unavailable'
  ) {
    return false;
  }
  return (
    err.status === 408 ||
    err.status === 429 ||
    err.status === 500 ||
    err.status === 502 ||
    err.status === 503 ||
    err.status === 504
  );
}

export interface VisionUserInfo {
  id: string;
  name: string;
  role: string;
  off: boolean;
}

export interface ResolvedVisionPath {
  logical_path: string;
  authorized: boolean;
  reason: string | null;
  physical_path: string | null;
  linked: boolean;
}

export interface CatalogCandidateRow {
  season: 'summer' | 'winter';
  model_id: string;
  model_code: string;
  model_type: string;
  model_kind: string;
  fabric: string;
  done: boolean;
  image_slot: VisionSlot;
  logical_path: string;
  physical_path: string;
  link_sha256: string | null;
  sig_sha256: string | null;
  sig_provider: string | null;
  sig_model_version: string | null;
  sig_schema_version: number | null;
  visual_profile: Record<string, unknown> | null;
  search_text: string | null;
  indexed_at: string | null;
  needs_index: boolean;
}

export interface VisionModelRow {
  season: 'summer' | 'winter';
  model_id: string;
  model_code: string;
  model_type: string;
  model_kind: string;
  fabric: string;
  done: boolean;
  img_main: string | null;
  img_top: string | null;
  img_bottom: string | null;
  permit_main: string | null;
}

export interface VisionScanLogRow {
  id: string;
  created_at: string;
  user_id: string;
  user_name: string;
  scan_mode: 'auto' | 'garment' | 'permit';
  season_scope: 'all' | 'summer' | 'winter';
  query_sha256: string | null;
  status: 'matched' | 'no_match' | 'uncertain' | 'error';
  top_season: 'summer' | 'winter' | null;
  top_model_id: string | null;
  top_model_code: string | null;
  top_confidence: number | null;
  candidates: unknown[];
  extracted: Record<string, unknown>;
  provider: string;
  model_version: string | null;
  latency_ms: number | null;
  error_code: string | null;
}

export interface VisionStore {
  getUser(jwt: string): Promise<{ id: string } | null>;
  getUserInfo(userId: string): Promise<VisionUserInfo | null>;
  canVisionUser(userId: string): Promise<boolean>;
  resolveVisionImagePaths(
    userId: string,
    paths: string[],
    season: 'summer' | 'winter' | null,
  ): Promise<ResolvedVisionPath[]>;
  imageLinks(seasons: Array<'summer' | 'winter'>): Promise<
    Array<{ season: 'summer' | 'winter'; model_id: string; slot: string; logical_path: string }>
  >;
  catalogCandidates(
    userId: string,
    season: 'summer' | 'winter' | null,
    modelVersion: string | null,
    schemaVersion: number,
    limit?: number | null,
    afterSeason?: 'summer' | 'winter' | null,
    afterModelId?: string | null,
    afterSlot?: VisionSlot | null,
  ): Promise<CatalogCandidateRow[]>;
  modelsSearch(
    userId: string,
    query: string,
    season: 'summer' | 'winter' | null,
    limit: number,
    afterSeason?: 'summer' | 'winter' | null,
    afterId?: string | null,
  ): Promise<VisionModelRow[]>;
  signatureUpsert(args: {
    season: 'summer' | 'winter';
    modelId: string;
    imageSlot: VisionSlot;
    logicalPath: string;
    physicalPath: string;
    imageSha256: string;
    provider: string;
    modelVersion: string;
    schemaVersion: number;
    visualProfile: Record<string, unknown>;
    searchText: string;
    force: boolean;
    nowIso: string;
  }): Promise<{ ok: boolean; status: 'inserted' | 'updated' | 'unchanged'; skipped: boolean }>;
  pruneStaleSignatures(): Promise<number>;
  scanLogInsert(args: {
    userId: string;
    userName: string;
    scanMode: 'auto' | 'garment' | 'permit';
    seasonScope: 'all' | 'summer' | 'winter';
    querySha256: string | null;
    status: 'matched' | 'no_match' | 'uncertain' | 'error';
    topSeason: 'summer' | 'winter' | null;
    topModelId: string | null;
    topModelCode: string | null;
    topConfidence: number | null;
    candidates: unknown[];
    extracted: Record<string, unknown>;
    provider: string;
    modelVersion: string | null;
    latencyMs: number | null;
    errorCode: string | null;
    nowIso: string;
  }): Promise<string>;
  scanLogsList(userId: string, isAdmin: boolean, limit: number, mineOnly?: boolean): Promise<VisionScanLogRow[]>;
  scanLogDelete?(
    userId: string,
    isAdmin: boolean,
    logId: string,
  ): Promise<{ deleted: boolean; forbidden: boolean }>;
  scanLogsClear?(
    userId: string,
    isAdmin: boolean,
    scope: 'mine' | 'all',
    targetUserId?: string | null,
  ): Promise<{ deletedCount: number }>;
  storageDownload(physicalPath: string): Promise<Uint8Array | null>;
  storageSignRead(physicalPath: string, expiresIn: number): Promise<string | null>;
}

export interface VisionCtx {
  store: VisionStore;
  fetchFn: typeof fetch;
  now: () => Date;
  geminiTimeoutMs?: number;
  pageSize?: number;
  logFn?: (line: string) => void;
}

export class HttpErr extends Error {
  constructor(
    public code: string,
    msg: string,
    public status = 400,
    public retryable?: boolean,
  ) {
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
//  أدوات التحقق من الصور والتوقيع الثنائي والترميز الآمن
// ======================================================================
const hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(b: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', b as BufferSource));
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    bin += String.fromCharCode(...sub);
  }
  return btoa(bin);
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

export async function readLimitedBody(req: Request, maxBytes: number): Promise<Uint8Array> {
  const cl = req.headers.get('content-length');
  if (cl !== null && /^\d+$/.test(cl.trim()) && Number(cl.trim()) > maxBytes) {
    throw new HttpErr('payload_too_large', 'حجم الطلب يتجاوز الحد الأقصى المسموح (5 MiB)', 413);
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
        throw new HttpErr('payload_too_large', 'حجم الطلب يتجاوز الحد الأقصى المسموح (5 MiB)', 413);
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
    throw new HttpErr('invalid_argument', 'ملف الصورة مطلوب', 400);
  }
  if (file.size <= 0) {
    throw new HttpErr('invalid_argument', 'ملف الصورة فارغ', 400);
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new HttpErr('payload_too_large', 'حجم الصورة يتجاوز الحد الأقصى المسموح (5 MiB)', 413);
  }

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
      throw new HttpErr('payload_too_large', 'حجم الصورة يتجاوز الحد الأقصى المسموح (5 MiB)', 413);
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

function normText(s: unknown): string {
  return String(s == null ? '' : s)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .replace(/ {2,}/g, ' ')
    .trim()
    .toLowerCase();
}

function stripDataUri(obj: unknown): unknown {
  if (typeof obj === 'string') {
    return /data:image/i.test(obj) ? '[redacted]' : obj.slice(0, 600);
  }
  if (Array.isArray(obj)) {
    return obj.slice(0, 40).map(stripDataUri);
  }
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>).slice(0, 40)) {
      out[k] = stripDataUri(v);
    }
    return out;
  }
  return obj;
}

function clamp01(n: unknown): number {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, Math.round(x * 10000) / 10000));
}

function tokenize(s: unknown): string[] {
  return normText(s)
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function inferKindBucket(rawKind: unknown, rawType: unknown): 'set' | 'shirt' | 'pants' | 'other' | null {
  const k = normText(rawKind);
  const t = normText(rawType);
  if (k === 'set' || /ترنج|ترينج|طقم|بيجام|tracksuit|set/.test(t)) return 'set';
  if (k === 'pants' || /بنطلون|شورت|سروال|pants|trouser|jogger|shorts/.test(t)) return 'pants';
  if (k === 'shirt' || k === 'one' || /تيشرت|تيشيرت|قميص|سويت|هودي|جاكيت|بلوفر|توب|t-?shirt|shirt|hoodie|top/.test(t)) {
    return 'shirt';
  }
  if (k === 'other') return 'other';
  return null;
}

interface ExtractedErrInfo {
  status: number | null;
  code: string;
  name: string;
  msg: string;
  isStorage: boolean;
}

function toHttpStatus(v: unknown): number | null {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 100 && v <= 599) return v;
  if (typeof v === 'string' && /^\d{3}$/.test(v.trim())) {
    const n = Number(v.trim());
    if (n >= 100 && n <= 599) return n;
  }
  return null;
}

function extractErrInfo(
  err: unknown,
  extraJson?: Record<string, unknown> | null,
  extraText = '',
): ExtractedErrInfo {
  const raw = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const orig = raw?.originalError && typeof raw.originalError === 'object'
    ? (raw.originalError as Record<string, unknown>)
    : raw?.cause && typeof raw.cause === 'object'
      ? (raw.cause as Record<string, unknown>)
      : null;

  // نفضّل رمز الحالة الداخلي (مثل statusCode:"404" داخل استجابة HTTP 400 من Storage) عند توفره
  const innerStatus = toHttpStatus(extraJson?.statusCode ?? extraJson?.status ?? raw?.statusCode ?? orig?.statusCode);
  const outerStatus = toHttpStatus(raw?.status ?? orig?.status);
  const status = innerStatus ?? outerStatus;

  const code = String(extraJson?.code ?? extraJson?.error ?? raw?.code ?? (typeof raw?.error === 'string' ? raw.error : '') ?? orig?.code ?? '').trim();
  const name = String(raw?.name ?? orig?.name ?? '').trim();
  const isStorage = Boolean(raw?.__isStorageError || /^Storage(?:Api|Unknown)?Error$/i.test(name));

  const msg = [
    extraJson?.message,
    extraJson?.error_description,
    raw?.message,
    raw?.error_description,
    typeof raw?.error === 'string' ? raw.error : '',
    orig?.message,
    orig?.statusText,
    typeof err === 'string' ? err : '',
    extraText,
  ]
    .filter((x) => typeof x === 'string' && x.trim())
    .join(' ');

  return { status, code, name, msg, isStorage };
}

function isFatalNonStorageDbErr(err: unknown): boolean {
  const info = extractErrInfo(err);
  if (info.isStorage || info.status !== null) return false;
  return /\b(?:42501|42P01|22023|23505|23503|08001|08006|XX000|P0002)\b/i.test(`${info.code} ${info.msg}`)
    || /^PGRST/i.test(info.code)
    || /\bPGRST\d+\b/i.test(info.msg);
}

function classifyStorageErr(
  err: unknown,
  storageContext = true,
  extraJson?: Record<string, unknown> | null,
  extraText = '',
): { missing: boolean; httpErr: HttpErr } {
  if (err instanceof HttpErr) {
    return {
      missing: storageContext && err.status === 404 && err.code === 'not_found',
      httpErr: err,
    };
  }
  const info = extractErrInfo(err, extraJson, extraText);
  const combined = `${info.code} ${info.msg}`.trim();
  const isTimeoutMsg = /\btimeout\b|\btimed out\b|\baborted\b|\bETIMEDOUT\b/i.test(combined);
  const isNetworkMsg = /\b(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|EAI_AGAIN|ERR_NETWORK)\b|failed to fetch|network[\s_-]?error/i.test(combined);

  // 1) حالات المصادقة والصلاحيات الصريحة أولًا
  if (info.status === 403) {
    return { missing: false, httpErr: new HttpErr('forbidden', 'ليست لديك صلاحية لتنفيذ هذه العملية', 403) };
  }
  if (info.status === 401) {
    return { missing: false, httpErr: new HttpErr('unauthorized', 'غير مصرح بالوصول إلى ملف الصورة في التخزين', 401) };
  }
  if (
    /\b42501\b|\bforbidden\b|permission denied|access denied|insufficient_privilege|row-level security/i.test(combined)
    || (!info.isStorage && /permission/i.test(combined))
  ) {
    return { missing: false, httpErr: new HttpErr('forbidden', 'ليست لديك صلاحية لتنفيذ هذه العملية', 403) };
  }
  if (/\bunauthorized\b|invalid[\s_-]?jwt|jwt expired|invalid token/i.test(combined)) {
    return { missing: false, httpErr: new HttpErr('unauthorized', 'غير مصرح بالوصول إلى ملف الصورة في التخزين', 401) };
  }

  // 2) حالة HTTP 404 الصريحة (تشمل HTTP 400 عندما يحمل statusCode:"404")
  if (info.status === 404) {
    return {
      missing: true,
      httpErr: new HttpErr('not_found', 'السجل المطلوب غير موجود', 404),
    };
  }

  // 3) أخطاء الخادم والمهلة ومعدل الطلبات والشبكة قبل فحص نصوص not found لمنع إخفاء أعطال 5xx
  if (info.status === 408 || info.status === 504 || ((storageContext || info.isStorage) && isTimeoutMsg)) {
    return { missing: false, httpErr: new HttpErr('storage_timeout', 'انتهت مهلة تنزيل الصورة من التخزين', 504) };
  }
  if (info.status === 429) {
    return { missing: false, httpErr: new HttpErr('storage_rate_limited', 'خدمة التخزين مزدحمة مؤقتاً — أعد المحاولة لاحقاً', 503) };
  }
  if (info.status === 502 || info.status === 503) {
    return { missing: false, httpErr: new HttpErr('storage_unavailable', 'تعذّر الوصول إلى خدمة تخزين الصور مؤقتاً', info.status) };
  }
  if ((info.status !== null && info.status >= 500) || ((storageContext || info.isStorage) && isNetworkMsg)) {
    return { missing: false, httpErr: new HttpErr('storage_error', 'تعذّر تنزيل الصورة من التخزين السحابي', 502) };
  }

  // 4) المعاملات غير الصالحة الصريحة تسبق فحص النصوص العام
  if (/\binvalid_argument\b|\bstale_image_path\b|\b22023\b|\b22P02\b/i.test(combined)) {
    return { missing: false, httpErr: new HttpErr('invalid_argument', 'معاملات الطلب غير صالحة', 400) };
  }

  // 5) الملف غير موجود بناءً على النص فقط مع عدم وجود خطأ خادم (null أو 400)
  if (
    (info.status === null || info.status === 400)
    && (
      ((storageContext || info.isStorage) && /\bnot[\s_-]?found\b|\bobject not found\b|\bno[\s_-]?such[\s_-]?key\b|\bnosuchkey\b/i.test(combined))
      || /\bP0002\b|\bnot_found\b/i.test(combined)
    )
  ) {
    return {
      missing: storageContext || info.isStorage,
      httpErr: new HttpErr('not_found', 'السجل المطلوب غير موجود', 404),
    };
  }

  // 6) بقية أخطاء 400 غير الدالة على فقدان الملف
  if (info.status === 400) {
    return { missing: false, httpErr: new HttpErr('invalid_argument', 'معاملات الطلب غير صالحة', 400) };
  }

  if (storageContext || info.isStorage || info.status !== null) {
    return { missing: false, httpErr: new HttpErr('storage_error', 'تعذّر تنزيل الصورة من التخزين السحابي', 502) };
  }
  return { missing: false, httpErr: new HttpErr('internal', 'خطأ غير متوقع في الخادم', 500) };
}

async function resolveStorageDownloadError(err: unknown): Promise<{ missing: boolean; httpErr: HttpErr }> {
  let extraText = '';
  let extraJson: Record<string, unknown> | null = null;
  const orig = err && typeof err === 'object' ? (err as Record<string, any>).originalError : null;
  if (orig && typeof orig === 'object' && typeof orig.clone === 'function' && !orig.bodyUsed) {
    try {
      extraText = (await orig.clone().text()).slice(0, 2048);
      if (extraText.trim().startsWith('{')) {
        const parsed = JSON.parse(extraText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          extraJson = parsed as Record<string, unknown>;
        }
      }
    } catch {
      // تجاهل أي فشل عارض عند قراءة جسم استجابة الخطأ
    }
  }
  return classifyStorageErr(err, true, extraJson, extraText);
}

function mapDbErr(e: unknown): HttpErr {
  if (e instanceof HttpErr) return e;
  return classifyStorageErr(e, false).httpErr;
}

// ======================================================================
//  عميل Gemini الخادمي الآمن (مفتاح من البيئة فقط + مهلة + تسجيل أخطاء آمن)
// ======================================================================
export type GeminiErrorType =
  | 'request_rejected'
  | 'auth_error'
  | 'model_unavailable'
  | 'rate_limited'
  | 'server_error'
  | 'connection_error'
  | 'timeout'
  | 'bad_response';

export interface GeminiSafeErrorLog {
  event: 'gemini_api_error';
  provider: 'gemini';
  model: string;
  modelSource: 'default' | 'env' | 'env_invalid';
  defaultModel: string;
  httpStatus: number | null;
  errorType: GeminiErrorType;
  errorTypeLabelAr: string;
  googleCode: number | null;
  googleStatus: string | null;
  googleReason: string | null;
  fetchError: string | null;
  durationMs: number;
  externalErrorCode: string;
  attempt?: number;
  maxAttempts?: number;
  willRetry?: boolean;
  backoffMs?: number | null;
}

const MAX_GEMINI_ERR_LOG_BYTES = 8192;
const SAFE_SECRET_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{10,}/i,
  /sb_(?:secret|publishable)_[A-Za-z0-9_\-]+/i,
  /sk-ant-[A-Za-z0-9_\-]+/i,
  /eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/,
  /service_role/i,
  /(?:api[_-]?key|x-goog-api-key|authorization|password|token|secret)\s*[:=]/i,
  /\bBearer\s+[A-Za-z0-9._\-]+/i,
  /(?:^|[?&])key=[^&\s]+/i,
  /data:image\//i,
];

function geminiModel(): string {
  return env('GEMINI_MODEL').trim() || DEFAULT_GEMINI_MODEL;
}

function requireGeminiKey(): string {
  const key = env('GEMINI_API_KEY').trim();
  if (!key) {
    throw new HttpErr(
      'gemini_not_configured',
      'محرك الذكاء الاصطناعي (Gemini) غير مفعّل بعد على الخادم — يرجى ضبط المتغير السري GEMINI_API_KEY في Supabase Secrets.',
      503,
    );
  }
  return key;
}

function collectKnownSecrets(apiKey: string): string[] {
  return [
    apiKey,
    env('GEMINI_API_KEY'),
    env('SUPABASE_SERVICE_ROLE_KEY'),
    env('ANTHROPIC_API_KEY'),
  ]
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
}

function containsSensitiveData(raw: string, secrets: string[]): boolean {
  const lower = raw.toLowerCase();
  for (const s of secrets) {
    if (lower.includes(s.toLowerCase())) return true;
  }
  return SAFE_SECRET_PATTERNS.some((re) => re.test(raw));
}

function sanitizeLogToken(
  val: unknown,
  secrets: string[],
  pattern: RegExp,
  maxLen = 64,
): string | null {
  if (typeof val !== 'string') return null;
  const s = val.trim();
  if (!s || s.length > maxLen) return null;
  if (containsSensitiveData(s, secrets)) return null;
  return pattern.test(s) ? s : null;
}

async function readLimitedErrorText(res: Response, maxBytes = MAX_GEMINI_ERR_LOG_BYTES): Promise<string> {
  try {
    if (!res.body) {
      return typeof res.text === 'function' ? (await res.text()).slice(0, maxBytes) : '';
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      const take = Math.min(value.byteLength, maxBytes - total);
      chunks.push(take === value.byteLength ? value : value.subarray(0, take));
      total += take;
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    const merged = new Uint8Array(total);
    let off = 0;
    for (const chunk of chunks) {
      merged.set(chunk, off);
      off += chunk.byteLength;
    }
    return new TextDecoder().decode(merged);
  } catch {
    return '';
  }
}

async function extractSafeGoogleErrorMeta(
  res: Response,
  secrets: string[],
): Promise<{ googleCode: number | null; googleStatus: string | null; googleReason: string | null }> {
  const raw = (await readLimitedErrorText(res)).trim();
  if (!raw.startsWith('{')) {
    return { googleCode: null, googleStatus: null, googleReason: null };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { googleCode: null, googleStatus: null, googleReason: null };
  }
  const errObj = parsed && typeof parsed === 'object' ? parsed.error : null;
  if (!errObj || typeof errObj !== 'object' || Array.isArray(errObj)) {
    return { googleCode: null, googleStatus: null, googleReason: null };
  }

  const googleCode = typeof errObj.code === 'number' && Number.isInteger(errObj.code) && errObj.code >= 100 && errObj.code <= 9999
    ? errObj.code
    : null;
  const googleStatus = sanitizeLogToken(errObj.status, secrets, /^[A-Z][A-Z0-9_]{1,47}$/, 48);
  let googleReason: string | null = null;
  if (Array.isArray(errObj.details)) {
    for (const d of errObj.details) {
      const cand = sanitizeLogToken(d?.reason, secrets, /^[A-Za-z][A-Za-z0-9_.:-]{1,63}$/, 64);
      if (cand) {
        googleReason = cand;
        break;
      }
    }
  }
  if (!googleReason) {
    googleReason = sanitizeLogToken(errObj.reason, secrets, /^[A-Za-z][A-Za-z0-9_.:-]{1,63}$/, 64);
  }
  return { googleCode, googleStatus, googleReason };
}

function resolveModelLogMeta(rawEnvModel: string, secrets: string[]): {
  model: string;
  modelSource: 'default' | 'env' | 'env_invalid';
  defaultModel: string;
} {
  if (!rawEnvModel) {
    return {
      model: DEFAULT_GEMINI_MODEL,
      modelSource: 'default',
      defaultModel: DEFAULT_GEMINI_MODEL,
    };
  }
  const safeRequested = sanitizeLogToken(rawEnvModel, secrets, /^[A-Za-z0-9._:-]{1,64}$/, 64);
  if (safeRequested) {
    return {
      model: safeRequested,
      modelSource: 'env',
      defaultModel: DEFAULT_GEMINI_MODEL,
    };
  }
  return {
    model: '__invalid_gemini_model__',
    modelSource: 'env_invalid',
    defaultModel: DEFAULT_GEMINI_MODEL,
  };
}

function classifyGeminiHttpFailure(status: number, googleReason: string | null = null): {
  errorType: GeminiErrorType;
  errorTypeLabelAr: string;
  externalCode: string;
  externalMessage: string;
  externalStatus: number;
  retryable: boolean;
} {
  if (status === 429) {
    return {
      errorType: 'rate_limited',
      errorTypeLabelAr: 'حد استخدام',
      externalCode: 'gemini_rate_limited',
      externalMessage: 'تم تجاوز حد استخدام خدمة Gemini مؤقتاً — انتظر قليلاً ثم أعد المحاولة',
      externalStatus: 429,
      retryable: true,
    };
  }
  if (status === 401 || status === 403) {
    return {
      errorType: 'auth_error',
      errorTypeLabelAr: 'مصادقة',
      externalCode: 'gemini_auth_error',
      externalMessage: 'تعذّرت المصادقة مع خدمة Gemini — راجع إعداد المفتاح السري على الخادم',
      externalStatus: 502,
      retryable: false,
    };
  }
  if (status === 400 && googleReason === 'API_KEY_INVALID') {
    return {
      errorType: 'auth_error',
      errorTypeLabelAr: 'مصادقة',
      externalCode: 'gemini_auth_error',
      externalMessage: 'مفتاح Gemini السري غير صالح أو مرفوض — راجع إعداد GEMINI_API_KEY على الخادم',
      externalStatus: 502,
      retryable: false,
    };
  }
  if (status === 404) {
    return {
      errorType: 'model_unavailable',
      errorTypeLabelAr: 'موديل غير متاح',
      externalCode: 'model_unavailable',
      externalMessage: 'نموذج Gemini المحدّد غير متاح على الخادم لهذا المفتاح — راجع إعداد GEMINI_MODEL',
      externalStatus: 502,
      retryable: false,
    };
  }
  if (status >= 400 && status < 500) {
    return {
      errorType: 'request_rejected',
      errorTypeLabelAr: 'رفض طلب',
      externalCode: 'gemini_request_rejected',
      externalMessage: 'رفض محرك الفحص معالجة الطلب — تحقق من صيغة الصورة والمحاولة لاحقاً',
      externalStatus: 502,
      retryable: false,
    };
  }
  return {
    errorType: 'server_error',
    errorTypeLabelAr: 'خطأ خادم',
    externalCode: 'gemini_server_error',
    externalMessage: 'خدمة Gemini أعادت خطأً مؤقتاً — حاول مرة أخرى لاحقاً',
    externalStatus: 502,
    retryable: true,
  };
}

function extractSafeFetchErrorCode(err: unknown, secrets: string[]): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as Record<string, any>;
  return (
    sanitizeLogToken(e.code, secrets, /^[A-Za-z0-9_.-]{2,48}$/, 48) ??
    sanitizeLogToken(e.cause?.code, secrets, /^[A-Za-z0-9_.-]{2,48}$/, 48) ??
    sanitizeLogToken(e.name, secrets, /^[A-Za-z][A-Za-z0-9_.-]{1,47}$/, 48)
  );
}

function emitGeminiErrorLog(c: VisionCtx, entry: GeminiSafeErrorLog): void {
  const line = JSON.stringify(entry);
  if (c.logFn) c.logFn(line);
  else console.error(line);
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        const parsed = JSON.parse(m[0]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // fall through
      }
    }
  }
  throw new HttpErr('gemini_bad_response', 'تعذّر قراءة استجابة محرك الفحص بصيغة صالحة', 502, false);
}

function resolveStepBudgetMs(
  c: VisionCtx,
  startedMs: number,
  minNeededMs = 2000,
  clientBudgetMs: number | null = null,
  maxBudgetMs: number = DEFAULT_REQUEST_BUDGET_MS,
): number | null {
  const effectiveMaxBudgetMs = Math.max(DEFAULT_REQUEST_BUDGET_MS, Math.floor(maxBudgetMs || DEFAULT_REQUEST_BUDGET_MS));
  const requestBudgetMs =
    clientBudgetMs !== null && Number.isFinite(clientBudgetMs)
      ? Math.max(0, Math.min(effectiveMaxBudgetMs, Math.floor(clientBudgetMs)))
      : effectiveMaxBudgetMs;
  const elapsed = Math.max(0, c.now().getTime() - startedMs);
  const remaining = requestBudgetMs - elapsed;
  if (remaining < minNeededMs) return null;
  if (c.geminiTimeoutMs != null) {
    return Math.min(remaining, Math.max(50, c.geminiTimeoutMs));
  }
  return remaining;
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseSmallRetryAfterMs(res: Response, fallbackMs: number): number {
  const raw = res.headers.get('retry-after');
  if (!raw) return fallbackMs;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs > 0 && secs <= 4) {
    return Math.max(250, Math.round(secs * 1000));
  }
  return fallbackMs;
}

async function callGeminiJson(
  c: VisionCtx,
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  systemInstruction: string,
  overrideTimeoutMs?: number,
): Promise<{ data: Record<string, unknown>; model: string }> {
  const apiKey = requireGeminiKey();
  const secrets = collectKnownSecrets(apiKey);
  const rawEnvModel = env('GEMINI_MODEL').trim();
  const model = rawEnvModel || DEFAULT_GEMINI_MODEL;
  const modelMeta = resolveModelLogMeta(rawEnvModel, secrets);
  const totalBudgetMs = Math.max(50, overrideTimeoutMs ?? c.geminiTimeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS);
  const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;
  const payloadBody = JSON.stringify({
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  });

  const overallStartedPerf = performance.now();
  const maxAttempts = GEMINI_TRANSIENT_MAX_ATTEMPTS;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const attemptStartedPerf = performance.now();
    const elapsedTotal = Math.max(0, attemptStartedPerf - overallStartedPerf);
    const remainingBudgetMs = Math.max(50, Math.floor(totalBudgetMs - elapsedTotal));
    const attemptTimeoutMs = Math.min(remainingBudgetMs, Math.max(50, c.geminiTimeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS));

    const logFailure = (fields: Omit<GeminiSafeErrorLog, 'event' | 'provider' | 'model' | 'modelSource' | 'defaultModel' | 'durationMs'>) => {
      emitGeminiErrorLog(c, {
        event: 'gemini_api_error',
        provider: 'gemini',
        model: modelMeta.model,
        modelSource: modelMeta.modelSource,
        defaultModel: modelMeta.defaultModel,
        durationMs: Math.max(0, Math.round(performance.now() - attemptStartedPerf)),
        attempt,
        maxAttempts,
        ...fields,
      });
    };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), attemptTimeoutMs);
    let res: Response;
    try {
      res = await c.fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: payloadBody,
        signal: ctrl.signal,
      });
    } catch (e: unknown) {
      clearTimeout(timer);
      const isTimeout = (e as Error)?.name === 'AbortError' || ctrl.signal.aborted;
      const externalCode = isTimeout ? 'gemini_timeout' : 'gemini_unavailable';
      const baseBackoff = GEMINI_TRANSIENT_BACKOFF_MS[Math.min(attempt - 1, GEMINI_TRANSIENT_BACKOFF_MS.length - 1)] ?? 1000;
      const elapsedNow = Math.max(0, performance.now() - overallStartedPerf);
      const remAfterBackoff = totalBudgetMs - elapsedNow - baseBackoff;
      const minNeededForRetry = isTimeout ? 8_000 : GEMINI_RETRY_MIN_REMAINING_MS;
      const willRetry = attempt < maxAttempts && remAfterBackoff >= minNeededForRetry;

      logFailure({
        httpStatus: null,
        errorType: isTimeout ? 'timeout' : 'connection_error',
        errorTypeLabelAr: isTimeout ? 'انتهاء مهلة' : 'فشل اتصال',
        googleCode: null,
        googleStatus: null,
        googleReason: null,
        fetchError: extractSafeFetchErrorCode(e, secrets),
        externalErrorCode: externalCode,
        willRetry,
        backoffMs: willRetry ? baseBackoff : null,
      });
      if (willRetry) {
        await sleepMs(baseBackoff);
        continue;
      }
      if (isTimeout) {
        throw new HttpErr('gemini_timeout', 'انتهت مهلة الاتصال بمحرك الفحص (Gemini) — حاول مرة أخرى بعد لحظات', 504, true);
      }
      throw new HttpErr('gemini_unavailable', 'تعذّر الاتصال بخدمة Gemini مؤقتاً — حاول لاحقاً', 502, true);
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const gMeta = await extractSafeGoogleErrorMeta(res, secrets);
      const cls = classifyGeminiHttpFailure(res.status, gMeta.googleReason);
      const baseBackoff = GEMINI_TRANSIENT_BACKOFF_MS[Math.min(attempt - 1, GEMINI_TRANSIENT_BACKOFF_MS.length - 1)] ?? 1000;
      const backoffMs = res.status === 429 ? parseSmallRetryAfterMs(res, baseBackoff) : baseBackoff;
      const elapsedNow = Math.max(0, performance.now() - overallStartedPerf);
      const remAfterBackoff = totalBudgetMs - elapsedNow - backoffMs;
      // إعادة المحاولة حصريًا للأخطاء المؤقتة القابلة للإعادة (500/502/503/504/429) وليس للأخطاء الدائمة
      const willRetry = cls.retryable && attempt < maxAttempts && remAfterBackoff >= GEMINI_RETRY_MIN_REMAINING_MS;

      logFailure({
        httpStatus: res.status,
        errorType: cls.errorType,
        errorTypeLabelAr: cls.errorTypeLabelAr,
        googleCode: gMeta.googleCode,
        googleStatus: gMeta.googleStatus,
        googleReason: gMeta.googleReason,
        fetchError: null,
        externalErrorCode: cls.externalCode,
        willRetry,
        backoffMs: willRetry ? backoffMs : null,
      });
      if (willRetry) {
        await sleepMs(backoffMs);
        continue;
      }
      throw new HttpErr(cls.externalCode, cls.externalMessage, cls.externalStatus, cls.retryable);
    }

    const logBadResponse = () =>
      logFailure({
        httpStatus: res.status,
        errorType: 'bad_response',
        errorTypeLabelAr: 'استجابة غير صالحة',
        googleCode: null,
        googleStatus: null,
        googleReason: null,
        fetchError: null,
        externalErrorCode: 'gemini_bad_response',
        willRetry: false,
        backoffMs: null,
      });

    let body: any;
    try {
      body = await res.json();
    } catch {
      logBadResponse();
      throw new HttpErr('gemini_bad_response', 'استجابة غير صالحة من محرك الفحص', 502, false);
    }

    const textPart = body?.candidates?.[0]?.content?.parts?.find((p: any) => typeof p?.text === 'string')?.text;
    if (!textPart) {
      logBadResponse();
      throw new HttpErr('gemini_bad_response', 'لم يُرجع محرك الفحص نتيجة قابلة للقراءة', 502, false);
    }
    try {
      return { data: extractJsonObject(textPart), model };
    } catch (e) {
      logBadResponse();
      throw e;
    }
  }

  throw new HttpErr('gemini_unavailable', 'تعذّر إتمام الاتصال بمحرك الفحص (Gemini) بعد عدة محاولات — حاول مرة أخرى', 502, true);
}

// ======================================================================
//  مخزن Supabase الحقيقي (service_role + دوال 11-vision-scan.sql)
// ======================================================================
export interface SupabaseStoreOverrides {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  fetchFn?: typeof fetch;
  storageDownloadFn?: (physicalPath: string) => Promise<{ data: { arrayBuffer(): Promise<ArrayBuffer> } | null; error: unknown }>;
}

export function supabaseStore(overrides: SupabaseStoreOverrides = {}): VisionStore {
  const url = overrides.supabaseUrl ?? env('SUPABASE_URL');
  const key = overrides.serviceRoleKey ?? env('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
  const sb = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    ...(overrides.fetchFn ? { global: { fetch: overrides.fetchFn } } : {}),
  });
  const ck = <T>(r: { data: T; error: any }): T => {
    if (r.error) throw new Error(r.error.message || r.error.code || 'db error');
    return r.data;
  };

  return {
    async getUser(jwt) {
      const { data, error } = await sb.auth.getUser(jwt);
      return error || !data?.user ? null : { id: data.user.id };
    },
    async getUserInfo(userId) {
      const r = await sb.from('users').select('id,role,off,data').eq('id', userId).maybeSingle();
      if (r.error || !r.data) return null;
      const d = (r.data.data && typeof r.data.data === 'object' ? r.data.data : {}) as Record<string, unknown>;
      return {
        id: r.data.id,
        role: r.data.role,
        off: Boolean(r.data.off),
        name: String(d.u || d.email || ''),
      };
    },
    async canVisionUser(userId) {
      return Boolean(ck(await sb.rpc('silio_can_vision_user', { p_user_id: userId })));
    },
    async resolveVisionImagePaths(userId, paths, season) {
      return (ck(
        await sb.rpc('silio_vision_resolve_image_paths', {
          p_user_id: userId,
          p_paths: paths,
          p_season: season,
        }),
      ) || []) as ResolvedVisionPath[];
    },
    async imageLinks(seasons) {
      // صور الموديلات كما هي مسجلة في جدول الروابط (يشمل صور الإذن وصورة الموديل الكاملة)
      const out: Array<{ season: 'summer' | 'winter'; model_id: string; slot: string; logical_path: string }> = [];
      for (const sn of seasons) {
        const r = await sb
          .from('model_image_links')
          .select('season,model_id,slot,logical_path,physical_path')
          .eq('season', sn)
          .limit(2000);
        if (r.error) continue;
        for (const row of (r.data || []) as Array<Record<string, unknown>>) {
          const path = String(row.logical_path || row.physical_path || '').trim();
          if (!path) continue;
          out.push({
            season: row.season as 'summer' | 'winter',
            model_id: String(row.model_id || ''),
            slot: String(row.slot || ''),
            logical_path: path,
          });
        }
      }
      return out;
    },
    async catalogCandidates(userId, season, modelVersion, schemaVersion, limit = null, afterSeason = null, afterModelId = null, afterSlot = null) {
      return (ck(
        await sb.rpc('silio_vision_catalog_candidates', {
          p_user_id: userId,
          p_season: season,
          p_model_version: modelVersion,
          p_schema_version: schemaVersion,
          p_limit: limit,
          p_after_season: afterSeason,
          p_after_model_id: afterModelId,
          p_after_slot: afterSlot,
        }),
      ) || []) as CatalogCandidateRow[];
    },
    async modelsSearch(userId, query, season, limit, afterSeason = null, afterId = null) {
      return (ck(
        await sb.rpc('silio_vision_models_search', {
          p_user_id: userId,
          p_query: query,
          p_season: season,
          p_limit: limit,
          p_after_season: afterSeason,
          p_after_id: afterId,
        }),
      ) || []) as VisionModelRow[];
    },
    async signatureUpsert(a) {
      return ck(
        await sb.rpc('silio_vision_signature_upsert', {
          p_season: a.season,
          p_model_id: a.modelId,
          p_image_slot: a.imageSlot,
          p_logical_path: a.logicalPath,
          p_physical_path: a.physicalPath,
          p_image_sha256: a.imageSha256,
          p_provider: a.provider,
          p_model_version: a.modelVersion,
          p_schema_version: a.schemaVersion,
          p_visual_profile: a.visualProfile,
          p_search_text: a.searchText,
          p_force: a.force,
          p_now: a.nowIso,
        }),
      ) as { ok: boolean; status: 'inserted' | 'updated' | 'unchanged'; skipped: boolean };
    },
    async pruneStaleSignatures() {
      return Number(ck(await sb.rpc('silio_vision_prune_stale_signatures')) || 0);
    },
    async scanLogInsert(a) {
      return String(
        ck(
          await sb.rpc('silio_vision_scan_log_insert', {
            p_user_id: a.userId,
            p_user_name: a.userName,
            p_scan_mode: a.scanMode,
            p_season_scope: a.seasonScope,
            p_query_sha256: a.querySha256,
            p_status: a.status,
            p_top_season: a.topSeason,
            p_top_model_id: a.topModelId,
            p_top_model_code: a.topModelCode,
            p_top_confidence: a.topConfidence,
            p_candidates: a.candidates,
            p_extracted: a.extracted,
            p_provider: a.provider,
            p_model_version: a.modelVersion,
            p_latency_ms: a.latencyMs,
            p_error_code: a.errorCode,
            p_now: a.nowIso,
          }),
        ),
      );
    },
    async scanLogsList(userId, isAdmin, limit, mineOnly = false) {
      let q = sb
        .from('vision_scan_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (!isAdmin || mineOnly) q = q.eq('user_id', userId);
      return (ck(await q) || []) as VisionScanLogRow[];
    },
    async scanLogDelete(userId, isAdmin, logId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(logId || '').trim())) {
        throw new HttpErr('invalid_argument', 'معرّف سجل الفحص غير صالح (يجب أن يكون UUID صحيحاً)', 400);
      }
      const existing = ck(
        await sb.from('vision_scan_logs').select('id,user_id').eq('id', logId).maybeSingle(),
      ) as { id: string; user_id: string } | null;
      if (!existing) {
        return { deleted: false, forbidden: false };
      }
      if (!isAdmin && existing.user_id !== userId) {
        return { deleted: false, forbidden: true };
      }
      let delQ = sb.from('vision_scan_logs').delete().eq('id', logId);
      if (!isAdmin) delQ = delQ.eq('user_id', userId);
      const deletedRows = (ck(await delQ.select('id')) || []) as Array<{ id: string }>;
      return { deleted: deletedRows.length > 0, forbidden: false };
    },
    async scanLogsClear(userId, isAdmin, scope, targetUserId = null) {
      if ((scope === 'all' || (targetUserId && targetUserId !== userId)) && !isAdmin) {
        throw new HttpErr('forbidden', 'مسح سجلات المستخدمين الآخرين متاح لمدير النظام فقط', 403);
      }
      let delQ = sb.from('vision_scan_logs').delete();
      if (scope === 'all' && isAdmin) {
        if (targetUserId) {
          delQ = delQ.eq('user_id', targetUserId);
        } else {
          delQ = delQ.neq('id', '00000000-0000-0000-0000-000000000000');
        }
      } else {
        delQ = delQ.eq('user_id', userId);
      }
      const deletedRows = (ck(await delQ.select('id')) || []) as Array<{ id: string }>;
      return { deletedCount: deletedRows.length };
    },
    async storageDownload(physicalPath) {
      let res: { data: { arrayBuffer(): Promise<ArrayBuffer> } | null; error: unknown };
      try {
        res = overrides.storageDownloadFn
          ? await overrides.storageDownloadFn(physicalPath)
          : await sb.storage.from(BUCKET).download(physicalPath);
      } catch (err) {
        if (isFatalNonStorageDbErr(err)) throw err;
        const parsed = await resolveStorageDownloadError(err);
        if (parsed.missing) return null;
        throw parsed.httpErr;
      }
      if (res.error) {
        const parsed = await resolveStorageDownloadError(res.error);
        if (parsed.missing) return null;
        throw parsed.httpErr;
      }
      if (!res.data) return null;
      try {
        return new Uint8Array(await res.data.arrayBuffer());
      } catch (err) {
        throw classifyStorageErr(err, true).httpErr;
      }
    },
    async storageSignRead(physicalPath, expiresIn) {
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(physicalPath, expiresIn);
      if (error || !data?.signedUrl) return null;
      return data.signedUrl;
    },
  };
}

// ======================================================================
//  المصادقة والتفويض الصارم لنظام VISION SCAN
// ======================================================================
async function requireVisionAuth(req: Request, c: VisionCtx): Promise<{ user: VisionUserInfo }> {
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const u = jwt ? await c.store.getUser(jwt) : null;
  if (!u) throw new HttpErr('unauthorized', 'سجّل الدخول أولاً', 401);

  const allowed = await c.store.canVisionUser(u.id).catch((e) => {
    throw mapDbErr(e);
  });
  if (!allowed) {
    throw new HttpErr('forbidden', 'ليست لديك صلاحية الدخول إلى نظام VISION SCAN', 403);
  }

  const info = await c.store.getUserInfo(u.id);
  if (!info || info.off) {
    throw new HttpErr('forbidden', 'الحساب غير مفعّل', 403);
  }
  return { user: info };
}

async function signModelDisplayImages(
  c: VisionCtx,
  userId: string,
  models: VisionModelRow[],
): Promise<Record<string, { signedUrl: string; expiresIn: number }>> {
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const m of models) {
    for (const p of [m.img_main, m.img_top, m.img_bottom, m.permit_main]) {
      if (p && !seen.has(p)) {
        seen.add(p);
        paths.push(p);
      }
    }
  }
  if (!paths.length) return {};
  const resolved = await c.store.resolveVisionImagePaths(userId, paths, null);
  const urls: Record<string, { signedUrl: string; expiresIn: number }> = {};
  for (const row of resolved) {
    if (!row.authorized || !row.physical_path) continue;
    const signed = await c.store.storageSignRead(row.physical_path, SIGNED_READ_TTL_SECONDS);
    if (signed) urls[row.logical_path] = { signedUrl: signed, expiresIn: SIGNED_READ_TTL_SECONDS };
  }
  return urls;
}

async function paginateKeyset<Row, Cursor>(opts: {
  pageSize: number;
  maxPages?: number;
  keyOf: (r: Row) => string;
  cursorOf: (r: Row) => Cursor;
  sameCursor: (a: Cursor | null, b: Cursor) => boolean;
  fetchPage: (limit: number, cursor: Cursor | null) => Promise<Row[]>;
  stalledMessage: string;
  overflowMessage: string;
}): Promise<Row[]> {
  const maxPages = Math.max(1, opts.maxPages ?? MAX_PAGINATION_PAGES);
  const out: Row[] = [];
  const seen = new Set<string>();
  let cursor: Cursor | null = null;
  let completed = false;

  for (let pageNo = 0; pageNo < maxPages; pageNo++) {
    const page = await opts.fetchPage(opts.pageSize, cursor);
    if (!page.length) {
      completed = true;
      break;
    }
    for (const row of page) {
      const k = opts.keyOf(row);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(row);
      }
    }
    if (page.length < opts.pageSize) {
      completed = true;
      break;
    }
    const nextCursor = opts.cursorOf(page[page.length - 1]);
    if (opts.sameCursor(cursor, nextCursor)) {
      throw new HttpErr('internal', opts.stalledMessage, 500);
    }
    cursor = nextCursor;
  }

  // التحقق عند بلوغ سقف الصفحات من عدم بقاء أي سجلات لم تُجلب حتى لا يكتمل الكتالوج بصمت
  if (!completed && cursor !== null) {
    const extra = await opts.fetchPage(1, cursor);
    if (extra.length > 0) {
      throw new HttpErr('internal', opts.overflowMessage, 500);
    }
  }
  return out;
}

// ترقيم صفحات بالمفتاح المركّب (Keyset Pagination) لجمع جميع الموديلات عبر الموسمين دون حد 200 ودون تكرار أو فقدان
export async function loadAllModels(
  c: VisionCtx,
  userId: string,
  query = '',
  season: 'summer' | 'winter' | null = null,
): Promise<VisionModelRow[]> {
  const pageSize = Math.max(1, Math.min(1000, Math.floor(c.pageSize ?? DEFAULT_PAGE_SIZE)));
  return await paginateKeyset<VisionModelRow, { season: 'summer' | 'winter'; id: string }>({
    pageSize,
    keyOf: (r) => `${r.season}:${r.model_id}`,
    cursorOf: (r) => ({ season: r.season, id: r.model_id }),
    sameCursor: (a, b) => Boolean(a && a.season === b.season && a.id === b.id),
    fetchPage: (lim, cur) => c.store.modelsSearch(userId, query, season, lim, cur?.season ?? null, cur?.id ?? null),
    stalledMessage: 'تعذّر إكمال ترقيم صفحات الموديلات',
    overflowMessage: 'تجاوز عدد الموديلات الحد الأقصى لصفحات القراءة — لم يكتمل الجلب',
  });
}

export async function loadAllCatalogCandidates(
  c: VisionCtx,
  userId: string,
  modelVersion: string | null,
  season: 'summer' | 'winter' | null = null,
): Promise<CatalogCandidateRow[]> {
  const pageSize = Math.max(1, Math.min(1000, Math.floor(c.pageSize ?? DEFAULT_PAGE_SIZE)));
  const rows = await paginateKeyset<CatalogCandidateRow, { season: 'summer' | 'winter'; modelId: string; slot: VisionSlot }>({
    pageSize,
    keyOf: (r) => `${r.season}:${r.model_id}:${r.image_slot}`,
    cursorOf: (r) => ({ season: r.season, modelId: r.model_id, slot: r.image_slot }),
    sameCursor: (a, b) => Boolean(a && a.season === b.season && a.modelId === b.modelId && a.slot === b.slot),
    fetchPage: (lim, cur) =>
      c.store.catalogCandidates(
        userId,
        season,
        modelVersion,
        SCHEMA_VERSION,
        lim,
        cur?.season ?? null,
        cur?.modelId ?? null,
        cur?.slot ?? null,
      ),
    stalledMessage: 'تعذّر إكمال ترقيم صفحات الكتالوج البصري',
    overflowMessage: 'تجاوز الكتالوج البصري الحد الأقصى لصفحات الفهرسة — الفهرسة غير مكتملة',
  });

  // إضافة صور جدول الروابط (model_image_links) إلى الكتالوج: تشمل صورة الموديل وصورة الإذن
  // لكل موديل، مع استخدام صورة "full" كصورة موديل رئيسية عند عدم وجود "main".
  // لا تغيير على قاعدة البيانات: قراءة فقط، وأي فشل هنا لا يمنع الكتالوج الأصلي.
  try {
    const seasons: Array<'summer' | 'winter'> = season ? [season] : ['summer', 'winter'];
    const links = await c.store.imageLinks(seasons);
    if (links.length > 0) {
      const have = new Set(rows.map((r) => `${r.season}:${r.model_id}:${r.image_slot}`));
      const metaByKey = new Map<string, CatalogCandidateRow>();
      for (const r of rows) metaByKey.set(`${r.season}:${r.model_id}`, r);

      const byModel = new Map<string, { season: 'summer' | 'winter'; model_id: string; slots: Partial<Record<VisionSlot, string>> }>();
      for (const l of links) {
        // صورة "full" غير مصرّح بفهرستها من دالة التحقق (تُقبل فقط المسارات المرجعية داخل الموديل)
        if (l.slot !== 'main' && l.slot !== 'top' && l.slot !== 'bottom' && l.slot !== 'permit') continue;
        const key = `${l.season}:${l.model_id}`;
        const entry = byModel.get(key) || { season: l.season, model_id: l.model_id, slots: {} };
        const slot: VisionSlot = l.slot as VisionSlot;
        if (!entry.slots[slot]) entry.slots[slot] = l.logical_path;
        byModel.set(key, entry);
      }

      const missingMeta = Array.from(byModel.keys()).filter((k) => !metaByKey.has(k));
      if (missingMeta.length > 0) {
        const wanted = new Set(missingMeta);
        const models = await c.store.modelsSearch(userId, null, null, 1000);
        for (const m of models) {
          const key = `${m.season}:${m.model_id}`;
          if (!wanted.has(key) || metaByKey.has(key)) continue;
          metaByKey.set(key, {
            season: m.season,
            model_id: m.model_id,
            model_code: m.model_code,
            model_type: m.model_type,
            model_kind: m.model_kind,
            fabric: m.fabric,
            done: m.done,
            image_slot: 'main',
            logical_path: '',
            physical_path: '',
            link_sha256: null,
            sig_sha256: null,
            sig_provider: null,
            sig_model_version: null,
            sig_schema_version: null,
            visual_profile: null,
            search_text: null,
            indexed_at: null,
            needs_index: true,
          });
        }
      }

      const slotOrder: VisionSlot[] = ['main', 'top', 'bottom', 'permit'];
      for (const [key, entry] of byModel.entries()) {
        const meta = metaByKey.get(key);
        if (!meta) continue;
        for (const slot of slotOrder) {
          const path = entry.slots[slot];
          if (!path) continue;
          const slotKey = `${entry.season}:${entry.model_id}:${slot}`;
          if (have.has(slotKey)) continue;
          rows.push({
            ...meta,
            image_slot: slot,
            logical_path: path,
            physical_path: path,
            link_sha256: null,
            sig_sha256: null,
            sig_provider: null,
            sig_model_version: null,
            sig_schema_version: null,
            visual_profile: null,
            search_text: null,
            indexed_at: null,
            needs_index: true,
          });
          have.add(slotKey);
        }
      }
    }
  } catch (_) {
    // الكتالوج الأساسي يبقى صالحًا حتى لو تعذّر جلب جدول الروابط
  }
  return rows;
}

// ======================================================================
//  فهرسة صور الموديلات عبر جميع المواسم (vision_model_signatures)
// ======================================================================
const INDEX_SYSTEM_PROMPT =
  'أنت محلل بصري لملابس وأذون قص مصنع ملابس (سيليو). أعد كائن JSON فقط بدون أي نص خارجي. ' +
  'صف السمات البصرية بدقة في العناصر السبعة (النوع، التصميم، الياقة والأكمام، النقوش واتجاه الخطوط، الألوان وتوزيعها، الجيوب والطباعة، القصّة) دون تخمين. ' +
  'المطابقة عندنا على التصميم لا على اللون: صف القصّة والشكل، وتقسيم البانلات والحواف، وشكل الياقة والأكمام، وموضع الشعار والطبعات ونصّها، وتفاصيل القماش ونقشته بدقة. ' +
  'نفس التصميم بلون مختلف يجب أن يأخذ نفس أوصاف التصميم تمامًا؛ لا تجعل اللون يؤثر على وصف القصّة أو الشعار أو القماش: ' +
  '{ "garment_type": string, "kind": "set"|"shirt"|"pants"|"other", "colors": string[], "color_distribution": string, ' +
  '"pattern": string, "stripe_direction": string, "collar_type": string, "sleeve_type": string, ' +
  '"pockets_and_prints": string[], "cut_style": string, "distinctive_features": string[], ' +
  '"fabric_look": string, "details": string[], "visible_code": string|null, "search_keywords": string[] }';

function slotKey(r: { season: string; model_id: string; image_slot: string }): string {
  return `${r.season}:${r.model_id}:${r.image_slot}`;
}

function parseRetryItems(raw: unknown): SyncRetryItemInput[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new HttpErr('invalid_argument', 'قائمة إعادة المحاولة غير صالحة', 400);
  }
  if (raw.length > MAX_INDEX_RETRY_ITEMS) {
    throw new HttpErr('invalid_argument', `عدد عناصر إعادة المحاولة يتجاوز الحد (${MAX_INDEX_RETRY_ITEMS})`, 400);
  }
  const byKey = new Map<string, SyncRetryItemInput>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new HttpErr('invalid_argument', 'عنصر إعادة المحاولة غير صالح', 400);
    }
    const o = entry as Record<string, unknown>;
    const season = String(o.season || '').trim();
    const modelId = String(o.model_id || '').trim();
    const imageSlot = String(o.image_slot || '').trim();
    const attemptsNum = o.attempts == null ? 1 : Number(o.attempts);
    if (
      (season !== 'summer' && season !== 'winter') ||
      !modelId || modelId.length > 160 ||
      (imageSlot !== 'main' && imageSlot !== 'top' && imageSlot !== 'bottom' && imageSlot !== 'permit') ||
      !Number.isInteger(attemptsNum) || attemptsNum < 0 || attemptsNum > 100
    ) {
      throw new HttpErr('invalid_argument', 'بيانات عنصر إعادة المحاولة غير صالحة', 400);
    }
    const item: SyncRetryItemInput = {
      season,
      model_id: modelId,
      image_slot: imageSlot as VisionSlot,
      attempts: attemptsNum,
    };
    const k = slotKey(item);
    const prev = byKey.get(k);
    if (!prev || item.attempts > prev.attempts) {
      byKey.set(k, item);
    }
  }
  return [...byKey.values()];
}

async function handleSyncIndex(
  c: VisionCtx,
  user: VisionUserInfo,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (user.role !== 'a') {
    throw new HttpErr('forbidden', 'الفهرسة متاحة لمدير النظام فقط', 403);
  }
  const force = Boolean(body.force);
  const catalogDoneIn = Boolean(body.catalogDone);
  const maxAttemptsRaw = body.maxAttempts != null ? Number(body.maxAttempts) : MAX_INDEX_RETRY_ATTEMPTS;
  if (!Number.isInteger(maxAttemptsRaw) || maxAttemptsRaw < 1 || maxAttemptsRaw > 10) {
    throw new HttpErr('invalid_argument', 'حد محاولات إعادة الفهرسة غير صالح', 400);
  }
  const maxAttempts = maxAttemptsRaw;

  const afterSeasonRaw = body.afterSeason != null && String(body.afterSeason).trim() !== '' ? String(body.afterSeason).trim() : null;
  const afterModelIdRaw = body.afterModelId != null && String(body.afterModelId).trim() !== '' ? String(body.afterModelId).trim() : null;
  const afterSlotRaw = body.afterSlot != null && String(body.afterSlot).trim() !== '' ? String(body.afterSlot).trim() : null;
  const hasAnyCursor = afterSeasonRaw !== null || afterModelIdRaw !== null || afterSlotRaw !== null;
  if (hasAnyCursor) {
    if (
      (afterSeasonRaw !== 'summer' && afterSeasonRaw !== 'winter') ||
      !afterModelIdRaw ||
      (afterSlotRaw !== 'main' && afterSlotRaw !== 'top' && afterSlotRaw !== 'bottom' && afterSlotRaw !== 'permit')
    ) {
      throw new HttpErr('invalid_argument', 'مؤشر ترقيم الفهرسة غير صالح', 400);
    }
  }
  if (catalogDoneIn && hasAnyCursor) {
    throw new HttpErr('invalid_argument', 'لا يمكن الجمع بين انتهاء الكتالوج ومؤشر الترقيم', 400);
  }
  const parsedRetry = parseRetryItems(body.retryItems);

  requireGeminiKey();
  const modelVersion = geminiModel();
  const limit = Math.max(1, Math.min(MAX_INDEX_BATCH, Math.floor(Number(body.limit) || 8)));

  const pruned = await c.store.pruneStaleSignatures().catch(() => 0);

  // البحث والفهرسة عبر جميع المواسم دائماً (p_season = null -> summer + winter) مع جمع كل الصفحات
  const catalog = await loadAllCatalogCandidates(c, user.id, modelVersion, null);
  const catalogByKey = new Map<string, CatalogCandidateRow>();
  for (const row of catalog) {
    catalogByKey.set(slotKey(row), row);
  }

  const allTargets = catalog.filter((r) => force || r.needs_index);
  const alreadyIndexed = catalog.length - allTargets.length;

  // فرز قائمة إعادة المحاولة بين عناصر مؤهلة وعناصر بلغت الحد الأقصى مسبقاً (لمنع أي حلقة لا نهائية)
  const retryEligible: Array<{ item: CatalogCandidateRow; prevAttempts: number }> = [];
  const preExhaustedFailed: Array<{ season: string; model_id: string; image_slot: string; attempts: number; maxAttempts: number; error: string }> = [];
  const retryKeySet = new Set<string>();

  for (const r of parsedRetry) {
    const k = slotKey(r);
    const live = catalogByKey.get(k);
    if (!live) continue; // أُزيل الموديل أو الصورة من الكتالوج
    retryKeySet.add(k);
    if (r.attempts >= maxAttempts) {
      preExhaustedFailed.push({
        season: live.season,
        model_id: live.model_id,
        image_slot: live.image_slot,
        attempts: r.attempts,
        maxAttempts,
        error: 'retry_limit_exceeded',
      });
    } else {
      retryEligible.push({ item: live, prevAttempts: r.attempts });
    }
  }

  let remainingTargets = allTargets;
  if (catalogDoneIn) {
    remainingTargets = [];
  } else if (force && hasAnyCursor) {
    const exactIdx = allTargets.findIndex(
      (r) => r.season === afterSeasonRaw && r.model_id === afterModelIdRaw && r.image_slot === afterSlotRaw,
    );
    if (exactIdx >= 0) {
      remainingTargets = allTargets.slice(exactIdx + 1);
    } else {
      remainingTargets = allTargets.filter((r) => {
        if (r.season !== afterSeasonRaw) return r.season > afterSeasonRaw!;
        if (r.model_id !== afterModelIdRaw) return r.model_id > afterModelIdRaw!;
        return r.image_slot > afterSlotRaw!;
      });
    }
  }

  // استقطاع الدفعة: الأولوية لعناصر إعادة المحاولة (ضمن limit) ثم إكمال السعة من مسار الكتالوج دون تكرار أو تخطي
  const retryBatchTasks = retryEligible.slice(0, limit).map((r) => ({ ...r, isRetry: true }));
  const retryLeftAfterBatch = retryEligible.slice(retryBatchTasks.length).map((r) => ({
    season: r.item.season,
    model_id: r.item.model_id,
    image_slot: r.item.image_slot,
    attempts: r.prevAttempts,
    error: 'pending_retry',
  }));

  const freshQuota = Math.max(0, limit - retryBatchTasks.length);
  const freshCandidates = remainingTargets.filter((r) => !retryKeySet.has(slotKey(r)));
  const freshBatchRows = freshCandidates.slice(0, freshQuota);
  const batchTasks = [
    ...retryBatchTasks,
    ...freshBatchRows.map((item) => ({ item, prevAttempts: 0, isRetry: false })),
  ];

  // حساب المؤشر القادم وما لم يُعالج بعد من مسار الكتالوج
  let unprocessedRemaining = freshCandidates.length;
  let nextCursor: { afterSeason: 'summer' | 'winter'; afterModelId: string; afterSlot: VisionSlot } | null = null;

  if (freshBatchRows.length > 0) {
    const lastFresh = freshBatchRows[freshBatchRows.length - 1];
    const lastFreshIdx = remainingTargets.indexOf(lastFresh);
    const tailAfterFresh = remainingTargets.slice(lastFreshIdx + 1).filter((r) => !retryKeySet.has(slotKey(r)));
    unprocessedRemaining = tailAfterFresh.length;
    if (force && unprocessedRemaining > 0) {
      nextCursor = { afterSeason: lastFresh.season, afterModelId: lastFresh.model_id, afterSlot: lastFresh.image_slot };
    }
  } else if (force && unprocessedRemaining > 0 && hasAnyCursor) {
    // اكتملت سعة الدفعة بعناصر إعادة المحاولة فقط: نُبقي المؤشر السابق دون تخطي العناصر الجديدة
    nextCursor = {
      afterSeason: afterSeasonRaw as 'summer' | 'winter',
      afterModelId: afterModelIdRaw!,
      afterSlot: afterSlotRaw as VisionSlot,
    };
  }
  const catalogDoneOut = unprocessedRemaining === 0;

  let indexed = 0;
  let skipped = 0;
  const failed: Array<{
    season: string;
    model_id: string;
    image_slot: string;
    error: string;
    attempts: number;
    maxAttempts: number;
    retryable: boolean;
    exhausted: boolean;
  }> = [];
  const succeededItems: Array<{ season: string; model_id: string; image_slot: string; retried: boolean }> = [];
  const newRetryFailures: Array<{ season: string; model_id: string; image_slot: string; attempts: number; error: string }> = [];
  const newPermanentFailures: Array<{ season: string; model_id: string; image_slot: string; attempts: number; maxAttempts: number; error: string }> = [];

  for (const task of batchTasks) {
    const { item, prevAttempts, isRetry } = task;
    const recordFailure = (errorCode: string) => {
      const nextAttempts = prevAttempts + 1;
      const exhausted = nextAttempts >= maxAttempts;
      failed.push({
        season: item.season,
        model_id: item.model_id,
        image_slot: item.image_slot,
        error: errorCode,
        attempts: nextAttempts,
        maxAttempts,
        retryable: !exhausted,
        exhausted,
      });
      if (exhausted) {
        newPermanentFailures.push({
          season: item.season,
          model_id: item.model_id,
          image_slot: item.image_slot,
          attempts: nextAttempts,
          maxAttempts,
          error: errorCode,
        });
      } else {
        newRetryFailures.push({
          season: item.season,
          model_id: item.model_id,
          image_slot: item.image_slot,
          attempts: nextAttempts,
          error: errorCode,
        });
      }
    };

    try {
      // التحقق المزدوج من أن المسار مسموح به عبر silio_vision_resolve_image_paths
      const resolved = await c.store.resolveVisionImagePaths(user.id, [item.logical_path], item.season);
      const authRow = resolved.find((r) => r.logical_path === item.logical_path);
      if (!authRow || !authRow.authorized || !authRow.physical_path) {
        recordFailure('forbidden_image');
        continue;
      }

      const imgBytes = await c.store.storageDownload(authRow.physical_path);
      if (!imgBytes || imgBytes.byteLength === 0 || imgBytes.byteLength > MAX_IMAGE_BYTES) {
        recordFailure('image_missing_or_oversized');
        continue;
      }

      const fmt = detectStrictImageFormat(imgBytes);
      if (!fmt) {
        recordFailure('invalid_image_bytes');
        continue;
      }

      const actualSha = await sha256Hex(imgBytes);
      // تخطي استدعاء Gemini إذا لم تتغير البصمة الفعلية والإصدار والمسار
      if (
        !force &&
        item.sig_sha256 === actualSha &&
        item.sig_model_version === modelVersion &&
        item.sig_schema_version === SCHEMA_VERSION &&
        item.physical_path === authRow.physical_path
      ) {
        skipped++;
        succeededItems.push({ season: item.season, model_id: item.model_id, image_slot: item.image_slot, retried: isRetry });
        continue;
      }

      const promptText = item.image_slot === 'permit'
        ? 'هذه صورة إذن قص/موديل. استخرج رقم الموديل والنوع والألوان والكلمات المفتاحية في JSON.'
        : 'هذه صورة موديل ملابس. استخرج نوع القطعة والألوان السائدة والنمط والتفاصيل البصرية والكلمات المفتاحية في JSON.';

      const { data: profile, model: usedModel } = await callGeminiJson(
        c,
        [
          { inlineData: { mimeType: fmt.mime, data: bytesToBase64(imgBytes) } },
          { text: promptText },
        ],
        INDEX_SYSTEM_PROMPT,
      );

      const safeProfile = stripDataUri(profile) as Record<string, unknown>;
      const kwList = [
        item.model_code,
        item.model_type,
        item.fabric,
        safeProfile.garment_type,
        safeProfile.pattern,
        safeProfile.stripe_direction,
        safeProfile.collar_type,
        safeProfile.sleeve_type,
        safeProfile.color_distribution,
        safeProfile.cut_style,
        safeProfile.fabric_look,
        ...(Array.isArray(safeProfile.colors) ? safeProfile.colors : []),
        ...(Array.isArray(safeProfile.pockets_and_prints) ? safeProfile.pockets_and_prints : []),
        ...(Array.isArray(safeProfile.distinctive_features) ? safeProfile.distinctive_features : []),
        ...(Array.isArray(safeProfile.details) ? safeProfile.details : []),
        ...(Array.isArray(safeProfile.search_keywords) ? safeProfile.search_keywords : []),
      ]
        .filter((x) => typeof x === 'string' && x.trim())
        .join(' ')
        .slice(0, 4000);

      const up = await c.store.signatureUpsert({
        season: item.season,
        modelId: item.model_id,
        imageSlot: item.image_slot,
        logicalPath: item.logical_path,
        physicalPath: authRow.physical_path,
        imageSha256: actualSha,
        provider: 'gemini',
        modelVersion: usedModel,
        schemaVersion: SCHEMA_VERSION,
        visualProfile: safeProfile,
        searchText: kwList,
        force,
        nowIso: c.now().toISOString(),
      });

      if (up.skipped) skipped++;
      else indexed++;
      succeededItems.push({ season: item.season, model_id: item.model_id, image_slot: item.image_slot, retried: isRetry });
    } catch (e: unknown) {
      // فشل صورة واحدة لا يوقف فهرسة بقية الصور
      const code = e instanceof HttpErr ? e.code : 'index_item_failed';
      recordFailure(code);
    }
  }

  const retryPending = [...retryLeftAfterBatch, ...newRetryFailures];
  const permanentFailed = [...preExhaustedFailed, ...newPermanentFailures];
  const retryRemaining = retryPending.length;
  const permanentFailedCount = permanentFailed.length;
  const remaining = unprocessedRemaining + retryRemaining;

  return {
    ok: true,
    provider: 'gemini',
    model: modelVersion,
    seasonsScope: ['summer', 'winter'],
    totalSlots: catalog.length,
    alreadyIndexed,
    pruned,
    indexed,
    skipped,
    failed,
    succeededItems,
    retryPending,
    permanentFailed,
    unprocessedRemaining,
    retryRemaining,
    permanentFailedCount,
    retryLimit: maxAttempts,
    remaining,
    catalogDone: catalogDoneOut,
    nextCursor,
  };
}

// ======================================================================
//  وضع 1: التعرف البصري على قطعة الملابس (garment) عبر جميع المواسم
// ======================================================================
const GARMENT_EXTRACT_PROMPT =
  'أنت خبير فحص بصري لملابس مصنع سيليو. حلل صورة قطعة الملابس بدقة عبر العناصر السبعة ' +
  '(نوع قطعة الملابس، التصميم والتفاصيل، شكل الياقة والأكمام، النقوش والخطوط واتجاهاتها، الألوان وتوزيعها، مواضع الجيوب والطباعة والعلامات، القصّة والتفاصيل المميزة). ' +
  'إذا كانت الصورة المعروضة لإذن قص ورقي أو تيكيت أو جدول كميات وليست صورة قطعة ملابس فاجعل "image_kind": "permit_document" و"readable": false واشرح ذلك في "notes". ' +
  'إذا أُرفقت مع الصورة الأصلية نسخة محسّنة الوضوح أو لقطة تفصيلية، فاعتمد على الصورة الأصلية كمرجع أساسي للألوان الحقيقية واستخدم النسخة المحسّنة لقراءة التفاصيل الدقيقة دون تغيير تقييم اللون. ' +
  'المطابقة على التصميم لا على اللون: اهتم بالقصّة والشكل، وتقسيم البانلات والحواف، وشكل الياقة والأكمام، وموضع الشعار والطبعات ونصّها، وتفاصيل القماش ونقشته. ' +
  'نفس التصميم بلون مختلف يجب أن يوصف بنفس أوصاف التصميم؛ لا تجعل اللون يغيّر وصف القصّة أو الشعار أو القماش. ' +
  'وأعد JSON فقط بدون نص إضافي: ' +
  '{ "readable": boolean, "image_kind": "garment"|"permit_document"|"other", "garment_type": string, "kind": "set"|"shirt"|"pants"|"other", ' +
  '"colors": string[], "color_distribution": string, "pattern": string, "stripe_direction": string, ' +
  '"collar_type": string, "sleeve_type": string, "pockets_and_prints": string[], "cut_style": string, ' +
  '"distinctive_features": string[], "fabric_look": string, "details": string[], "visible_code": string|null, ' +
  '"search_keywords": string[], "notes": string[] }';

const GARMENT_COMPARE_PROMPT =
  'أنت مدقق مطابقة بصرية لملابس مصنع سيليو. الصورة الأولى هي «الصورة الأصلية الممسوحة من المستخدم» (وقد يتبعها نسخة محسّنة الوضوح لنفس القطعة)، والصور التالية مرقّمة بـ candidate_key ' +
  'وهي صور الموديلات الأصلية وصور أذون القص في قاعدة سيليو عبر جميع المواسم. ' +
  'قارن الصورة الممسوحة بالصور الأصلية بدقة عبر العناصر السبعة: ' +
  '(1) نوع قطعة الملابس، (2) التصميم والتفاصيل، (3) شكل الياقة والأكمام، (4) النقوش والخطوط واتجاهاتها، ' +
  '(5) الألوان وتوزيعها، (6) مواضع الجيوب والطباعة والعلامات، (7) القصّة والتفاصيل المميزة. ' +
  'اعتمد في الألوان على الصورة الأصلية دائماً، واستبعد الموديلات المختلفة جذرياً في النوع أو القصّة أو التصميم حتى لو تشابه لونها فقط (ضع color_only_match=true أو radical_mismatch=true وخفّض confidence). ' +
  'لا تخمّن أو ترفع درجة التطابق بدون تطابق بصري حقيقي. أعد JSON فقط: ' +
  '{ "matches": [ { "candidate_key": string, "confidence": number (0..1), "same_garment_kind": boolean, "color_only_match": boolean, "radical_mismatch": boolean, "reason": string, "differences": string[] } ] }';

const KNOWN_COLOR_WORDS = new Set<string>([
  'أبيض', 'ابيض', 'أسود', 'اسود', 'كحلي', 'رمادي', 'رصاصي', 'أحمر', 'احمر',
  'أزرق', 'ازرق', 'أخضر', 'اخضر', 'أصفر', 'اصفر', 'بيج', 'بني', 'عنابي',
  'نبيتي', 'زيتي', 'زمردي', 'برتقالي', 'موف', 'بنفسجي', 'وردي', 'بمبي',
  'لبني', 'سماوي', 'جملي', 'هافان', 'كافيه', 'منت', 'بطيخي', 'فوشيا',
  'تركواز', 'ذهبي', 'فضي', 'كريمي', 'اوف', 'وايت',
  'black', 'white', 'navy', 'gray', 'grey', 'red', 'blue', 'green',
  'yellow', 'beige', 'brown', 'olive', 'pink', 'purple', 'orange',
]);

function isColorToken(tok: string): boolean {
  return KNOWN_COLOR_WORDS.has(normText(tok));
}

function collectTokensFromValue(val: unknown): string[] {
  if (typeof val === 'string') return tokenize(val);
  if (Array.isArray(val)) return val.flatMap((x) => collectTokensFromValue(x));
  if (val && typeof val === 'object') {
    return Object.values(val as Record<string, unknown>).flatMap((x) => collectTokensFromValue(x));
  }
  return [];
}

interface GarmentExtractedFeatures {
  code: string;
  kind: 'set' | 'shirt' | 'pants' | 'other' | null;
  collarTokens: Set<string>;
  sleeveTokens: Set<string>;
  patternTokens: Set<string>;
  pocketPrintTokens: Set<string>;
  cutFeatureTokens: Set<string>;
  typeFabricTokens: Set<string>;
  structuralTokens: Set<string>;
  colorTokens: Set<string>;
  rawText: string;
}

function extractGarmentFeatures(
  profile: Record<string, unknown> | null,
  fallbackType = '',
  fallbackKind = '',
  fallbackFabric = '',
  fallbackCode = '',
  extraSearchText = '',
): GarmentExtractedFeatures {
  const p = profile || {};
  const code = normText(p.visible_code || fallbackCode);
  const kind = inferKindBucket(p.kind || fallbackKind, `${String(p.garment_type || '')} ${fallbackType}`);

  const isCollarAxisStop = (t: string) => /^(?:ياقة|ياقه|رقبة|رقبه)$/.test(t);
  const isSleeveAxisStop = (t: string) => /^(?:كم|أكمام|اكمام|بأكمام|باكمام)$/.test(t);
  const isPatternAxisStop = (t: string) => /^(?:نقشة|نقشه|نمط)$/.test(t);
  const isCutAxisStop = (t: string) => /^(?:قصة|قصه|عادية|عاديه|عادي)$/.test(t);

  const collarTokens = new Set<string>(
    collectTokensFromValue(p.collar_type).filter((t) => !isColorToken(t) && !isCollarAxisStop(t)),
  );
  const sleeveTokens = new Set<string>(
    collectTokensFromValue(p.sleeve_type).filter((t) => !isColorToken(t) && !isSleeveAxisStop(t)),
  );
  const patternTokens = new Set<string>(
    [...collectTokensFromValue(p.pattern), ...collectTokensFromValue(p.stripe_direction)].filter(
      (t) => !isColorToken(t) && !isPatternAxisStop(t),
    ),
  );
  const pocketPrintTokens = new Set<string>(
    collectTokensFromValue(p.pockets_and_prints).filter((t) => !isColorToken(t)),
  );
  const cutFeatureTokens = new Set<string>(
    [
      ...collectTokensFromValue(p.cut_style),
      ...collectTokensFromValue(p.distinctive_features),
      ...collectTokensFromValue(p.details),
    ].filter((t) => !isColorToken(t) && !isCutAxisStop(t)),
  );
  const typeFabricTokens = new Set<string>(
    [
      ...collectTokensFromValue(p.garment_type),
      ...collectTokensFromValue(p.fabric_look),
      ...tokenize(fallbackType),
      ...tokenize(fallbackFabric),
    ].filter((t) => !isColorToken(t)),
  );

  const rawKeywords = [
    ...collectTokensFromValue(p.search_keywords),
    ...tokenize(extraSearchText),
  ];

  const colorTokens = new Set<string>([
    ...collectTokensFromValue(p.colors),
    ...collectTokensFromValue(p.color_distribution),
    ...rawKeywords.filter((t) => isColorToken(t)),
  ]);

  const structuralTokens = new Set<string>([
    ...collarTokens,
    ...sleeveTokens,
    ...patternTokens,
    ...pocketPrintTokens,
    ...cutFeatureTokens,
    ...typeFabricTokens,
    ...rawKeywords.filter((t) => !isColorToken(t) && t !== code),
  ]);

  // استخلاص دلالات الياقة والأكمام والنقشة والجيوب من النص العام عند عدم تفصيلها في حقول منفصلة
  const fullText = normText([
    p.garment_type, p.pattern, p.stripe_direction, p.collar_type, p.sleeve_type,
    p.color_distribution, p.cut_style, p.fabric_look,
    Array.isArray(p.pockets_and_prints) ? p.pockets_and_prints.join(' ') : '',
    Array.isArray(p.distinctive_features) ? p.distinctive_features.join(' ') : '',
    Array.isArray(p.details) ? p.details.join(' ') : '',
    Array.isArray(p.search_keywords) ? p.search_keywords.join(' ') : '',
    fallbackType, fallbackFabric, extraSearchText,
  ].filter(Boolean).join(' '));

  for (const tok of tokenize(fullText)) {
    if (isColorToken(tok)) {
      colorTokens.add(tok);
    } else if (/^(?:ياقة|بولو|دائرية|سبعة|كابيشو|هودي|أزرار|ازرار|سوستة)$/.test(tok)) {
      collarTokens.add(tok);
      structuralTokens.add(tok);
    } else if (/^(?:كم|أكمام|اكمام|طويل|قصير|نصف|نص|كت)$/.test(tok)) {
      sleeveTokens.add(tok);
      structuralTokens.add(tok);
    } else if (/^(?:سادة|مخطط|مقلم|كاروه|مشجر|منقوش|أفقي|افقي|رأسي|راسي|طولي|عرضي)$/.test(tok)) {
      patternTokens.add(tok);
      structuralTokens.add(tok);
    } else if (/^(?:جيب|جيوب|طباعة|تطريز|شعار|لوجو|بادج|علامة)$/.test(tok)) {
      pocketPrintTokens.add(tok);
      structuralTokens.add(tok);
    } else if (/^(?:قصة|قصه|ضيق|ضيقة|سليم|واسع|واسعة|أوفرسايز|اوفرسايز|فضفاض|كلاسيك|كلاسيكية|مقفول|مفتوح)$/.test(tok)) {
      cutFeatureTokens.add(tok);
      structuralTokens.add(tok);
    }
  }

  return {
    code,
    kind,
    collarTokens,
    sleeveTokens,
    patternTokens,
    pocketPrintTokens,
    cutFeatureTokens,
    typeFabricTokens,
    structuralTokens,
    colorTokens,
    rawText: fullText,
  };
}

function countSetOverlap(a: Set<string>, b: Set<string>): number {
  let hits = 0;
  for (const x of a) {
    if (b.has(x)) hits++;
  }
  return hits;
}

function countSubAxisTokens(f: GarmentExtractedFeatures): number {
  return (
    f.collarTokens.size +
    f.sleeveTokens.size +
    f.patternTokens.size +
    f.pocketPrintTokens.size +
    f.cutFeatureTokens.size
  );
}

function hasNormPhrase(normHaystack: string, phrases: string[]): boolean {
  for (const p of phrases) {
    const np = normText(p);
    if (!np) continue;
    const escaped = np.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(normHaystack)) {
      return true;
    }
  }
  return false;
}

function detectSubAttributeConflicts(query: GarmentExtractedFeatures, cand: GarmentExtractedFeatures): number {
  let conflicts = 0;
  const qTxt = query.rawText;
  const cTxt = cand.rawText;

  // 1) تعارض النقشة (سادة مقابل مخطط/مقلم/كاروه/منقوش)
  const patternedList = ['مخطط', 'مقلم', 'كاروه', 'مشجر', 'منقوش'];
  const qPlain = hasNormPhrase(qTxt, ['سادة']) && !hasNormPhrase(qTxt, patternedList);
  const cPlain = hasNormPhrase(cTxt, ['سادة']) && !hasNormPhrase(cTxt, patternedList);
  const qPatterned = hasNormPhrase(qTxt, patternedList);
  const cPatterned = hasNormPhrase(cTxt, patternedList);
  if ((qPlain && cPatterned) || (qPatterned && cPlain)) conflicts++;

  // 2) تعارض اتجاه الخطوط (أفقي/عرضي مقابل رأسي/طولي)
  const qHoriz = hasNormPhrase(qTxt, ['أفقي', 'عرضي']);
  const cHoriz = hasNormPhrase(cTxt, ['أفقي', 'عرضي']);
  const qVert = hasNormPhrase(qTxt, ['رأسي', 'طولي']);
  const cVert = hasNormPhrase(cTxt, ['رأسي', 'طولي']);
  if ((qHoriz && cVert && !cHoriz) || (qVert && cHoriz && !cVert)) conflicts++;

  // 3) تعارض طول الأكمام (كم طويل مقابل نصف كم / كم قصير / كت)
  const longSleeveList = ['كم طويل', 'أكمام طويلة'];
  const shortSleeveList = ['نصف كم', 'نص كم', 'كم قصير', 'بدون أكمام', 'كت'];
  const qLongSleeve = hasNormPhrase(qTxt, longSleeveList);
  const cLongSleeve = hasNormPhrase(cTxt, longSleeveList);
  const qShortSleeve = hasNormPhrase(qTxt, shortSleeveList);
  const cShortSleeve = hasNormPhrase(cTxt, shortSleeveList);
  if ((qLongSleeve && cShortSleeve && !cLongSleeve) || (qShortSleeve && cLongSleeve && !cShortSleeve)) conflicts++;

  // 4) تعارض الياقة (بولو مقابل ياقة قميص كلاسيك أو كابيشو/هودي أو دائرية)
  const qPolo = hasNormPhrase(qTxt, ['بولو']);
  const cPolo = hasNormPhrase(cTxt, ['بولو']);
  const qClassicCollar = !qPolo && hasNormPhrase(qTxt, ['ياقة قميص', 'ياقة كلاسيك']);
  const cClassicCollar = !cPolo && hasNormPhrase(cTxt, ['ياقة قميص', 'ياقة كلاسيك']);
  const qHood = hasNormPhrase(qTxt, ['كابيشو', 'هودي']);
  const cHood = hasNormPhrase(cTxt, ['كابيشو', 'هودي']);
  const qCrew = hasNormPhrase(qTxt, ['ياقة دائرية', 'رقبة دائرية']);
  const cCrew = hasNormPhrase(cTxt, ['ياقة دائرية', 'رقبة دائرية']);
  if (
    (qPolo && (cHood || cCrew || cClassicCollar) && !cPolo) ||
    (qClassicCollar && (cPolo || cHood || cCrew) && !cClassicCollar) ||
    (qHood && (cPolo || cCrew || cClassicCollar) && !cHood) ||
    (qCrew && (cPolo || cHood || cClassicCollar) && !cCrew)
  ) {
    conflicts++;
  }

  // 5) تعارض القصّة أو الإغلاق (ضيقة/سليم مقابل واسعة/أوفرسايز، أو بسوستة مقابل بدون سوستة)
  const slimList = ['ضيقة', 'ضيق', 'سليم'];
  const wideList = ['واسعة', 'واسع', 'أوفرسايز', 'فضفاض'];
  const qSlim = hasNormPhrase(qTxt, slimList);
  const cSlim = hasNormPhrase(cTxt, slimList);
  const qWide = hasNormPhrase(qTxt, wideList);
  const cWide = hasNormPhrase(cTxt, wideList);
  if ((qSlim && cWide && !cSlim) || (qWide && cSlim && !cWide)) {
    conflicts++;
  }
  const noZipList = ['بدون سوستة', 'بلا سوستة', 'بدون سحاب', 'مقفول'];
  const hasZipList = ['بسوستة', 'سوستة', 'سحاب كامل', 'بسحاب'];
  const qNoZip = hasNormPhrase(qTxt, noZipList);
  const cNoZip = hasNormPhrase(cTxt, noZipList);
  const qHasZip = !qNoZip && hasNormPhrase(qTxt, hasZipList);
  const cHasZip = !cNoZip && hasNormPhrase(cTxt, hasZipList);
  if ((qHasZip && cNoZip) || (qNoZip && cHasZip)) {
    conflicts++;
  }

  return conflicts;
}

interface ScoredModelCandidate {
  key: string;
  season: 'summer' | 'winter';
  model_id: string;
  score: number;
  structuralHits: number;
  subAxisHits: number;
  candSubAxisTotal: number;
  subConflicts: number;
  colorHits: number;
  designHits: number;
  colorTiebreak: number;
  kindCompatible: boolean;
  kindConflict: boolean;
  codeMatch: boolean;
  hasGarmentSlot: boolean;
  orderedSlots: CatalogCandidateRow[];
  primaryEntry: CatalogCandidateRow;
}

function slotPriorityForKind(slot: VisionSlot, queryKind: 'set' | 'shirt' | 'pants' | 'other' | null): number {
  if (slot === 'permit') return 4;
  if (queryKind === 'pants') {
    return slot === 'bottom' ? 1 : slot === 'main' ? 2 : 3;
  }
  if (queryKind === 'shirt') {
    return slot === 'top' ? 1 : slot === 'main' ? 2 : 3;
  }
  return slot === 'main' ? 1 : slot === 'top' ? 2 : 3;
}

function scoreModelGroup(
  key: string,
  slots: CatalogCandidateRow[],
  queryFeat: GarmentExtractedFeatures,
): ScoredModelCandidate {
  const first = slots[0];
  const mergedProfile: Record<string, unknown> = {};
  const searchParts: string[] = [];

  for (const s of slots) {
    if (s.search_text) searchParts.push(s.search_text);
    if (s.visual_profile && typeof s.visual_profile === 'object') {
      for (const [k, v] of Object.entries(s.visual_profile)) {
        if (v == null || v === '') continue;
        if (Array.isArray(v)) {
          const prev = Array.isArray(mergedProfile[k]) ? (mergedProfile[k] as unknown[]) : [];
          mergedProfile[k] = [...prev, ...v];
        } else if (!mergedProfile[k] || s.image_slot !== 'permit') {
          mergedProfile[k] = v;
        }
      }
    }
  }

  const candFeat = extractGarmentFeatures(
    mergedProfile,
    first.model_type,
    first.model_kind,
    first.fabric,
    first.model_code,
    searchParts.join(' '),
  );

  let score = 0;
  let codeMatch = false;
  const entryCode = normText(first.model_code);
  if (queryFeat.code && entryCode && entryCode === queryFeat.code) {
    score += 90;
    codeMatch = true;
  } else if (queryFeat.code && queryFeat.code.length >= 2 && entryCode && entryCode.includes(queryFeat.code)) {
    score += 40;
    codeMatch = true;
  }

  let kindCompatible = false;
  let kindConflict = false;
  if (queryFeat.kind && candFeat.kind) {
    if (queryFeat.kind === candFeat.kind) {
      score += 32;
      kindCompatible = true;
    } else if (
      (queryFeat.kind === 'set' && (candFeat.kind === 'shirt' || candFeat.kind === 'pants')) ||
      (candFeat.kind === 'set' && (queryFeat.kind === 'shirt' || queryFeat.kind === 'pants'))
    ) {
      score += 14;
      kindCompatible = true;
    } else if (
      (queryFeat.kind === 'shirt' && candFeat.kind === 'pants') ||
      (queryFeat.kind === 'pants' && candFeat.kind === 'shirt')
    ) {
      score -= 45;
      kindConflict = true;
    }
  }

  const structuralHits = countSetOverlap(queryFeat.structuralTokens, candFeat.structuralTokens);
  score += structuralHits * 16;

  const collarHits = countSetOverlap(queryFeat.collarTokens, candFeat.collarTokens);
  const sleeveHits = countSetOverlap(queryFeat.sleeveTokens, candFeat.sleeveTokens);
  const patternHits = countSetOverlap(queryFeat.patternTokens, candFeat.patternTokens);
  const pocketHits = countSetOverlap(queryFeat.pocketPrintTokens, candFeat.pocketPrintTokens);
  const cutHits = countSetOverlap(queryFeat.cutFeatureTokens, candFeat.cutFeatureTokens);
  const subAxisHits = collarHits + sleeveHits + patternHits + pocketHits + cutHits;
  const querySubAxisTotal = countSubAxisTokens(queryFeat);
  const candSubAxisTotal = countSubAxisTokens(candFeat);
  score += collarHits * 12 + sleeveHits * 12 + patternHits * 14 + pocketHits * 18 + cutHits * 12;

  const subConflicts = detectSubAttributeConflicts(queryFeat, candFeat);
  score -= subConflicts * 20;
  // رمز مرئي (إذن القص) يعزّز فقط، ولا يتجاوز تعارضًا في التصميم
  if (codeMatch && subConflicts > 0) score -= 45;

  const colorHits = countSetOverlap(queryFeat.colorTokens, candFeat.colorTokens);
  // اللون لا يضيف أي درجة إطلاقًا: يُستخدم فقط لكسر التعادل التام بين مرشحين متساويين.
  // نفس التصميم بلون مختلف يظل مطابقة، واللون وحده لا يجوز أن يرفع أي موديل.
  const lacksSubAxisMatch = querySubAxisTotal >= 2 && candSubAxisTotal > 0 && subAxisHits === 0;
  if (lacksSubAxisMatch) {
    score -= 10;
  }
  const colorOnlyRisk = structuralHits === 0 && subAxisHits === 0 && !kindCompatible;
  if (colorOnlyRisk && !codeMatch) score = Math.min(score, 15);

  // L-5: منح أفضلية واضحة للموديلات التي تملك صور ملابس أصلية على الموديلات التي تملك صورة إذن قص فقط
  const hasGarmentSlot = slots.some((s) => s.image_slot !== 'permit');
  if (hasGarmentSlot) score += 10;

  const orderedSlots = [...slots].sort((a, b) => {
    const pa = slotPriorityForKind(a.image_slot, queryFeat.kind);
    const pb = slotPriorityForKind(b.image_slot, queryFeat.kind);
    if (pa !== pb) return pa - pb;
    const aIndexed = a.visual_profile ? 0 : 1;
    const bIndexed = b.visual_profile ? 0 : 1;
    return aIndexed - bIndexed;
  });

  return {
    key,
    season: first.season,
    model_id: first.model_id,
    score,
    structuralHits,
    subAxisHits,
    candSubAxisTotal,
    subConflicts,
    colorHits,
    designHits: structuralHits + subAxisHits,
    colorTiebreak: colorHits,
    kindCompatible,
    kindConflict,
    codeMatch,
    hasGarmentSlot,
    orderedSlots,
    primaryEntry: orderedSlots[0],
  };
}

function buildSeasonBalancedShortlist(
  candidatePool: ScoredModelCandidate[],
  maxCandidates: number,
  cmpOrder: (a: ScoredModelCandidate, b: ScoredModelCandidate) => number,
): ScoredModelCandidate[] {
  const shortlisted = candidatePool.slice(0, maxCandidates);
  if (shortlisted.length < 3) return shortlisted;

  // L-1: منع استحواذ موسم واحد على كامل المقاعد الستة مع الحفاظ على أفضل 4 مرشحين وعدم التضحية بالتطابق الحقيقي
  const minPerSeasonQuota = Math.min(2, Math.floor(maxCandidates / 3));
  for (const targetSeason of ['summer', 'winter'] as const) {
    const currentCount = shortlisted.filter((m) => m.season === targetSeason).length;
    if (currentCount >= minPerSeasonQuota) continue;

    const needed = minPerSeasonQuota - currentCount;
    const viableFromSeason = candidatePool.filter(
      (m) =>
        m.season === targetSeason &&
        !shortlisted.some((s) => s.key === m.key) &&
        !m.kindConflict &&
        (m.score > 0 || m.structuralHits > 0 || m.subAxisHits > 0 || m.kindCompatible || m.codeMatch),
    );
    if (!viableFromSeason.length) continue;

    let added = 0;
    for (const candidateToAdd of viableFromSeason) {
      if (added >= needed) break;
      // نبحث من نهاية القائمة (المقعد السادس ثم الخامس فقط — لا نمس المراكز الأربعة الأولى إطلاقاً)
      let replaceIdx = -1;
      for (let i = shortlisted.length - 1; i >= Math.max(2, maxCandidates - minPerSeasonQuota); i--) {
        const incumbent = shortlisted[i];
        if (incumbent.season === targetSeason) continue;
        if (incumbent.codeMatch && !candidateToAdd.codeMatch) continue;
        // لا نستبدل مرشحاً متفوقاً بنيوياً بمرشح يفتقر تماماً لأي تطابق بنيوي أو تصنيفي
        if (
          incumbent.subAxisHits >= 2 &&
          incumbent.subConflicts === 0 &&
          candidateToAdd.subAxisHits === 0 &&
          candidateToAdd.structuralHits === 0
        ) {
          continue;
        }
        replaceIdx = i;
        break;
      }
      if (replaceIdx >= 0) {
        shortlisted[replaceIdx] = candidateToAdd;
        added++;
      }
    }
  }

  return shortlisted.sort(cmpOrder);
}

function defaultScanMeta(): ScanRequestMeta {
  return {
    scanGroupId: null,
    attempt: 1,
    maxAttempts: 1,
    finalAttempt: true,
    clientBudgetMs: null,
    variants: [],
    rois: [],
    preprocessMeta: null,
  };
}

function shouldSuppressTransientErrorLog(meta: ScanRequestMeta, err: HttpErr): boolean {
  return Boolean(meta.scanGroupId && !meta.finalAttempt && meta.maxAttempts > 1 && isRetryableScanHttpError(err));
}

async function handleScanGarment(
  c: VisionCtx,
  user: VisionUserInfo,
  file: File,
  meta: ScanRequestMeta = defaultScanMeta(),
  preValidatedImg?: { bytes: Uint8Array; mime: ImageMime; ext: ImageExt; sha256: string },
): Promise<Record<string, unknown>> {
  const startedMs = c.now().getTime();
  const img = preValidatedImg ?? await validateAndReadImageFile(file);
  requireGeminiKey();
  const modelVersion = geminiModel();

  // قراءة الكتالوج وجميع الموديلات عبر جميع المواسم (summer + winter) عبر ترقيم الصفحات الكامل
  const [catalog, allModels] = await Promise.all([
    loadAllCatalogCandidates(c, user.id, modelVersion, null),
    loadAllModels(c, user.id, '', null),
  ]);
  const modelByKey = new Map<string, VisionModelRow>();
  for (const m of allModels) modelByKey.set(`${m.season}:${m.model_id}`, m);

  // 1) تحليل صورة القطعة عبر Gemini (مع الاحتفاظ بالصورة الأصلية كمرجع لوني وإرفاق النسخ المحسّنة للتفاصيل عند توفرها)
  const extractParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (meta.variants.length > 0 || meta.rois.length > 0) {
    extractParts.push({ text: 'الصورة الأصلية لقطعة الملابس (مرجع الألوان الحقيقي — لا تغيّر تقييم اللون):' });
  }
  extractParts.push({ inlineData: { mimeType: img.mime, data: bytesToBase64(img.bytes) } });
  if (meta.variants[0]) {
    extractParts.push({
      text: `نسخة محسّنة الوضوح والحدة لنفس القطعة (${meta.variants[0].label || 'balanced'}) لاستيضاح الياقة والجيوب والتفاصيل:`,
    });
    extractParts.push({ inlineData: { mimeType: meta.variants[0].mime, data: bytesToBase64(meta.variants[0].bytes) } });
  }
  if (meta.variants[1]) {
    extractParts.push({
      text: `نسخة إبراز التفاصيل الدقيقة في الإضاءة الخافتة (${meta.variants[1].label || 'detail'}) لقراءة الأزرار والدرزات فقط دون تغيير تقييم اللون:`,
    });
    extractParts.push({ inlineData: { mimeType: meta.variants[1].mime, data: bytesToBase64(meta.variants[1].bytes) } });
  }
  if (meta.rois[0]) {
    extractParts.push({
      text: `لقطة تفصيلية مكبرة من قطعة الملابس (${meta.rois[0].label || 'detail'}):`,
    });
    extractParts.push({ inlineData: { mimeType: meta.rois[0].mime, data: bytesToBase64(meta.rois[0].bytes) } });
  }
  extractParts.push({
    text: 'حلّل قطعة الملابس في هذه الصورة واستخرج سماتها البصرية السبعة بدقة في JSON، وحدد هل الصورة فعلاً لقطعة ملابس أم إذن قص ورقي.',
  });

  let queryProfileRaw: Record<string, unknown>;
  let usedModel: string;
  const s1Budget = resolveStepBudgetMs(c, startedMs, 2000, meta.clientBudgetMs, meta.serverMaxBudgetMs);
  if (s1Budget === null) {
    const budgetErr = new HttpErr(
      'gemini_timeout',
      'انتهت الميزانية الزمنية الكلية للطلب قبل بدء التحليل — أعد المحاولة',
      504,
      true,
    );
    if (!shouldSuppressTransientErrorLog(meta, budgetErr)) {
      await c.store.scanLogInsert({
        userId: user.id, userName: user.name, scanMode: 'garment', seasonScope: 'all',
        querySha256: img.sha256, status: 'error', topSeason: null, topModelId: null,
        topModelCode: null, topConfidence: null, candidates: [], extracted: {},
        provider: 'gemini', modelVersion, latencyMs: Math.max(0, c.now().getTime() - startedMs),
        errorCode: budgetErr.code, nowIso: c.now().toISOString(),
      }).then(() => {
        markScanOutcomeLogged(c.store, user.id, 'garment', meta.scanGroupId, c.now().getTime());
      }).catch(() => {});
    }
    throw budgetErr;
  }
  try {
    const g = await callGeminiJson(c, extractParts, GARMENT_EXTRACT_PROMPT, s1Budget);
    queryProfileRaw = g.data;
    usedModel = g.model;
  } catch (e) {
    const he = mapDbErr(e);
    if (!shouldSuppressTransientErrorLog(meta, he)) {
      await c.store.scanLogInsert({
        userId: user.id, userName: user.name, scanMode: 'garment', seasonScope: 'all',
        querySha256: img.sha256, status: 'error', topSeason: null, topModelId: null,
        topModelCode: null, topConfidence: null, candidates: [], extracted: {},
        provider: 'gemini', modelVersion, latencyMs: Math.max(0, c.now().getTime() - startedMs),
        errorCode: he.code, nowIso: c.now().toISOString(),
      }).then(() => {
        markScanOutcomeLogged(c.store, user.id, 'garment', meta.scanGroupId, c.now().getTime());
      }).catch(() => {});
    }
    throw he;
  }

  let queryProfile = stripDataUri(queryProfileRaw) as Record<string, unknown>;
  const wrongDocType = normText(queryProfile.image_kind) === 'permit_document';

  // إذا أشار التحليل الأول إلى عدم وضوح الصورة (وليست صورة إذن) وكانت هناك نسخة معالجة بديلة، نجربها فقط إذا تبقى وقت كافٍ في الميزانية
  const altStage1Budget = resolveStepBudgetMs(c, startedMs, 6500, meta.clientBudgetMs, meta.serverMaxBudgetMs);
  if (
    !wrongDocType &&
    queryProfile.readable === false &&
    altStage1Budget !== null &&
    meta.variants.length > 0 &&
    (meta.variants[1] || meta.variants[0])
  ) {
    const altVar = meta.variants[1] || meta.variants[0];
    try {
      const altG = await callGeminiJson(
        c,
        [
          { inlineData: { mimeType: img.mime, data: bytesToBase64(img.bytes) } },
          { inlineData: { mimeType: altVar.mime, data: bytesToBase64(altVar.bytes) } },
          { text: 'أعد تحليل قطعة الملابس مع الاستعانة بالنسخة المحسّنة لتحديد نوع القطعة والتصميم والياقة والأكمام والنقوش والألوان الحقيقية.' },
        ],
        GARMENT_EXTRACT_PROMPT,
        altStage1Budget,
      );
      const altProfile = stripDataUri(altG.data) as Record<string, unknown>;
      if (altProfile.readable !== false || normText(altProfile.image_kind) === 'permit_document') {
        queryProfile = altProfile;
        usedModel = altG.model;
      }
    } catch {
      // نبقي على النتيجة الأولى عند فشل النسخة البديلة الاختيارية
    }
  }

  if (normText(queryProfile.image_kind) === 'permit_document') {
    const latencyMs = Math.max(0, c.now().getTime() - startedMs);
    const msg = 'يبدو أن هذه الصورة لإذن قص أو تيكيت ورقي وليست صورة قطعة ملابس — انتقل إلى وضع «قراءة إذن القص / التيكت» للحصول على قراءة دقيقة.';
    const logId = await c.store.scanLogInsert({
      userId: user.id, userName: user.name, scanMode: 'garment', seasonScope: 'all',
      querySha256: img.sha256, status: 'uncertain', topSeason: null, topModelId: null,
      topModelCode: null, topConfidence: null, candidates: [], extracted: queryProfile,
      provider: 'gemini', modelVersion: usedModel, latencyMs, errorCode: null,
      nowIso: c.now().toISOString(),
    });
    markScanOutcomeLogged(c.store, user.id, 'garment', meta.scanGroupId, c.now().getTime());
    return {
      ok: true,
      mode: 'garment',
      seasonsScope: ['summer', 'winter'],
      status: 'uncertain',
      confident: false,
      wrongModeDetected: 'permit_in_garment_mode',
      threshold: GARMENT_CONFIDENT_THRESHOLD,
      confidenceNote: 'درجة التطابق المعروضة تقدير بصري استرشادي للمراجعة وليست احتمالاً إحصائياً معايراً علمياً.',
      message: msg,
      querySha256: img.sha256,
      extracted: queryProfile,
      matches: [],
      signedUrls: {},
      logId,
      provider: 'gemini',
      model: usedModel,
      latencyMs,
      preprocessing: meta.preprocessMeta ?? (meta.variants.length || meta.rois.length
      ? { applied: true, variantsCount: meta.variants.length, roisCount: meta.rois.length }
      : null),
    };
  }

  const queryFeat = extractGarmentFeatures(queryProfile);
  const querySubAxisTotal = countSubAxisTokens(queryFeat);

  // 2) المرحلة الأولى: تصفية أولية واسعة عبر جميع المواسم (summer + winter) مع دعم صور الموديل وصور إذن القص عند الحاجة
  const slotsByModel = new Map<string, CatalogCandidateRow[]>();
  for (const entry of catalog) {
    const key = `${entry.season}:${entry.model_id}`;
    const list = slotsByModel.get(key);
    if (list) list.push(entry);
    else slotsByModel.set(key, [entry]);
  }

  const allScoredModels: ScoredModelCandidate[] = [];
  for (const [key, slots] of slotsByModel.entries()) {
    allScoredModels.push(scoreModelGroup(key, slots, queryFeat));
  }

  const cmpCandidateOrder = (a: ScoredModelCandidate, b: ScoredModelCandidate): number => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.hasGarmentSlot !== b.hasGarmentSlot) return a.hasGarmentSlot ? -1 : 1;
    if (b.subAxisHits !== a.subAxisHits) return b.subAxisHits - a.subAxisHits;
    if (b.structuralHits !== a.structuralHits) return b.structuralHits - a.structuralHits;
    if (b.designHits !== a.designHits) return b.designHits - a.designHits;
    if (a.subConflicts !== b.subConflicts) return a.subConflicts - b.subConflicts;
    // اللون آخر ما يُنظر إليه، وفقط عند تعادل تام في التصميم
    if (b.colorTiebreak !== a.colorTiebreak) return b.colorTiebreak - a.colorTiebreak;
    return 0;
  };

  const nonConflictingPool = allScoredModels.filter((m) => !m.kindConflict || m.codeMatch);
  const candidatePool = (nonConflictingPool.length > 0 ? nonConflictingPool : allScoredModels).sort(cmpCandidateOrder);

  const shortlisted = buildSeasonBalancedShortlist(
    candidatePool,
    MAX_GARMENT_COMPARE_CANDIDATES,
    cmpCandidateOrder,
  );

  // 3) المرحلة الثانية: المقارنة البصرية التفصيلية مع صور الموديلات الأصلية (أو صور إذن القص عند الحاجة)
  const compareParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    { text: 'الصورة الأصلية الممسوحة من المستخدم (مرجع الألوان الحقيقي):' },
    { inlineData: { mimeType: img.mime, data: bytesToBase64(img.bytes) } },
  ];
  if (meta.variants[0]) {
    compareParts.push({
      text: `نسخة محسّنة الوضوح لنفس القطعة (${meta.variants[0].label || 'balanced'}) للتفاصيل الدقيقة فقط:`,
    });
    compareParts.push({ inlineData: { mimeType: meta.variants[0].mime, data: bytesToBase64(meta.variants[0].bytes) } });
  }
  if (meta.variants[1]) {
    compareParts.push({
      text: `نسخة إبراز التفاصيل الدقيقة في الإضاءة الخافتة لنفس القطعة (${meta.variants[1].label || 'detail'}):`,
    });
    compareParts.push({ inlineData: { mimeType: meta.variants[1].mime, data: bytesToBase64(meta.variants[1].bytes) } });
  }
  const comparedMap = new Map<string, { cand: ScoredModelCandidate; usedEntry: CatalogCandidateRow }>();

  if (shortlisted.length > 0) {
    const logicalPaths: string[] = [];
    const seenPaths = new Set<string>();
    for (const cand of shortlisted) {
      for (const sl of cand.orderedSlots) {
        if (sl.logical_path && !seenPaths.has(sl.logical_path)) {
          seenPaths.add(sl.logical_path);
          logicalPaths.push(sl.logical_path);
        }
      }
    }
    const resolved = await c.store.resolveVisionImagePaths(user.id, logicalPaths, null);
    const resMap = new Map(resolved.map((r) => [r.logical_path, r]));
    let lastDownloadErr: HttpErr | null = null;

    for (const cand of shortlisted) {
      let chosenEntry: CatalogCandidateRow | null = null;
      let chosenBytes: Uint8Array | null = null;
      let chosenFmt: { mime: ImageMime; ext: ImageExt } | null = null;

      for (const slotEntry of cand.orderedSlots) {
        const r = resMap.get(slotEntry.logical_path);
        if (!r || !r.authorized || !r.physical_path) continue;
        let refBytes: Uint8Array | null = null;
        try {
          refBytes = await c.store.storageDownload(r.physical_path);
        } catch (err) {
          const parsed = classifyStorageErr(err, false);
          const he = parsed.httpErr;
          if (he.status === 401 || he.status === 403 || isFatalNonStorageDbErr(err)) {
            throw he;
          }
          if (parsed.missing) {
            continue;
          }
          lastDownloadErr = he;
          continue;
        }
        if (!refBytes || refBytes.byteLength === 0 || refBytes.byteLength > MAX_IMAGE_BYTES) continue;
        const refFmt = detectStrictImageFormat(refBytes);
        if (!refFmt) continue;
        chosenEntry = slotEntry;
        chosenBytes = refBytes;
        chosenFmt = refFmt;
        break;
      }

      if (!chosenEntry || !chosenBytes || !chosenFmt) continue;
      comparedMap.set(cand.key, { cand, usedEntry: chosenEntry });
      const slotDesc = chosenEntry.image_slot === 'permit' ? 'صورة إذن القص (مرجع احتياطي)' : `صورة الموديل الأصلية (${chosenEntry.image_slot})`;
      compareParts.push({
        text: `المرشح candidate_key="${cand.key}" | المرجع=${slotDesc} | الموسم=${chosenEntry.season} | الكود=${chosenEntry.model_code} | النوع=${chosenEntry.model_type} | الخامة=${chosenEntry.fabric}`,
      });
      compareParts.push({ inlineData: { mimeType: chosenFmt.mime, data: bytesToBase64(chosenBytes) } });

      // L-5: إذا كان الموديل طقماً يملك صورتَي الجزء العلوي والسفلي معاً، نرفق الصورة المكملة عند توفرها لتعزيز دقة المقارنة
      if (chosenEntry.image_slot === 'top' || chosenEntry.image_slot === 'bottom') {
        const companionSlotName: VisionSlot = chosenEntry.image_slot === 'top' ? 'bottom' : 'top';
        const companionEntry = cand.orderedSlots.find((s) => s.image_slot === companionSlotName);
        if (companionEntry) {
          const cr = resMap.get(companionEntry.logical_path);
          if (cr && cr.authorized && cr.physical_path) {
            try {
              const compBytes = await c.store.storageDownload(cr.physical_path);
              if (compBytes && compBytes.byteLength > 0 && compBytes.byteLength <= MAX_IMAGE_BYTES) {
                const compFmt = detectStrictImageFormat(compBytes);
                if (compFmt) {
                  compareParts.push({
                    text: `صورة مكملة لنفس المرشح candidate_key="${cand.key}" (${companionSlotName}):`,
                  });
                  compareParts.push({ inlineData: { mimeType: compFmt.mime, data: bytesToBase64(compBytes) } });
                }
              }
            } catch {
              // الصورة المكملة اختيارية ولا توقف المقارنة بالصورة الأساسية
            }
          }
        }
      }
    }

    if (comparedMap.size === 0 && lastDownloadErr) {
      const he = lastDownloadErr;
      if (!shouldSuppressTransientErrorLog(meta, he)) {
        await c.store.scanLogInsert({
          userId: user.id, userName: user.name, scanMode: 'garment', seasonScope: 'all',
          querySha256: img.sha256, status: 'error', topSeason: null, topModelId: null,
          topModelCode: null, topConfidence: null, candidates: [], extracted: queryProfile,
          provider: 'gemini', modelVersion: usedModel, latencyMs: Math.max(0, c.now().getTime() - startedMs),
          errorCode: he.code, nowIso: c.now().toISOString(),
        }).then(() => {
          markScanOutcomeLogged(c.store, user.id, 'garment', meta.scanGroupId, c.now().getTime());
        }).catch(() => {});
      }
      throw he;
    }
  }

  let ranked: Array<{
    season: 'summer' | 'winter';
    model_id: string;
    model_code: string;
    model_type: string;
    model_kind: string;
    fabric: string;
    done: boolean;
    confidence: number;
    reason: string;
    differences: string[];
    referenceSlot: VisionSlot;
    matchedViaPermit: boolean;
    images: { main: string | null; top: string | null; bottom: string | null; permit: string | null };
  }> = [];
  let evaluatedAnyCandidate = false;

  if (comparedMap.size > 0) {
    compareParts.push({
      text: 'قارن الصورة الممسوحة بالمرشحين أعلاه عبر العناصر السبعة واستبعد أي موديل مختلف جذرياً أو متشابه في اللون فقط، وأعد JSON بالمطابقات المرتبة ودرجة التطابق من 0 إلى 1.',
    });
    const s2Budget = resolveStepBudgetMs(c, startedMs, 3000, meta.clientBudgetMs, meta.serverMaxBudgetMs);
    if (s2Budget === null) {
      const budgetErr = new HttpErr('gemini_timeout', 'انتهت الميزانية الزمنية الكلية للطلب قبل بدء المرحلة الثانية — أعد المحاولة', 504, true);
      if (!shouldSuppressTransientErrorLog(meta, budgetErr)) {
        await c.store.scanLogInsert({
          userId: user.id, userName: user.name, scanMode: 'garment', seasonScope: 'all',
          querySha256: img.sha256, status: 'error', topSeason: null, topModelId: null,
          topModelCode: null, topConfidence: null, candidates: [], extracted: queryProfile,
          provider: 'gemini', modelVersion: usedModel, latencyMs: Math.max(0, c.now().getTime() - startedMs),
          errorCode: budgetErr.code, nowIso: c.now().toISOString(),
        }).then(() => {
          markScanOutcomeLogged(c.store, user.id, 'garment', meta.scanGroupId, c.now().getTime());
        }).catch(() => {});
      }
      throw budgetErr;
    }
    let cmpRaw: Record<string, unknown>;
    try {
      cmpRaw = (await callGeminiJson(c, compareParts, GARMENT_COMPARE_PROMPT, s2Budget)).data;
    } catch (e) {
      const he = mapDbErr(e);
      if (!shouldSuppressTransientErrorLog(meta, he)) {
        await c.store.scanLogInsert({
          userId: user.id, userName: user.name, scanMode: 'garment', seasonScope: 'all',
          querySha256: img.sha256, status: 'error', topSeason: null, topModelId: null,
          topModelCode: null, topConfidence: null, candidates: [], extracted: queryProfile,
          provider: 'gemini', modelVersion: usedModel, latencyMs: Math.max(0, c.now().getTime() - startedMs),
          errorCode: he.code, nowIso: c.now().toISOString(),
        }).then(() => {
          markScanOutcomeLogged(c.store, user.id, 'garment', meta.scanGroupId, c.now().getTime());
        }).catch(() => {});
      }
      throw he;
    }
    const rawMatches = Array.isArray(cmpRaw.matches) ? cmpRaw.matches : [];
    evaluatedAnyCandidate = rawMatches.length > 0;
    const seenKeys = new Set<string>();
    const stage3Pool: Array<{
      item: (typeof ranked)[number];
      cand: ScoredModelCandidate;
      isColorOnly: boolean;
    }> = [];

    for (const item of rawMatches) {
      if (!item || typeof item !== 'object') continue;
      const ck = String((item as any).candidate_key || '').trim();
      const cmpEntry = comparedMap.get(ck);
      if (!cmpEntry || seenKeys.has(ck)) continue;
      seenKeys.add(ck);

      const { cand, usedEntry: entry } = cmpEntry;
      const rawConf = clamp01((item as any).confidence);
      const reason = String((item as any).reason || '').slice(0, 300);
      const differences = Array.isArray((item as any).differences)
        ? (item as any).differences.slice(0, 8).map((x: unknown) => String(x || '').slice(0, 200)).filter(Boolean)
        : [];
      const combinedNotes = `${reason} ${differences.join(' ')}`;

      // 4) المرحلة الثالثة: استبعاد الموديلات المختلفة جذرياً أو المتشابهة في اللون فقط وإعادة الترتيب
      const explicitRadical =
        (item as any).radical_mismatch === true ||
        (item as any).same_garment_kind === false ||
        /مختلف كلي[اًا]|مختلف جذري[اًا]|اختلاف جذري|اختلاف النوع والخامة|تيشير?ت وليس (?:ترن?ج|بنطلون)|بنطلون وليس (?:تيشير?ت|ترن?ج)|ترن?ج وليس (?:تيشير?ت|بنطلون)/i.test(
          combinedNotes,
        );

      if (explicitRadical || (cand.kindConflict && !cand.codeMatch)) {
        continue;
      }

      // L-3: كشف التشابه اللوني فقط حتى لو اشترك المرشح في التصنيف العام (مثل تيشيرت مع تيشيرت مختلف التصميم)
      const explicitColorOnly =
        (item as any).color_only_match === true ||
        /تشابه(?: جزئي)? في (?:اللون|الألوان|الدرجة اللونية) فقط|لون متقارب فقط|تشابه لوني فقط|نفس اللون فقط|تشابه(?: جزئي)? في (?:اللون|الألوان) مع اختلاف (?:التصميم|القص[ةه]|الياق[ةه]|الأكمام|النقش[ةه])/i.test(
          combinedNotes,
        );
      const structuralColorOnly =
        cand.colorHits > 0 &&
        cand.subAxisHits === 0 &&
        !cand.codeMatch &&
        (
          (cand.structuralHits === 0 && (!cand.kindCompatible || cand.subConflicts > 0)) ||
          (querySubAxisTotal >= 2 &&
            cand.candSubAxisTotal > 0 &&
            (cand.subConflicts > 0 || differences.length > 0))
        );
      const isColorOnly = explicitColorOnly || structuralColorOnly;

      // L-4: خصم التعارضات الفرعية (طول الكم، الياقة، النقشة، اتجاه الخطوط، القصّة) من جميع المرشحين بما فيهم المرشح الأول
      let adjustedConf = rawConf;
      if (isColorOnly) {
        adjustedConf = clamp01(Math.min(rawConf * 0.42, 0.34));
      } else if (cand.subConflicts >= 2) {
        adjustedConf = clamp01(Math.min(rawConf * 0.50, 0.45));
      } else if (cand.subConflicts === 1) {
        adjustedConf = clamp01(Math.min(rawConf * 0.68, 0.62));
      }

      // استبعاد النتائج المتشابهة في اللون فقط أو الضعيفة جداً
      if (isColorOnly || adjustedConf < GARMENT_MIN_CANDIDATE_THRESHOLD) {
        continue;
      }

      const m = modelByKey.get(ck);
      const matchedViaPermit = entry.image_slot === 'permit';
      stage3Pool.push({
        cand,
        isColorOnly,
        item: {
          season: entry.season,
          model_id: entry.model_id,
          model_code: entry.model_code,
          model_type: entry.model_type,
          model_kind: entry.model_kind,
          fabric: entry.fabric,
          done: entry.done,
          confidence: adjustedConf,
          reason,
          differences,
          referenceSlot: entry.image_slot,
          matchedViaPermit,
          images: {
            main: m?.img_main ?? (entry.image_slot === 'main' ? entry.logical_path : null),
            top: m?.img_top ?? (entry.image_slot === 'top' ? entry.logical_path : null),
            bottom: m?.img_bottom ?? (entry.image_slot === 'bottom' ? entry.logical_path : null),
            permit: m?.permit_main ?? (entry.image_slot === 'permit' ? entry.logical_path : null),
          },
        },
      });
    }

    // ترتيب النتائج حسب درجة التطابق الفعلية، مع عدم السماح لصورة إذن القص بالتفوق تلقائياً على صورة الملابس الأصلية عند تقارب الدرجة
    stage3Pool.sort((a, b) => {
      const confDiff = b.item.confidence - a.item.confidence;
      if (Math.abs(confDiff) <= 0.03 && a.item.matchedViaPermit !== b.item.matchedViaPermit) {
        return a.item.matchedViaPermit ? 1 : -1;
      }
      if (confDiff !== 0) return confDiff;
      return cmpCandidateOrder(a.cand, b.cand);
    });

    const topStage3 = stage3Pool[0]?.item || null;
    const isTopConfident = Boolean(
      topStage3 &&
        topStage3.confidence >= GARMENT_CONFIDENT_THRESHOLD &&
        stage3Pool[0].cand.subConflicts === 0 &&
        queryProfile.readable !== false,
    );

    // إذا وُجدت نتيجة أو اثنتان موثوقتان فقط، نعرض الموثوق فقط ولا نكمل العدد بنتائج ضعيفة؛ والحد الأقصى دائماً 3 نتائج
    const filteredPool = isTopConfident
      ? stage3Pool.filter(
          (x, idx) =>
            idx === 0 ||
            (x.item.confidence >= GARMENT_MIN_RELIABLE_THRESHOLD &&
              x.item.confidence >= topStage3!.confidence - 0.28 &&
              x.cand.subConflicts === 0),
        )
      : stage3Pool;

    ranked = filteredPool.slice(0, MAX_GARMENT_RESULTS).map((x) => x.item);
  }

  const top = ranked[0] || null;
  const confident = Boolean(top && top.confidence >= GARMENT_CONFIDENT_THRESHOLD && queryProfile.readable !== false);
  const status: 'matched' | 'uncertain' | 'no_match' = confident
    ? 'matched'
    : ranked.length > 0 || evaluatedAnyCandidate
      ? 'uncertain'
      : 'no_match';
  const message = confident
    ? `تم التعرف على الموديل ${top!.model_code} بدرجة تطابق بصري تقديرية ${Math.round(top!.confidence * 100)}%`
    : 'لم يتم التعرف بثقة كافية';

  const matchedModelRows = ranked
    .map((r) => modelByKey.get(`${r.season}:${r.model_id}`))
    .filter((x): x is VisionModelRow => Boolean(x));
  const signedUrls = await signModelDisplayImages(c, user.id, matchedModelRows);

  const latencyMs = Math.max(0, c.now().getTime() - startedMs);
  const logCandidates = ranked.slice(0, MAX_GARMENT_RESULTS).map((r) => ({
    season: r.season,
    model_id: r.model_id,
    code: r.model_code,
    confidence: r.confidence,
    reason: r.reason,
  }));

  const logId = await c.store.scanLogInsert({
    userId: user.id,
    userName: user.name,
    scanMode: 'garment',
    seasonScope: 'all',
    querySha256: img.sha256,
    status,
    topSeason: top ? top.season : null,
    topModelId: top ? top.model_id : null,
    topModelCode: top ? top.model_code : null,
    topConfidence: top ? top.confidence : null,
    candidates: logCandidates,
    extracted: queryProfile,
    provider: 'gemini',
    modelVersion: usedModel,
    latencyMs,
    errorCode: null,
    nowIso: c.now().toISOString(),
  });
  markScanOutcomeLogged(c.store, user.id, 'garment', meta.scanGroupId, c.now().getTime());

  return {
    ok: true,
    mode: 'garment',
    seasonsScope: ['summer', 'winter'],
    status,
    confident,
    wrongModeDetected: null,
    threshold: GARMENT_CONFIDENT_THRESHOLD,
    confidenceNote: 'درجة التطابق المعروضة تقدير بصري استرشادي للمراجعة وليست احتمالاً إحصائياً معايراً علمياً.',
    message,
    querySha256: img.sha256,
    extracted: queryProfile,
    matches: ranked,
    signedUrls,
    logId,
    provider: 'gemini',
    model: usedModel,
    latencyMs,
    preprocessing: meta.preprocessMeta ?? (meta.variants.length || meta.rois.length
      ? { applied: true, variantsCount: meta.variants.length, roisCount: meta.rois.length }
      : null),
  };
}

// ======================================================================
//  وضع 2: قراءة إذن القص أو التيكت (permit) + التحقق المتعدد + كشف التعارضات
// ======================================================================
const PERMIT_EXTRACT_PROMPT =
  'أنت مدقق بيانات أذون قص وتيكت ملابس في مصنع سيليو. ' +
  'تحقق أولاً من نوع الصورة: إذا كانت الصورة لقطعة ملابس كاملة (تيشيرت/بنطلون/ترنج/جاكيت بدون إذن قص أو تيكيت ورقي واضح للقراءة) فاجعل "image_kind": "garment_photo" و"readable": false واذكر ذلك في "unreadable_notes". ' +
  'عند تحليل إذن القص أو التيكت (وقد تُرفق نسخ محسّنة ومناطق نص مكبّرة): ميّز بدقة بين رقم الموديل (model_code) والكمية/العدد (quantities) والخامة (fabric) والموسم (season_hint) ولا تخلط الكمية برقم الموديل. ' +
  'لا تخمّن أو تخترع رقم موديل غير واضح أبداً: إذا تعذّر التأكد من رقم الموديل ضعه null وأضف "model_code" في uncertain_fields، وحدد أسماء المناطق غير الواضحة في uncertain_regions مع توضيح السبب في unreadable_notes. ' +
  'أعد JSON فقط بدون أي نص إضافي: ' +
  '{ "readable": boolean, "image_kind": "permit"|"garment_photo"|"other", "model_code": string|null, "model_code_candidates": string[], "product_type": string|null, ' +
  '"kind": "set"|"shirt"|"pants"|"other"|null, "fabric": string|null, "colors": string[], ' +
  '"quantities": [ { "color": string|null, "qty": number|null } ], "season_hint": "summer"|"winter"|null, ' +
  '"confidence": number (0..1), "uncertain_fields": string[], "uncertain_regions": string[], "unreadable_notes": string[] }';

const PERMIT_VERIFY_PROMPT =
  'أنت مدقق ثانٍ لقراءة الأرقام والنصوص في أذون القص وتيكت الملابس لمصنع سيليو. ' +
  'تُعرض أمامك صورة بمعالجة بديلة ومناطق مكبرة للنصوص والأرقام مع المسودة الأولية. أعد قراءة الأرقام والحروف بدقة من الصفر، وقارن بين رقم الموديل (model_code) والكميات (quantities) والخامة (fabric) والموسم (season_hint). ' +
  'إذا لم يتضح رقم الموديل لا تخترعه واجعله null وأضف "model_code" في uncertain_fields. اذكر أي اختلاف في disagreements. ' +
  'أعد JSON فقط بدون أي نص إضافي: ' +
  '{ "readable": boolean, "image_kind": "permit"|"garment_photo"|"other", "model_code": string|null, "model_code_candidates": string[], "product_type": string|null, ' +
  '"kind": "set"|"shirt"|"pants"|"other"|null, "fabric": string|null, "colors": string[], ' +
  '"quantities": [ { "color": string|null, "qty": number|null } ], "season_hint": "summer"|"winter"|null, ' +
  '"confidence": number (0..1), "uncertain_fields": string[], "uncertain_regions": string[], "unreadable_notes": string[], "disagreements": string[] }';

const PERMIT_REGION_MAP: Record<string, string> = {
  model_code: 'منطقة رقم الموديل (عادةً في رأس الإذن أو أعلى التيكت)',
  quantities: 'جدول الكميات والألوان (الأعداد أمام كل لون)',
  fabric: 'خانة نوع الخامة والقماش',
  season_hint: 'خانة الموسم (الصيفي / الشتوي) أو ترويسة الإذن',
  product_type: 'خانة نوع الموديل / وصف القطعة',
  kind: 'تصنيف القطعة (طقم / قطعة علوية / بنطلون)',
  colors: 'خانة أو جدول الألوان',
};

function normalizePermitCode(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const cleaned = String(raw)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .trim();
  if (!cleaned) return '';
  const low = normText(cleaned);
  if (/^(?:null|none|n\/a|na|unknown|undefined|—|-+|\?+|غير معروف|غير واضح|غير مقروء|غير محدد|مقطوع)$/.test(low)) {
    return '';
  }
  return cleaned;
}

function buildPermitUncertainRegions(
  uncertainFields: string[],
  rawRegions: unknown,
  readable: boolean,
  imageKind: string,
): { regions: string[]; guidance: string } {
  if (imageKind === 'garment_photo') {
    return {
      regions: ['كامل الصورة يظهر قطعة ملابس وليس وثيقة إذن قص أو تيكيت'],
      guidance: 'صوّر إذن القص الورقي أو تيكيت الموديل مباشرةً، أو انتقل إلى وضع «التعرف على قطعة ملابس».',
    };
  }
  const set = new Set<string>();
  if (Array.isArray(rawRegions)) {
    for (const r of rawRegions) {
      const t = String(r || '').trim().slice(0, 140);
      if (t) set.add(t);
    }
  }
  for (const f of uncertainFields) {
    const base = String(f || '').trim().replace(/\[\d+\].*$/, '').trim();
    const mapped = PERMIT_REGION_MAP[base] || PERMIT_REGION_MAP[f];
    if (mapped) set.add(mapped);
  }
  if (!readable && set.size === 0) {
    set.add('مناطق النصوص والأرقام الأساسية (رأس الإذن وجدول البيانات)');
  }
  const regions = [...set];
  const guidance = regions.length
    ? `يرجى إعادة تصوير الجزء التالي بإضاءة مباشرة ودون ظل أو ميلان: ${regions.join('، ')}.`
    : '';
  return { regions, guidance };
}

function reconcilePermitPasses(
  pass1: Record<string, unknown>,
  pass2: Record<string, unknown>,
): {
  merged: Record<string, unknown>;
  agreement: 'confirmed' | 'recovered' | 'conflict' | 'single';
  candidateCodes: string[];
  extraNotes: string[];
} {
  const c1 = normalizePermitCode(pass1.model_code);
  const c2 = normalizePermitCode(pass2.model_code ?? pass2.final_model_code);
  const n1 = normText(c1);
  const n2 = normText(c2);
  const candSet = new Set<string>([c1, c2].filter(Boolean));
  const extraNotes: string[] = [];
  const merged: Record<string, unknown> = { ...pass1 };

  for (const field of ['product_type', 'kind', 'fabric', 'season_hint'] as const) {
    if ((merged[field] == null || merged[field] === '') && pass2[field] != null && pass2[field] !== '') {
      merged[field] = pass2[field];
    }
  }
  if ((!Array.isArray(merged.colors) || !merged.colors.length) && Array.isArray(pass2.colors) && pass2.colors.length) {
    merged.colors = pass2.colors;
  }
  if ((!Array.isArray(merged.quantities) || !merged.quantities.length) && Array.isArray(pass2.quantities) && pass2.quantities.length) {
    merged.quantities = pass2.quantities;
  }

  const uSet = new Set<string>([
    ...(Array.isArray(pass1.uncertain_fields) ? pass1.uncertain_fields.map((x) => String(x || '').trim()).filter(Boolean) : []),
    ...(Array.isArray(pass2.uncertain_fields) ? pass2.uncertain_fields.map((x) => String(x || '').trim()).filter(Boolean) : []),
  ]);
  const rSet = new Set<string>([
    ...(Array.isArray(pass1.uncertain_regions) ? pass1.uncertain_regions.map((x) => String(x || '').trim()).filter(Boolean) : []),
    ...(Array.isArray(pass2.uncertain_regions) ? pass2.uncertain_regions.map((x) => String(x || '').trim()).filter(Boolean) : []),
  ]);
  const notesSet = new Set<string>([
    ...(Array.isArray(pass1.unreadable_notes) ? pass1.unreadable_notes.map((x) => String(x || '').trim()).filter(Boolean) : []),
    ...(Array.isArray(pass2.unreadable_notes) ? pass2.unreadable_notes.map((x) => String(x || '').trim()).filter(Boolean) : []),
    ...(Array.isArray(pass2.disagreements) ? pass2.disagreements.map((x) => String(x || '').trim()).filter(Boolean) : []),
  ]);

  let agreement: 'confirmed' | 'recovered' | 'conflict' | 'single' = 'single';
  const conf1 = clamp01(pass1.confidence ?? 0.5);
  const conf2 = clamp01(pass2.confidence ?? 0.5);

  if (n1 && n2 && n1 === n2) {
    agreement = 'confirmed';
    merged.model_code = c1;
    merged.readable = pass1.readable !== false || pass2.readable !== false;
    merged.confidence = Math.min(0.98, Math.max(conf1, conf2) + 0.04);
    uSet.delete('model_code');
  } else if (!n1 && n2) {
    agreement = 'recovered';
    merged.model_code = c2;
    merged.readable = pass2.readable !== false;
    merged.confidence = Math.min(0.92, Math.max(0.7, conf2));
    if (pass2.readable !== false) uSet.delete('model_code');
    extraNotes.push(`تم استخراج وتأكيد رقم الموديل (${c2}) عبر النسخة المحسّنة البديلة.`);
  } else if (n1 && !n2) {
    agreement = 'single';
    merged.model_code = c1;
    merged.confidence = Math.min(conf1, 0.78);
    if (pass2.readable === false) {
      extraNotes.push(`ظهرت قراءة (${c1}) في المراجعة الأولية ولم تتأكد بالكامل في النسخة البديلة — يرجى التحقق.`);
    }
  } else if (n1 && n2 && n1 !== n2) {
    agreement = 'conflict';
    merged.model_code = conf2 > conf1 + 0.12 ? c2 : c1;
    merged.confidence = Math.min(conf1, conf2, 0.55);
    uSet.add('model_code');
    rSet.add(PERMIT_REGION_MAP.model_code);
    const conflictNote = `اختلاف في قراءة رقم الموديل بين المعالجات (${c1} مقابل ${c2}) — لا يمكن الجزم دون مراجعة يدوية.`;
    extraNotes.push(conflictNote);
    notesSet.add(conflictNote);
  } else {
    merged.model_code = null;
    merged.confidence = Math.min(conf1, conf2, 0.45);
    uSet.add('model_code');
  }

  merged.uncertain_fields = [...uSet];
  merged.uncertain_regions = [...rSet];
  merged.unreadable_notes = [...notesSet];
  return { merged, agreement, candidateCodes: [...candSet], extraNotes };
}

function detectPermitConflicts(
  extracted: Record<string, unknown>,
  model: VisionModelRow,
): string[] {
  const conflicts: string[] = [];

  const exKind = inferKindBucket(extracted.kind, extracted.product_type);
  const dbKind = inferKindBucket(model.model_kind, model.model_type);
  if (exKind && dbKind && exKind !== 'other' && dbKind !== 'other' && exKind !== dbKind) {
    conflicts.push(
      `تعارض في نوع الموديل: المستخرج من الإذن (${String(extracted.product_type || extracted.kind)}) لا يطابق المسجّل في سيليو (${model.model_type || model.model_kind})`,
    );
  }

  const exFab = normText(extracted.fabric);
  const dbFab = normText(model.fabric);
  if (exFab && dbFab) {
    const exToks = tokenize(exFab);
    const dbToks = tokenize(dbFab);
    const overlap = exToks.some((t) => dbToks.includes(t) || dbFab.includes(t)) || dbToks.some((t) => exFab.includes(t));
    if (!overlap) {
      conflicts.push(
        `تعارض في الخامة: المستخرج من الإذن (${String(extracted.fabric)}) يختلف عن الخامة المسجّلة (${model.fabric})`,
      );
    }
  }

  return conflicts;
}

async function handleScanPermit(
  c: VisionCtx,
  user: VisionUserInfo,
  file: File,
  meta: ScanRequestMeta = defaultScanMeta(),
  preValidatedImg?: { bytes: Uint8Array; mime: ImageMime; ext: ImageExt; sha256: string },
): Promise<Record<string, unknown>> {
  const startedMs = c.now().getTime();
  const img = preValidatedImg ?? await validateAndReadImageFile(file);
  requireGeminiKey();

  const primaryFull = meta.variants[0] || null;
  const altFull = meta.variants[1] || (meta.variants[0] ? { ...img, role: 'original' as const, label: 'original' } : null);

  const pass1Parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (primaryFull) {
    pass1Parts.push({ text: `نسخة محسّنة الوضوح والتباين لإذن القص (${primaryFull.label || 'enhanced'}):` });
    pass1Parts.push({ inlineData: { mimeType: primaryFull.mime, data: bytesToBase64(primaryFull.bytes) } });
  } else {
    pass1Parts.push({ inlineData: { mimeType: img.mime, data: bytesToBase64(img.bytes) } });
  }
  for (let i = 0; i < meta.rois.length; i++) {
    const roi = meta.rois[i];
    pass1Parts.push({
      text: `منطقة مكبّرة مستقلة للنصوص والأرقام #${i + 1} (${roi.label || 'roi'}):`,
    });
    pass1Parts.push({ inlineData: { mimeType: roi.mime, data: bytesToBase64(roi.bytes) } });
  }
  pass1Parts.push({
    text: 'اقرأ صورة إذن القص أو التيكت (والأجزاء المكبرة المرفقة إن وجدت)، وميّز بدقة بين رقم الموديل والكميات والخامة والموسم دون اختراع أي رقم غير واضح، أو بيّن إن كانت الصورة لقطعة ملابس.',
  });

  let ext1Raw: Record<string, unknown>;
  let usedModel: string;
  const p1Budget = resolveStepBudgetMs(c, startedMs, 2000, meta.clientBudgetMs, meta.serverMaxBudgetMs);
  if (p1Budget === null) {
    const budgetErr = new HttpErr(
      'gemini_timeout',
      'انتهت الميزانية الزمنية الكلية للطلب قبل بدء قراءة إذن القص — أعد المحاولة',
      504,
      true,
    );
    if (!shouldSuppressTransientErrorLog(meta, budgetErr)) {
      await c.store.scanLogInsert({
        userId: user.id, userName: user.name, scanMode: 'permit', seasonScope: 'all',
        querySha256: img.sha256, status: 'error', topSeason: null, topModelId: null,
        topModelCode: null, topConfidence: null, candidates: [], extracted: {},
        provider: 'gemini', modelVersion: geminiModel(), latencyMs: Math.max(0, c.now().getTime() - startedMs),
        errorCode: budgetErr.code, nowIso: c.now().toISOString(),
      }).then(() => {
        markScanOutcomeLogged(c.store, user.id, 'permit', meta.scanGroupId, c.now().getTime());
      }).catch(() => {});
    }
    throw budgetErr;
  }
  try {
    const g = await callGeminiJson(c, pass1Parts, PERMIT_EXTRACT_PROMPT, p1Budget);
    ext1Raw = g.data;
    usedModel = g.model;
  } catch (e) {
    const he = mapDbErr(e);
    if (!shouldSuppressTransientErrorLog(meta, he)) {
      await c.store.scanLogInsert({
        userId: user.id, userName: user.name, scanMode: 'permit', seasonScope: 'all',
        querySha256: img.sha256, status: 'error', topSeason: null, topModelId: null,
        topModelCode: null, topConfidence: null, candidates: [], extracted: {},
        provider: 'gemini', modelVersion: geminiModel(), latencyMs: Math.max(0, c.now().getTime() - startedMs),
        errorCode: he.code, nowIso: c.now().toISOString(),
      }).then(() => {
        markScanOutcomeLogged(c.store, user.id, 'permit', meta.scanGroupId, c.now().getTime());
      }).catch(() => {});
    }
    throw he;
  }

  let extracted = stripDataUri(ext1Raw) as Record<string, unknown>;
  let imageKind = extracted.is_garment_photo === true ? 'garment_photo' : (normText(extracted.image_kind) || 'permit');
  let rawCode = normalizePermitCode(extracted.model_code);
  let conf1 = clamp01(extracted.confidence ?? (extracted.readable !== false && rawCode ? 0.85 : 0.35));
  let uFields1 = Array.isArray(extracted.uncertain_fields)
    ? extracted.uncertain_fields.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  const rawCands1 = Array.isArray(extracted.model_code_candidates)
    ? extracted.model_code_candidates.map(normalizePermitCode).filter(Boolean)
    : [];

  let verificationAgreement: 'confirmed' | 'recovered' | 'conflict' | 'single' = 'single';
  let passesExecuted = 1;
  let extraVerifyNotes: string[] = [];
  let candidateCodeList: string[] = rawCode ? [rawCode] : [];

  const pass2Budget = resolveStepBudgetMs(c, startedMs, 4500, meta.clientBudgetMs, meta.serverMaxBudgetMs);
  const hasAltImages = Boolean(altFull || meta.rois.length > 0);
  const needsSecondPass =
    imageKind !== 'garment_photo' &&
    hasAltImages &&
    pass2Budget !== null &&
    (!rawCode || uFields1.length > 0 || conf1 < 0.88 || rawCands1.length > 1 || extracted.readable === false);

  if (needsSecondPass && pass2Budget !== null) {
    const pass2Parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (altFull) {
      pass2Parts.push({ text: `معالجة بديلة لإذن القص (${altFull.label || 'alternate'}) لإعادة قراءة النصوص والأرقام:` });
      pass2Parts.push({ inlineData: { mimeType: altFull.mime, data: bytesToBase64(altFull.bytes) } });
    } else {
      pass2Parts.push({ text: 'الصورة الأصلية لإذن القص:' });
      pass2Parts.push({ inlineData: { mimeType: img.mime, data: bytesToBase64(img.bytes) } });
    }
    for (let i = 0; i < meta.rois.length; i++) {
      const roi = meta.rois[i];
      pass2Parts.push({ text: `منطقة مكبّرة #${i + 1} (${roi.label || 'roi'}) لقراءة الأرقام بدقة:` });
      pass2Parts.push({ inlineData: { mimeType: roi.mime, data: bytesToBase64(roi.bytes) } });
    }
    pass2Parts.push({
      text: `المسودة الأولية: model_code=${JSON.stringify(rawCode || null)}, product_type=${JSON.stringify(extracted.product_type ?? null)}, fabric=${JSON.stringify(extracted.fabric ?? null)}, quantities=${JSON.stringify(extracted.quantities ?? [])}. أعد القراءة وقارن النتائج بدقة في JSON.`,
    });

    try {
      const g2 = await callGeminiJson(c, pass2Parts, PERMIT_VERIFY_PROMPT, pass2Budget);
      passesExecuted = 2;
      const ext2 = stripDataUri(g2.data) as Record<string, unknown>;
      usedModel = g2.model;
      const kind2 = normText(ext2.image_kind);
      if (kind2 === 'garment_photo') {
        imageKind = 'garment_photo';
        extracted = { ...extracted, ...ext2, image_kind: 'garment_photo', readable: false };
      } else {
        const rec = reconcilePermitPasses(extracted, ext2);
        extracted = rec.merged;
        verificationAgreement = rec.agreement;
        candidateCodeList = rec.candidateCodes;
        extraVerifyNotes = rec.extraNotes;
        if (kind2) imageKind = kind2;
      }
    } catch {
      // استمرار بالتحليل الأول في حال فشل القراءة الثانية التكميلية
    }
  }

  if (imageKind === 'garment_photo') {
    const latencyMs = Math.max(0, c.now().getTime() - startedMs);
    const wrongMsg = 'يبدو أن هذه الصورة لقطعة ملابس وليست صورة إذن قص أو تيكيت — استخدم وضع «التعرف على قطعة ملابس» للحصول على مطابقة بصرية صحيحة.';
    const { regions, guidance } = buildPermitUncertainRegions([], extracted.uncertain_regions, false, 'garment_photo');
    const logId = await c.store.scanLogInsert({
      userId: user.id, userName: user.name, scanMode: 'permit', seasonScope: 'all',
      querySha256: img.sha256, status: 'uncertain', topSeason: null, topModelId: null,
      topModelCode: null, topConfidence: null, candidates: [],
      extracted: { ...extracted, image_kind: 'garment_photo' },
      provider: 'gemini', modelVersion: usedModel, latencyMs, errorCode: null,
      nowIso: c.now().toISOString(),
    });
    markScanOutcomeLogged(c.store, user.id, 'permit', meta.scanGroupId, c.now().getTime());
    return {
      ok: true,
      mode: 'permit',
      seasonsScope: ['summer', 'winter'],
      status: 'uncertain',
      confident: false,
      wrongModeDetected: 'garment_in_permit_mode',
      hasConflict: false,
      ambiguousMultiSeason: false,
      message: wrongMsg,
      querySha256: img.sha256,
      extracted: {
        readable: false,
        image_kind: 'garment_photo',
        model_code: null,
        product_type: null,
        kind: null,
        fabric: null,
        colors: [],
        quantities: [],
        season_hint: null,
        confidence: clamp01(extracted.confidence ?? 0.2),
      },
      uncertainFields: ['readable'],
      uncertainRegions: regions,
      retakeGuidance: guidance,
      unreadableNotes: Array.isArray(extracted.unreadable_notes)
        ? extracted.unreadable_notes.map((x) => String(x || '').trim()).filter(Boolean)
        : [wrongMsg],
      verification: { passes: passesExecuted, agreement: 'single', candidateCodes: [], notes: [] },
      preprocessing: meta.preprocessMeta ?? (meta.variants.length || meta.rois.length
      ? { applied: true, variantsCount: meta.variants.length, roisCount: meta.rois.length }
      : null),
      matches: [],
      signedUrls: {},
      logId,
      provider: 'gemini',
      model: usedModel,
      latencyMs,
    };
  }

  const rawCodeFinal = normalizePermitCode(extracted.model_code);
  const readable = extracted.readable !== false;
  const normCode = normText(rawCodeFinal);
  const baseConf = clamp01(extracted.confidence ?? (readable && normCode ? 0.85 : 0.35));

  const uFieldSet = new Set<string>(
    Array.isArray(extracted.uncertain_fields)
      ? extracted.uncertain_fields.map((x) => String(x || '').trim()).filter(Boolean)
      : [],
  );
  if (!normCode) {
    uFieldSet.add('model_code');
  }
  const uncertainFields = [...uFieldSet];

  const unreadableNotes = [
    ...(Array.isArray(extracted.unreadable_notes)
      ? extracted.unreadable_notes.map((x) => String(x || '').trim()).filter(Boolean)
      : []),
    ...extraVerifyNotes,
  ].filter((v, idx, arr) => arr.indexOf(v) === idx);

  const { regions: uncertainRegions, guidance: retakeGuidance } = buildPermitUncertainRegions(
    uncertainFields,
    extracted.uncertain_regions,
    readable,
    imageKind,
  );

  // البحث عبر جميع المواسم (summer + winter) في قاعدة سيليو مباشرة بجمع كل الصفحات
  const allModels = await loadAllModels(c, user.id, '', null);
  const matchedRows: Array<{
    model: VisionModelRow;
    matchType: 'exact_code' | 'partial_code' | 'attribute';
    confidence: number;
    conflicts: string[];
    reason: string;
  }> = [];

  for (const m of allModels) {
    const mCode = normText(m.model_code);
    let matchType: 'exact_code' | 'partial_code' | 'attribute' | null = null;
    let conf = 0;
    let reason = '';

    if (normCode && mCode === normCode) {
      matchType = 'exact_code';
      conf = Math.min(0.98, Math.max(0.75, baseConf));
      reason = `تطابق حرفي لرقم الموديل (${m.model_code})`;
    } else if (normCode && normCode.length >= 2 && mCode.length >= 2 && (mCode.includes(normCode) || normCode.includes(mCode))) {
      matchType = 'partial_code';
      conf = Math.min(0.68, baseConf * 0.72);
      reason = `تطابق جزئي لرقم الموديل (${m.model_code})`;
    }

    if (!matchType) continue;

    const conflicts = detectPermitConflicts(extracted, m);
    if (conflicts.length > 0) {
      // عدم الاعتماد على رقم مستخرج وحده عند وجود تعارض واضح في البيانات
      conf = Math.min(conf, 0.42);
      reason = `${reason} — لكن يوجد تعارض واضح في البيانات`;
    } else if (extracted.season_hint && extracted.season_hint === m.season) {
      conf = Math.min(0.99, conf + 0.03);
    }

    matchedRows.push({ model: m, matchType, confidence: clamp01(conf), conflicts, reason });
  }

  matchedRows.sort((a, b) => b.confidence - a.confidence);

  // إذا وُجد أكثر من موديل مطابق لنفس الكود في الموسمين دون ترجيح كافٍ، ننبّه المستخدم ولا نجزم
  const ambiguousMultiSeason =
    matchedRows.length >= 2 &&
    matchedRows[0].matchType === 'exact_code' &&
    matchedRows[1].matchType === 'exact_code' &&
    matchedRows[0].model.season !== matchedRows[1].model.season &&
    Math.abs(matchedRows[0].confidence - matchedRows[1].confidence) < 0.025;

  const top = matchedRows[0] || null;
  const hasTopConflict = Boolean(top && top.conflicts.length > 0);
  const hasReadingConflict = verificationAgreement === 'conflict';
  const confident = Boolean(
    readable &&
    !hasReadingConflict &&
    !uFieldSet.has('model_code') &&
    top &&
    !hasTopConflict &&
    !ambiguousMultiSeason &&
    top.matchType === 'exact_code' &&
    top.confidence >= PERMIT_CONFIDENT_THRESHOLD,
  );

  const status: 'matched' | 'uncertain' | 'no_match' = confident
    ? 'matched'
    : matchedRows.length > 0 || !readable || hasReadingConflict
      ? 'uncertain'
      : 'no_match';

  const message = !readable
    ? (retakeGuidance
        ? `تعذّر وضوح إذن القص بالكامل — ${retakeGuidance}`
        : 'الصورة غير واضحة بما يكفي لقراءة إذن القص — يرجى إعادة التصوير بوضوح')
    : hasReadingConflict
      ? 'تضاربت قراءة رقم الموديل بين نسخ المعالجة — يرجى تصوير رأس الإذن بشكل أوضح'
      : hasTopConflict
        ? 'تم العثور على رقم الموديل لكن يوجد تعارض واضح في البيانات — لا يمكن الاعتماد على الرقم وحده، يرجى المراجعة'
        : ambiguousMultiSeason
          ? 'رقم الموديل موجود في أكثر من موسم — يرجى اختيار الموسم المطابق يدوياً'
          : confident
            ? `تمت قراءة الإذن ومطابقة الموديل ${top!.model.model_code} (${top!.model.season === 'winter' ? 'الشتوي' : 'الصيفي'})`
            : retakeGuidance && !normCode
              ? `تعذّر استخراج رقم الموديل بوضوح — ${retakeGuidance}`
              : 'لم يتم التعرف بثقة كافية على موديل مطابق في قاعدة سيليو';

  const signedUrls = await signModelDisplayImages(
    c,
    user.id,
    matchedRows.slice(0, 5).map((r) => r.model),
  );

  const matchesOut = matchedRows.slice(0, 5).map((r) => ({
    season: r.model.season,
    model_id: r.model.model_id,
    model_code: r.model.model_code,
    model_type: r.model.model_type,
    model_kind: r.model.model_kind,
    fabric: r.model.fabric,
    done: r.model.done,
    matchType: r.matchType,
    confidence: r.confidence,
    conflicts: r.conflicts,
    reason: r.reason,
    images: {
      main: r.model.img_main,
      top: r.model.img_top,
      bottom: r.model.img_bottom,
      permit: r.model.permit_main,
    },
  }));

  const latencyMs = Math.max(0, c.now().getTime() - startedMs);
  const logId = await c.store.scanLogInsert({
    userId: user.id,
    userName: user.name,
    scanMode: 'permit',
    seasonScope: 'all',
    querySha256: img.sha256,
    status,
    topSeason: top ? top.model.season : null,
    topModelId: top ? top.model.model_id : null,
    topModelCode: top ? top.model.model_code : null,
    topConfidence: top ? top.confidence : null,
    candidates: matchesOut.map((x) => ({
      season: x.season,
      model_id: x.model_id,
      code: x.model_code,
      confidence: x.confidence,
      conflicts: x.conflicts,
    })),
    extracted,
    provider: 'gemini',
    modelVersion: usedModel,
    latencyMs,
    errorCode: null,
    nowIso: c.now().toISOString(),
  });
  markScanOutcomeLogged(c.store, user.id, 'permit', meta.scanGroupId, c.now().getTime());

  return {
    ok: true,
    mode: 'permit',
    seasonsScope: ['summer', 'winter'],
    status,
    confident,
    wrongModeDetected: null,
    hasConflict: hasTopConflict || hasReadingConflict,
    ambiguousMultiSeason,
    message,
    querySha256: img.sha256,
    extracted: {
      readable,
      image_kind: imageKind,
      model_code: rawCodeFinal || null,
      product_type: extracted.product_type ?? null,
      kind: extracted.kind ?? null,
      fabric: extracted.fabric ?? null,
      colors: Array.isArray(extracted.colors) ? extracted.colors : [],
      quantities: Array.isArray(extracted.quantities) ? extracted.quantities : [],
      season_hint: extracted.season_hint ?? null,
      confidence: baseConf,
    },
    uncertainFields,
    uncertainRegions,
    retakeGuidance,
    unreadableNotes,
    verification: {
      passes: passesExecuted,
      agreement: verificationAgreement,
      candidateCodes: candidateCodeList,
      variantsUsed: meta.variants.length + (meta.variants.length === 0 ? 1 : 0),
      regionsAnalyzed: meta.rois.length,
    },
    preprocessing: meta.preprocessMeta ?? (meta.variants.length || meta.rois.length
      ? { applied: true, variantsCount: meta.variants.length, roisCount: meta.rois.length }
      : null),
    matches: matchesOut,
    signedUrls,
    logId,
    provider: 'gemini',
    model: usedModel,
    latencyMs,
  };
}

// ======================================================================
//  منع تكرار النتائج أو سجلات الفحص عند إعادة المحاولة أو التزامن
//  حد تقني موثّق (Medium-3): الكاش يعمل داخل ذاكرة عامل التشغيل الواحد فقط
//  (single_isolate_memory) ولا يوفّر حماية شاملة بين عمّال Edge متعددين
//  دون عمود/فهرس فريد في قاعدة البيانات (SQL خارج نطاق التعديل الحالي).
// ======================================================================
interface ScanDedupEntry {
  expiresAt: number;
  result: Record<string, unknown>;
}
interface StoreScanCache {
  inFlight: Map<string, Promise<Record<string, unknown>>>;
  completed: Map<string, ScanDedupEntry>;
  loggedOutcomes: Map<string, number>;
}
const scanCacheByStore = new WeakMap<VisionStore, StoreScanCache>();

function getStoreScanCache(store: VisionStore): StoreScanCache {
  let entry = scanCacheByStore.get(store);
  if (!entry) {
    entry = { inFlight: new Map(), completed: new Map(), loggedOutcomes: new Map() };
    scanCacheByStore.set(store, entry);
  }
  return entry;
}

function markScanOutcomeLogged(
  store: VisionStore,
  userId: string,
  scanMode: 'garment' | 'permit',
  scanGroupId: string | null,
  nowMs: number,
): void {
  if (!scanGroupId) return;
  const cache = getStoreScanCache(store);
  for (const [k, exp] of cache.loggedOutcomes.entries()) {
    if (exp <= nowMs) cache.loggedOutcomes.delete(k);
  }
  if (cache.loggedOutcomes.size > 200) {
    const firstKey = cache.loggedOutcomes.keys().next().value;
    if (firstKey) cache.loggedOutcomes.delete(firstKey);
  }
  cache.loggedOutcomes.set(`${userId}:${scanMode}:${scanGroupId}`, nowMs + SCAN_DEDUP_TTL_MS);
}

function hasScanOutcomeLogged(
  store: VisionStore,
  userId: string,
  scanMode: 'garment' | 'permit',
  scanGroupId: string,
  nowMs: number,
): boolean {
  const cache = getStoreScanCache(store);
  const exp = cache.loggedOutcomes.get(`${userId}:${scanMode}:${scanGroupId}`);
  if (exp != null && exp > nowMs) return true;
  if (exp != null) cache.loggedOutcomes.delete(`${userId}:${scanMode}:${scanGroupId}`);
  const action = scanMode === 'permit' ? 'scan-permit' : 'scan-garment';
  const prefix = `${userId}:${action}:${scanGroupId}:`;
  for (const [k, v] of cache.completed.entries()) {
    if (v.expiresAt > nowMs && k.startsWith(prefix)) return true;
  }
  return false;
}

async function executeWithScanDedup(
  c: VisionCtx,
  userId: string,
  action: 'scan-garment' | 'scan-permit',
  meta: ScanRequestMeta,
  querySha256: string,
  runner: () => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  if (!meta.scanGroupId) {
    return await runner();
  }
  const cache = getStoreScanCache(c.store);
  const nowMs = c.now().getTime();
  for (const [k, v] of cache.completed.entries()) {
    if (v.expiresAt <= nowMs) cache.completed.delete(k);
  }
  if (cache.completed.size > 100) {
    const firstKey = cache.completed.keys().next().value;
    if (firstKey) cache.completed.delete(firstKey);
  }

  const key = `${userId}:${action}:${meta.scanGroupId}:${querySha256}`;
  const done = cache.completed.get(key);
  if (done && done.expiresAt > nowMs) {
    return { ...done.result, deduped: true };
  }
  const active = cache.inFlight.get(key);
  if (active) {
    if (meta.attempt <= 1) {
      // طلب متزامن أو نقرة مكررة لنفس المحاولة الأولى: يتشارك النتيجة أو الفشل دون استدعاء Gemini مرتين
      const res = await active;
      return { ...res, deduped: true, dedupScope: 'single_isolate_memory' };
    }
    // إعادة محاولة وصلت بينما الأولى لا تزال قيد التنفيذ داخل نفس الـ Isolate:
    // إذا نجحت الأولى نستفيد من نتيجتها فورًا، وإذا فشلت تكمل هذه المحاولة تنفيذها المستقل
    const settled = await active.catch(() => null);
    if (settled) {
      return { ...settled, deduped: true, dedupScope: 'single_isolate_memory' };
    }
  }

  const p = (async () => {
    const res = await runner();
    cache.completed.set(key, {
      expiresAt: c.now().getTime() + SCAN_DEDUP_TTL_MS,
      result: res,
    });
    return res;
  })();
  cache.inFlight.set(key, p);
  try {
    return await p;
  } finally {
    if (cache.inFlight.get(key) === p) {
      cache.inFlight.delete(key);
    }
  }
}

async function parseScanRequestMeta(fd: FormData): Promise<ScanRequestMeta> {
  const scanGroupRaw = String(fd.get('scan_group_id') || '').trim();
  if (scanGroupRaw && !/^[A-Za-z0-9_-]{8,64}$/.test(scanGroupRaw)) {
    throw new HttpErr('invalid_argument', 'معرّف مجموعة الفحص غير صالح', 400);
  }

  const attemptRaw = fd.get('attempt') != null ? Number(fd.get('attempt')) : 1;
  const maxAttemptsRaw = fd.get('max_attempts') != null ? Number(fd.get('max_attempts')) : 1;
  const attempt = Number.isInteger(attemptRaw) && attemptRaw >= 1 && attemptRaw <= 5 ? attemptRaw : 1;
  const maxAttempts = Number.isInteger(maxAttemptsRaw) && maxAttemptsRaw >= 1 && maxAttemptsRaw <= 5 ? maxAttemptsRaw : 1;

  const finalRaw = fd.get('final_attempt');
  const fStr = finalRaw !== null ? String(finalRaw).trim().toLowerCase() : '';
  const clientMarkedFinal = fStr === '1' || fStr === 'true';
  // لا يُسمح للعميل بتجاوز تسجيل المحاولة الأخيرة عبر تمرير final_attempt='0' عندما تكون attempt >= maxAttempts
  const finalAttempt = attempt >= maxAttempts || clientMarkedFinal;

  const budgetRaw = fd.get('client_budget_ms');
  let clientBudgetMs: number | null = null;
  if (budgetRaw !== null && String(budgetRaw).trim() !== '') {
    const parsedBudget = Number(budgetRaw);
    if (Number.isFinite(parsedBudget) && parsedBudget >= 0) {
      clientBudgetMs = Math.min(DEFAULT_REQUEST_BUDGET_MS, Math.floor(parsedBudget));
    }
  }

  let preprocessMeta: Record<string, unknown> | null = null;
  const ppRaw = fd.get('preprocess_meta');
  if (typeof ppRaw === 'string' && ppRaw.trim()) {
    if (ppRaw.length > 4096) {
      throw new HttpErr('invalid_argument', 'بيانات وصف التحسين كبيرة جداً', 400);
    }
    try {
      const parsed = JSON.parse(ppRaw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        preprocessMeta = stripDataUri(parsed) as Record<string, unknown>;
      }
    } catch {
      throw new HttpErr('invalid_argument', 'صيغة preprocess_meta غير صالحة', 400);
    }
  }

  const variants: ValidatedScanImage[] = [];
  for (let i = 0; i < MAX_VARIANT_IMAGES; i++) {
    const vf = fd.get(`variant_${i}`);
    if (vf instanceof File && vf.size > 0) {
      const vImg = await validateAndReadImageFile(vf);
      const label = String(fd.get(`variant_${i}_label`) || `variant_${i}`).trim().slice(0, 80);
      variants.push({ ...vImg, role: 'variant', label });
    }
  }

  const rois: ValidatedScanImage[] = [];
  for (let i = 0; i < MAX_ROI_IMAGES; i++) {
    const rf = fd.get(`roi_${i}`);
    if (rf instanceof File && rf.size > 0) {
      const rImg = await validateAndReadImageFile(rf);
      const label = String(fd.get(`roi_${i}_label`) || `roi_${i}`).trim().slice(0, 80);
      rois.push({ ...rImg, role: 'roi', label });
    }
  }

  return {
    scanGroupId: scanGroupRaw || null,
    attempt,
    maxAttempts,
    finalAttempt,
    clientBudgetMs,
    variants,
    rois,
    preprocessMeta,
  };
}

// ======================================================================
//  معالجات HTTP (Multipart و JSON)
// ======================================================================
async function handleMultipart(req: Request, c: VisionCtx): Promise<Response> {
  const { user } = await requireVisionAuth(req, c);
  const ct = String(req.headers.get('content-type') || '');
  const raw = await readLimitedBody(req, MAX_MULTIPART_BYTES);
  let fd: FormData;
  try {
    fd = await new Request('http://local/vision', {
      method: 'POST',
      headers: { 'content-type': ct },
      body: raw as unknown as BodyInit,
    }).formData();
  } catch {
    throw new HttpErr('bad_request', 'صيغة multipart/form-data غير صالحة', 400);
  }

  const action = String(fd.get('action') || '').trim();
  const file = fd.get('file');
  if (!(file instanceof File)) {
    throw new HttpErr('invalid_argument', 'حقل الصورة (file) مطلوب', 400);
  }

  if (action !== 'scan-garment' && action !== 'scan-permit') {
    throw new HttpErr('unknown_action', 'إجراء غير معروف', 400);
  }

  const originalImg = await validateAndReadImageFile(file);
  const meta = await parseScanRequestMeta(fd);

  const result = await executeWithScanDedup(c, user.id, action, meta, originalImg.sha256, () =>
    action === 'scan-garment'
      ? handleScanGarment(c, user, file, meta, originalImg)
      : handleScanPermit(c, user, file, meta, originalImg),
  );
  return json(result, 200, req);
}

async function handleJson(req: Request, c: VisionCtx): Promise<Response> {
  const { user } = await requireVisionAuth(req, c);
  const raw = await readLimitedBody(req, MAX_JSON_BYTES);
  let b: Record<string, unknown>;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(raw) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad');
    b = parsed as Record<string, unknown>;
  } catch {
    throw new HttpErr('bad_request', 'جسم JSON غير صالح', 400);
  }

  const action = String(b.action || '').trim();

  switch (action) {
    case 'status': {
      const mv = geminiModel();
      const catalog = await loadAllCatalogCandidates(c, user.id, mv, null).catch((e) => {
        throw mapDbErr(e);
      });
      const pending = catalog.filter((r) => r.needs_index).length;
      const summer = catalog.filter((r) => r.season === 'summer').length;
      const winter = catalog.filter((r) => r.season === 'winter').length;
      const geminiConfigured = Boolean(env('GEMINI_API_KEY').trim());
      // تغطية الكتالوج: موديلات بلا صور، وصور بوصف تصميم ضعيف أو ناقص
      const modelsAll = await c.store.modelsSearch(user.id, null, null, 1000).catch(() => []);
      const coverMap = new Map<string, { season: 'summer' | 'winter'; code: string; slots: number }>();
      for (const m of modelsAll) {
        coverMap.set(`${m.season}:${m.model_id}`, { season: m.season, code: m.model_code, slots: 0 });
      }
      for (const r of catalog) {
        const e = coverMap.get(`${r.season}:${r.model_id}`);
        if (e) e.slots += 1;
      }
      const withoutImages = Array.from(coverMap.values())
        .filter((e) => e.slots === 0)
        .map((e) => ({ season: e.season, code: e.code }))
        .slice(0, 100);
      const weakImages = catalog.filter(
        (r) =>
          !r.needs_index &&
          (!r.visual_profile || JSON.stringify(r.visual_profile).length < 160),
      ).length;
      return json(
        {
          ok: true,
          ready: geminiConfigured,
          gemini_configured: geminiConfigured,
          provider: 'gemini',
          model: mv,
          seasonsScope: ['summer', 'winter'],
          isAdmin: user.role === 'a',
          catalog: {
            totalSlots: catalog.length,
            indexedSlots: catalog.length - pending,
            pendingSlots: pending,
            seasons: { summer, winter },
          },
          coverage: {
            modelsTotal: coverMap.size,
            modelsWithImages: Array.from(coverMap.values()).filter((e) => e.slots > 0).length,
            modelsWithoutImages: withoutImages,
            modelsWithoutImagesCount: Array.from(coverMap.values()).filter((e) => e.slots === 0).length,
            weakImages,
          },
        },
        200,
        req,
      );
    }

    case 'scan-stored': {
      const storedPath = String(b.path ?? b.storagePath ?? '').trim();
      if (!storedPath) {
        throw new HttpErr('invalid_argument', 'مسار الصورة المحفوظة (path) مطلوب', 400);
      }
      const scanKind = String(b.scanMode ?? b.mode ?? 'garment').trim().toLowerCase() === 'permit' ? 'scan-permit' : 'scan-garment';
      const seasonRaw = b.season != null && String(b.season).trim() !== '' ? String(b.season).trim() : null;
      if (seasonRaw !== null && seasonRaw !== 'summer' && seasonRaw !== 'winter') {
        throw new HttpErr('invalid_argument', 'الموسم غير صالح', 400);
      }
      const resolved = await c.store.resolveVisionImagePaths(user.id, [storedPath], seasonRaw).catch((e) => {
        throw mapDbErr(e);
      });
      const row = resolved[0];
      if (!row || !row.authorized || !row.physical_path) {
        throw new HttpErr('forbidden', 'غير مصرّح بالوصول إلى مسار الصورة المحفوظة أو المسار غير صالح', 403);
      }
      const bytes = await c.store.storageDownload(row.physical_path);
      if (!bytes || !bytes.byteLength) {
        throw new HttpErr('not_found', 'تعذّر العثور على ملف الصورة المحفوظة في التخزين', 404);
      }
      if (bytes.byteLength > MAX_IMAGE_BYTES) {
        throw new HttpErr('payload_too_large', 'حجم الصورة المحفوظة يتجاوز الحد الأقصى المسموح (5 MiB)', 413);
      }
      const detected = detectStrictImageFormat(bytes);
      if (!detected) {
        throw new HttpErr('unsupported_media_type', 'نوع الصورة المحفوظة غير مدعوم (JPEG/PNG/WebP فقط)', 415);
      }
      const sha256 = await sha256Hex(bytes);
      const pseudoFile = new File([bytes as BlobPart], 'stored.' + detected.ext, { type: detected.mime });
      const meta: ScanRequestMeta = {
        scanGroupId: typeof b.scanGroupId === 'string' && b.scanGroupId.trim() ? b.scanGroupId.trim().slice(0, 80) : null,
        attempt: 1,
        maxAttempts: 1,
        finalAttempt: true,
        clientBudgetMs: STORED_SCAN_REQUEST_BUDGET_MS,
        serverMaxBudgetMs: STORED_SCAN_REQUEST_BUDGET_MS,
        variants: [],
        rois: [],
        preprocessMeta: { source: 'stored_storage_path', logicalPath: row.logical_path },
      };
      const originalImg = { bytes, mime: detected.mime, ext: detected.ext, sha256 };
      const result = await executeWithScanDedup(c, user.id, scanKind, meta, sha256, () =>
        scanKind === 'scan-garment'
          ? handleScanGarment(c, user, pseudoFile, meta, originalImg)
          : handleScanPermit(c, user, pseudoFile, meta, originalImg),
      );
      return json(result, 200, req);
    }

    case 'sync-index': {
      return json(await handleSyncIndex(c, user, b), 200, req);
    }

    case 'resolve-image-urls': {
      const rawPaths = Array.isArray(b.paths) ? b.paths : typeof b.path === 'string' ? [b.path] : [];
      if (!rawPaths.length || rawPaths.length > 60) {
        throw new HttpErr('invalid_argument', 'قائمة المسارات مطلوبة (1 إلى 60 مساراً)', 400);
      }
      const paths = rawPaths.map((x) => String(x || '').trim());
      const seasonRaw = b.season != null && String(b.season).trim() !== '' ? String(b.season).trim() : null;
      if (seasonRaw !== null && seasonRaw !== 'summer' && seasonRaw !== 'winter') {
        throw new HttpErr('invalid_argument', 'الموسم غير صالح', 400);
      }

      const rows = await c.store.resolveVisionImagePaths(user.id, paths, seasonRaw).catch((e) => {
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
        const signed = await c.store.storageSignRead(row.physical_path, SIGNED_READ_TTL_SECONDS);
        if (!signed) {
          missing[row.logical_path] = row.linked ? 'dangling_link' : 'not_found';
          continue;
        }
        urls[row.logical_path] = { signedUrl: signed, expiresIn: SIGNED_READ_TTL_SECONDS };
      }

      return json({ ok: true, urls, denied, missing, ttl: SIGNED_READ_TTL_SECONDS }, 200, req);
    }

    case 'history': {
      const limit = Math.max(1, Math.min(100, Math.floor(Number(b.limit) || 25)));
      const mineOnly = Boolean(b.mineOnly);
      const logs = await c.store.scanLogsList(user.id, user.role === 'a' && !mineOnly, limit, mineOnly).catch((e) => {
        throw mapDbErr(e);
      });
      return json({ ok: true, logs }, 200, req);
    }

    case 'delete-history-item': {
      if (b.confirm !== true) {
        throw new HttpErr('confirmation_required', 'يجب تأكيد حذف السجل قبل التنفيذ', 400);
      }
      const logId = String(b.id ?? b.logId ?? '').trim();
      if (!logId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(logId)) {
        throw new HttpErr('invalid_argument', 'معرّف سجل الفحص غير صالح (يجب أن يكون UUID صحيحاً)', 400);
      }
      if (!c.store.scanLogDelete) {
        throw new HttpErr('internal', 'خدمة حذف السجل غير مهيأة', 500);
      }
      const res = await c.store.scanLogDelete(user.id, user.role === 'a', logId).catch((e) => {
        throw mapDbErr(e);
      });
      if (res.forbidden) {
        throw new HttpErr('forbidden', 'ليست لديك صلاحية لحذف سجل فحص يخص مستخدماً آخر', 403);
      }
      if (!res.deleted) {
        throw new HttpErr('not_found', 'سجل الفحص المطلوب غير موجود', 404);
      }
      return json({ ok: true, deletedId: logId, deletedCount: 1 }, 200, req);
    }

    case 'clear-history': {
      if (b.confirm !== true) {
        throw new HttpErr('confirmation_required', 'يجب تأكيد مسح السجل بالكامل قبل التنفيذ', 400);
      }
      const scopeRaw = b.scope != null ? String(b.scope).trim() : b.allUsers === true ? 'all' : 'mine';
      if (scopeRaw !== 'mine' && scopeRaw !== 'all') {
        throw new HttpErr('invalid_argument', 'نطاق مسح السجل غير صالح', 400);
      }
      const targetUserId =
        b.targetUserId != null && String(b.targetUserId).trim() !== '' ? String(b.targetUserId).trim() : null;
      if (targetUserId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetUserId)) {
        throw new HttpErr('invalid_argument', 'معرّف المستخدم المستهدف غير صالح (يجب أن يكون UUID صحيحاً)', 400);
      }
      const isAdmin = user.role === 'a';
      if ((scopeRaw === 'all' || (targetUserId !== null && targetUserId !== user.id)) && !isAdmin) {
        throw new HttpErr('forbidden', 'مسح سجلات المستخدمين الآخرين متاح لمدير النظام فقط', 403);
      }
      if (!c.store.scanLogsClear) {
        throw new HttpErr('internal', 'خدمة مسح السجل غير مهيأة', 500);
      }
      const res = await c.store.scanLogsClear(user.id, isAdmin, scopeRaw, targetUserId).catch((e) => {
        throw mapDbErr(e);
      });
      return json({ ok: true, scope: scopeRaw, deletedCount: res.deletedCount }, 200, req);
    }

    case 'record-scan-failure': {
      // تسجيل الفشل النهائي دون استدعاء Gemini عند إيقاف إعادة المحاولة بسبب نفاد السقف الزمني الكلي (75s)
      const scanGroupId = String(b.scan_group_id ?? b.scanGroupId ?? '').trim();
      if (!scanGroupId || !/^[A-Za-z0-9_-]{8,64}$/.test(scanGroupId)) {
        throw new HttpErr('invalid_argument', 'معرّف مجموعة الفحص غير صالح', 400);
      }
      const modeRaw = String(b.mode ?? '').trim();
      if (modeRaw !== 'garment' && modeRaw !== 'permit') {
        throw new HttpErr('invalid_argument', 'وضع الفحص غير صالح', 400);
      }
      const ALLOWED_FAILURE_CODES = new Set([
        'gemini_timeout',
        'gemini_rate_limited',
        'gemini_unavailable',
        'storage_timeout',
        'storage_unavailable',
        'storage_rate_limited',
        'storage_error',
        'network',
        'scan_budget_exhausted',
      ]);
      const rawErrCode = String(b.error_code ?? b.errorCode ?? 'scan_budget_exhausted').trim();
      const errorCode = ALLOWED_FAILURE_CODES.has(rawErrCode) ? rawErrCode : 'scan_budget_exhausted';
      const latencyRaw = Number(b.latency_ms ?? b.latencyMs ?? 0);
      const latencyMs = Number.isFinite(latencyRaw) ? Math.max(0, Math.min(300_000, Math.floor(latencyRaw))) : 0;
      const shaRaw = b.query_sha256 != null ? String(b.query_sha256).trim().toLowerCase() : '';
      const querySha256 = /^[0-9a-f]{64}$/.test(shaRaw) ? shaRaw : null;

      const nowMs = c.now().getTime();
      if (hasScanOutcomeLogged(c.store, user.id, modeRaw, scanGroupId, nowMs)) {
        return json({ ok: true, logged: false, deduped: true, dedupScope: 'single_isolate_memory' }, 200, req);
      }

      const logId = await c.store.scanLogInsert({
        userId: user.id,
        userName: user.name,
        scanMode: modeRaw,
        seasonScope: 'all',
        querySha256,
        status: 'error',
        topSeason: null,
        topModelId: null,
        topModelCode: null,
        topConfidence: null,
        candidates: [],
        extracted: {},
        provider: 'gemini',
        modelVersion: geminiModel(),
        latencyMs,
        errorCode,
        nowIso: c.now().toISOString(),
      }).catch((e) => {
        throw mapDbErr(e);
      });
      markScanOutcomeLogged(c.store, user.id, modeRaw, scanGroupId, nowMs);
      return json({ ok: true, logged: true, logId, dedupScope: 'single_isolate_memory' }, 200, req);
    }

    default:
      throw new HttpErr('unknown_action', 'إجراء غير معروف', 400);
  }
}

// ======================================================================
//  الموجّه الرئيسي
// ======================================================================
export async function handle(req: Request, c: VisionCtx): Promise<Response> {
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
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed', message: 'POST only' }, 405, req);
  }
  if (reqOrigin && !matchOrigin(reqOrigin)) {
    return new Response(
      JSON.stringify({ error: 'bad_origin', message: 'عنوان الموقع غير مضاف في APP_ORIGINS' }),
      { status: 403, headers: { 'Content-Type': 'application/json', Vary: 'Origin' } },
    );
  }

  try {
    const ct = String(req.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('multipart/form-data')) {
      return await handleMultipart(req, c);
    }
    return await handleJson(req, c);
  } catch (e) {
    const he = mapDbErr(e);
    return json({ error: he.code, message: he.message, retryable: isRetryableScanHttpError(he) }, he.status, req);
  }
}

if (env('SILIO_TEST') !== '1') {
  const store = supabaseStore();
  Deno.serve((req) => handle(req, { store, fetchFn: fetch, now: () => new Date() }));
}
