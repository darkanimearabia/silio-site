// Supabase Edge Function: drive-archive (تخزين Supabase Storage)
// النسخ الاحتياطي المتدفق (ZIP + TUS Resumable) + الاستعادة عبر Range + التصدير Excel + الجدولة لأرشيف سيليو.
// تعمل حصراً على الخادم بمفتاح SUPABASE_SERVICE_ROLE_KEY لقراءة/كتابة Bucket الخاص «archive-backups».
//
// ملاحظة النشر (تُراجع عند النشر الإنتاجي فقط):
//   • كل طلبات POST تتحقق هنا من هوية المدير الفعّال (JWT + users.role = 'a' + !off) عدا cron-tick (x-cron-secret).
//   • مسار GET /download-zip يتحقق من رمز تنزيل أحادي الاستخدام وموقوت في قاعدة البيانات، ولذلك يُنصح بإبقاء --no-verify-jwt عند النشر.
//
// الأسرار المطلوبة: APP_ORIGINS (روابط الموقع المصرح بها مفصولة بفواصل)، CRON_SECRET (اختياري للجدولة)
// يحقنها Supabase تلقائياً: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import {
  DRIVE_CHUNK_ALIGN,
  crc32,
  crc32Hex,
  deflateRaw,
  b64Encode,
  b64Decode,
  type IncrementalMd5State,
  md5StreamInit,
  md5StreamUpdate,
  md5StreamDigest,
  type ZipCdEntry,
  dosDateTime,
  buildLocalFileHeader,
  buildCentralDirectoryAndEocd,
  parseEocdFromTail,
  parseCentralDirectoryRecords,
  detectImageMime,
  decodeDataImageUri,
  sanitizeZipRelativePath,
  ensureUniqueZipPath,
  safeZipSegment,
} from './zip-stream.ts';
import {
  isSafeArchivePath,
  readRemoteZipDirectory,
  readRemoteZipEntry,
  streamRemoteCentralDirectory,
  type RemoteZipDirectory,
} from './zip-read.ts';
import {
  generateSilioExcelFiles,
  buildExcelZipBundle,
  type ExcelTarget,
  type SimpleRow,
} from './xlsx-export.ts';

// ======================================================================
//  ثوابت التخزين (Supabase Storage)
// ======================================================================
const BUCKET = 'model-images';
const ARCHIVE_BUCKET = () => env('ARCHIVE_BUCKET') || 'archive-backups';
const STAGE_PREFIX = '_staging/';
const RESTORE_BLOBS_PREFIX = '_restore_blobs/';
const DIRECT_PUT_MAX = 5 * 1024 * 1024;    // حتى 5 MiB (للحزم ذات الخطوة الواحدة): رفع مباشر
const STAGE_PART_BYTES = 1024 * 1024;      // 1 MiB لكل جزء مرحلي في _staging/<jobId>/
const TUS_CHUNK_SIZE = 6 * 1024 * 1024;    // 6 MiB: الحجم المطلوب لأجزاء TUS الوسيطة في Supabase Storage
const STEP_BUDGET_MS = 90_000;
const env = (k: string) => Deno.env.get(k) ?? '';

// ======================================================================
//  واجهة قاعدة البيانات (تُستبدل في الاختبار)
// ======================================================================
export type Row = { tbl: string; season: string; id: string; data: any };
export type ScopeMode = 'year' | 'season' | 'range';
export type ScopeTable = 'summary' | 'models' | 'daily' | 'log' | 'settings';
export interface ScopeSpec {
  mode: ScopeMode;
  year: number | null;
  season: 'summer' | 'winter' | null;
  from: string | null;
  to: string | null;
  source: 'live' | 'archive';
  tables: ScopeTable[];
  incUndatedDaily: boolean;
  includeImages: boolean;
}
export interface Store {
  getUser(jwt: string): Promise<{ id: string } | null>;
  userInfo(id: string): Promise<{ role: string; off: boolean; name: string } | null>;
  kvGet(key: string): Promise<any | null>;
  kvSet(key: string, val: any): Promise<void>;
  yearRows(year: number, source: 'archive' | 'live'): Promise<Row[]>;
  archiveInfo(year: number): Promise<any | null>;
  archivedYears(): Promise<any[]>;
  jobCreate(j: any): Promise<string>;
  jobGet(id: string): Promise<any | null>;
  jobUpdate(id: string, patch: any): Promise<void>;
  jobsRecent(n: number): Promise<any[]>;
  jobsOpen(): Promise<any[]>;
  zipJobsIndex(): Promise<any[]>;
  filesInsert(jobId: string, files: any[]): Promise<void>;
  filesList(jobId: string): Promise<any[]>;
  fileUpdate(jobId: string, path: string, patch: any): Promise<void>;
  notify(level: 'ok' | 'err' | 'info', title: string, body: string, year?: number): Promise<void>;
  event(kind: string, year: number | null, userId: string | null, userName: string | null, detail: any): Promise<void>;
  liveExisting(tbl: string, rows: Row[]): Promise<Map<string, any>>;
  rpc(name: string, args: any): Promise<any>;
  storageGet(path: string): Promise<Uint8Array | null>;
  storageHas(path: string): Promise<boolean>;
  storagePut(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  storageDel(path: string): Promise<void>;
  storageListPrefix(prefix: string): Promise<string[]>;
  modelImageLinksGet(logicalPaths: string[]): Promise<Map<string, { logical_path: string; physical_path: string; source: string; sha256: string | null }>>;
  restoreCommitImageLinkFenced(args: {
    jobId: string;
    lockToken: string;
    expectedVersion: number | null;
    logicalPath: string;
    physicalPath: string;
    season: string;
    modelId?: string | null;
    slot?: string | null;
    sha256?: string | null;
    sizeBytes?: number | null;
    mimeType?: string | null;
    userId?: string | null;
    replaceDangling?: boolean;
    now?: Date | null;
  }): Promise<{ committed: boolean; reason?: string; physical_path: string; replaced_dangling?: boolean }>;
  modelImagePathsInUse(paths: string[], graceSeconds?: number, now?: Date | null): Promise<string[]>;
  scopeSummary(scope: ScopeSpec): Promise<any>;
  scopeStreamHash(scope: ScopeSpec): Promise<string>;
  scopeRowsPage(scope: ScopeSpec, after: { tbl: string | null; season: string | null; id: string | null }, limit: number): Promise<(Row & { row_md5: string })[]>;
  jobLockAcquire(jobId: string, token: string, ttlMs: number, now?: Date | null): Promise<boolean>;
  jobLockRelease(jobId: string, token: string): Promise<boolean>;
  zipStateGet(jobId: string): Promise<any | null>;
  zipStateUpsert(jobId: string, st: any): Promise<void>;
  zipStateSaveFenced(jobId: string, st: any, lockToken: string, expectedVersion: number | null, now?: Date | null): Promise<number>;
  zipStateDelete(jobId: string): Promise<void>;
  zipStateDeleteFenced(jobId: string, lockToken: string, expectedVersion: number | null, now?: Date | null): Promise<boolean>;
  jobPatchFenced(jobId: string, lockToken: string, expectedVersion: number | null, patch: any, deleteState?: boolean, now?: Date | null): Promise<boolean>;
  downloadTokenCreate(o: { tokenHash: string; driveFileId: string; fileName: string; mimeType?: string; fileSize?: number | null; createdBy?: string | null; ttlSeconds?: number }): Promise<{ fileName: string; expiresAt: string }>;
  downloadTokenConsume(tokenHash: string): Promise<{ driveFileId: string; fileName: string; mimeType: string; fileSize: number | null; createdBy: string | null; expiresAt: string } | null>;
}

export function supabaseStore(): Store {
  const url = env('SUPABASE_URL'), svc = env('SUPABASE_SERVICE_ROLE_KEY');
  const sb = createClient(url, svc, { auth: { persistSession: false, autoRefreshToken: false } });
  const ck = <T>(r: { data: T; error: any }): T => { if (r.error) throw new Error(r.error.message || String(r.error)); return r.data; };
  const PAGE = 1000;
  return {
    async getUser(jwt) { const { data, error } = await sb.auth.getUser(jwt); return error || !data?.user ? null : { id: data.user.id }; },
    async userInfo(id) {
      const { data } = await sb.from('users').select('role,off,data').eq('id', id).maybeSingle();
      return data ? { role: data.role, off: !!data.off, name: String(data.data?.u || id) } : null;
    },
    async kvGet(key) { const d = ck(await sb.from('archive_kv').select('data').eq('key', key).maybeSingle()); return d ? d.data : null; },
    async kvSet(key, val) { ck(await sb.from('archive_kv').upsert({ key, data: val }, { onConflict: 'key' })); },
    async yearRows(year, source) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const out: Row[] = [];
        const rowMd5s: string[] = [];
        let afterTbl: string | null = null, afterSeason: string | null = null, afterId: string | null = null;
        for (;;) {
          const d = ck(await sb.rpc('silio_year_rows_page', {
            p_year: year,
            p_source: source,
            p_after_tbl: afterTbl,
            p_after_season: afterSeason,
            p_after_id: afterId,
            p_limit: PAGE,
          })) as (Row & { row_md5: string })[];
          if (!d || d.length === 0) break;
          for (const r of d) {
            out.push({ tbl: r.tbl, season: r.season, id: r.id, data: r.data });
            rowMd5s.push(r.row_md5);
          }
          const last = d[d.length - 1];
          afterTbl = last.tbl; afterSeason = last.season; afterId = last.id;
        }
        const localHash = await md5(enc.encode(rowMd5s.join('\n')));
        const dbHash = ck(await sb.rpc('silio_year_stream_hash', { y: year, from_archive: source === 'archive' })) as string;
        if (localHash === dbHash) return out;
      }
      throw new HttpErr('concurrent_modification', 'تغيرت بيانات السنة أثناء القراءة المتتابعة — أعد المحاولة', 409);
    },
    async archiveInfo(year) { return ck(await sb.from('archive_years').select('*').eq('year', year).maybeSingle()); },
    async archivedYears() { return ck(await sb.from('archive_years').select('year,content_hash,created_at').order('year')) as any[]; },
    async jobCreate(j) { const d = ck(await sb.from('drive_jobs').insert(j).select('id').single()) as any; return d.id; },
    async jobGet(id) { return ck(await sb.from('drive_jobs').select('*').eq('id', id).maybeSingle()); },
    async jobUpdate(id, patch) { ck(await sb.from('drive_jobs').update(patch).eq('id', id)); },
    async jobsRecent(n) { return ck(await sb.from('drive_jobs').select('*').order('created_at', { ascending: false }).limit(n)) as any[]; },
    async jobsOpen() { return ck(await sb.from('drive_jobs').select('*').in('status', ['pending', 'running', 'partial']).order('created_at')) as any[]; },
    async zipJobsIndex() {
      return ck(await sb.from('drive_jobs').select('id,status,created_at,finished_at,meta').eq('kind', 'backup').contains('meta', { format: 'zip' }).order('created_at', { ascending: false }).limit(1000)) as any[];
    },
    async filesInsert(jobId, files) {
      for (let i = 0; i < files.length; i += 200) ck(await sb.from('drive_job_files').upsert(files.slice(i, i + 200).map((f) => ({ ...f, job_id: jobId })), { onConflict: 'job_id,path' }));
    },
    async filesList(jobId) {
      const out: any[] = [];
      let lastPath: string | null = null;
      for (;;) {
        let q = sb.from('drive_job_files').select('*').eq('job_id', jobId).order('path', { ascending: true }).limit(PAGE);
        if (lastPath !== null) q = q.gt('path', lastPath);
        const d = ck(await q) as any[];
        if (!d || d.length === 0) break;
        out.push(...d);
        lastPath = d[d.length - 1].path;
      }
      return out;
    },
    async fileUpdate(jobId, path, patch) { ck(await sb.from('drive_job_files').update({ ...patch, updated_at: new Date().toISOString() }).eq('job_id', jobId).eq('path', path)); },
    async notify(level, title, body, year) { ck(await sb.from('archive_notifications').insert({ level, title, body, year: year ?? null })); },
    async event(kind, year, userId, userName, detail) { ck(await sb.from('archive_events').insert({ kind, year, user_id: userId, user_name: userName, detail })); },
    async liveExisting(tbl, rows) {
      const m = new Map<string, any>();
      const bySeason: Record<string, string[]> = {};
      rows.forEach((r) => (bySeason[r.season] = bySeason[r.season] || []).push(r.id));
      for (const season of Object.keys(bySeason)) {
        const ids = bySeason[season];
        for (let i = 0; i < ids.length; i += 150) {
          const d = ck(await sb.from(tbl).select('id,data').eq('season', season).in('id', ids.slice(i, i + 150))) as any[];
          (d || []).forEach((x) => m.set(season + '|' + x.id, x.data));
        }
      }
      return m;
    },
    async rpc(name, args) { return ck(await sb.rpc(name, args)); },
    async storageGet(path) {
      const { data, error } = await sb.storage.from(BUCKET).download(path);
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    },
    async storageHas(path) { return (await this.storageGet(path)) !== null; },
    async storagePut(path, bytes, mime) {
      const { error } = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
      if (error && !/already exists|Duplicate/i.test(error.message)) throw new Error(error.message);
    },
    async storageDel(path) {
      await sb.storage.from(BUCKET).remove([path]).catch(() => {});
    },
    async storageListPrefix(prefix) {
      const cleanPrefix = String(prefix || '').replace(/^\/+|\/+$/g, '');
      const out: string[] = [];
      const walk = async (dir: string) => {
        let offset = 0;
        for (;;) {
          const { data, error } = await sb.storage.from(BUCKET).list(dir, { limit: 100, offset });
          if (error || !Array.isArray(data) || data.length === 0) break;
          for (const item of data) {
            const full = dir ? `${dir}/${item.name}` : item.name;
            if (item.id === null && !item.metadata) {
              await walk(full);
            } else {
              out.push(full);
            }
          }
          if (data.length < 100) break;
          offset += 100;
        }
      };
      await walk(cleanPrefix);
      return out;
    },
    async modelImageLinksGet(logicalPaths) {
      const m = new Map<string, { logical_path: string; physical_path: string; source: string; sha256: string | null }>();
      const uniqPaths = [...new Set((logicalPaths || []).filter(Boolean))];
      for (let i = 0; i < uniqPaths.length; i += 200) {
        const rows = ck(await sb.rpc('silio_model_image_links_get', { p_logical_paths: uniqPaths.slice(i, i + 200) })) as any[];
        for (const r of rows || []) m.set(r.logical_path, r);
      }
      return m;
    },
    async restoreCommitImageLinkFenced(a) {
      const injectNow = env('SILIO_TEST') === '1' && a.now ? a.now.toISOString() : null;
      return ck(await sb.rpc('silio_restore_image_link_commit_fenced', {
        p_job_id: a.jobId,
        p_lock_token: a.lockToken,
        p_expected_version: a.expectedVersion,
        p_logical_path: a.logicalPath,
        p_physical_path: a.physicalPath,
        p_season: a.season,
        p_model_id: a.modelId ?? null,
        p_slot: a.slot ?? null,
        p_sha256: a.sha256 ?? null,
        p_size_bytes: a.sizeBytes ?? null,
        p_mime_type: a.mimeType ?? null,
        p_user_id: a.userId ?? null,
        p_replace_dangling: Boolean(a.replaceDangling),
        p_now: injectNow,
      })) as any;
    },
    async modelImagePathsInUse(paths, graceSeconds = 86400, now = null) {
      const injectNow = env('SILIO_TEST') === '1' && now ? now.toISOString() : null;
      const rows = ck(await sb.rpc('silio_model_image_paths_in_use', {
        p_paths: paths,
        p_grace_seconds: graceSeconds,
        p_now: injectNow,
      })) as { storage_path: string }[];
      return (rows || []).map((r) => r.storage_path);
    },
    async scopeSummary(s) {
      return ck(await sb.rpc('silio_scope_summary', {
        p_mode: s.mode, p_year: s.year, p_season: s.season, p_from: s.from, p_to: s.to,
        p_source: s.source, p_tables: s.tables, p_inc_undated_daily: s.incUndatedDaily,
      }));
    },
    async scopeStreamHash(s) {
      return ck(await sb.rpc('silio_scope_stream_hash', {
        p_mode: s.mode, p_year: s.year, p_season: s.season, p_from: s.from, p_to: s.to,
        p_source: s.source, p_tables: s.tables, p_inc_undated_daily: s.incUndatedDaily,
      })) as string;
    },
    async scopeRowsPage(s, after, limit) {
      return ck(await sb.rpc('silio_scope_rows_page', {
        p_mode: s.mode, p_year: s.year, p_season: s.season, p_from: s.from, p_to: s.to,
        p_source: s.source, p_tables: s.tables, p_inc_undated_daily: s.incUndatedDaily,
        p_after_tbl: after.tbl, p_after_season: after.season, p_after_id: after.id, p_limit: limit,
      })) as (Row & { row_md5: string })[];
    },
    async jobLockAcquire(jobId, token, ttlMs, now) {
      const injectNow = env('SILIO_TEST') === '1' && now ? now.toISOString() : null;
      return Boolean(ck(await sb.rpc('silio_job_lock_acquire', {
        p_job_id: jobId,
        p_token: token,
        p_ttl_ms: ttlMs,
        p_now: injectNow,
      })));
    },
    async jobLockRelease(jobId, token) {
      return Boolean(ck(await sb.rpc('silio_job_lock_release', { p_job_id: jobId, p_token: token })));
    },
    async zipStateGet(jobId) {
      return ck(await sb.from('drive_zip_state').select('*').eq('job_id', jobId).maybeSingle());
    },
    async zipStateUpsert(jobId, st) {
      ck(await sb.from('drive_zip_state').upsert({
        job_id: jobId,
        format: st.format || 'zip',
        scope: st.scope || {},
        resumable_uri: st.resumable_uri ?? null,
        drive_file_id: st.drive_file_id ?? null,
        zip_offset: st.zip_offset ?? 0,
        drive_acked_offset: st.drive_acked_offset ?? 0,
        tail_b64: st.tail_b64 ?? '',
        cd_entries: st.cd_entries || [],
        manifest_items: st.manifest_items || [],
        cursor: st.cursor || {},
        updated_at: new Date().toISOString(),
      }, { onConflict: 'job_id' }));
    },
    async zipStateSaveFenced(jobId, st, lockToken, expectedVersion, now) {
      const injectNow = env('SILIO_TEST') === '1' && now ? now.toISOString() : null;
      return Number(ck(await sb.rpc('silio_zip_state_upsert_fenced', {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_expected_version: expectedVersion,
        p_format: st.format || 'zip',
        p_scope: st.scope || {},
        p_resumable_uri: st.resumable_uri ?? null,
        p_drive_file_id: st.drive_file_id ?? null,
        p_zip_offset: st.zip_offset ?? 0,
        p_drive_acked_offset: st.drive_acked_offset ?? 0,
        p_tail_b64: st.tail_b64 ?? '',
        p_cd_entries: st.cd_entries || [],
        p_manifest_items: st.manifest_items || [],
        p_cursor: st.cursor || {},
        p_now: injectNow,
      })));
    },
    async zipStateDelete(jobId) {
      ck(await sb.from('drive_zip_state').delete().eq('job_id', jobId));
    },
    async zipStateDeleteFenced(jobId, lockToken, expectedVersion, now) {
      const injectNow = env('SILIO_TEST') === '1' && now ? now.toISOString() : null;
      return Boolean(ck(await sb.rpc('silio_zip_state_delete_fenced', {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_expected_version: expectedVersion,
        p_now: injectNow,
      })));
    },
    async jobPatchFenced(jobId, lockToken, expectedVersion, patch, deleteState = false, now = null) {
      const injectNow = env('SILIO_TEST') === '1' && now ? now.toISOString() : null;
      return Boolean(ck(await sb.rpc('silio_drive_job_patch_fenced', {
        p_job_id: jobId,
        p_lock_token: lockToken,
        p_expected_version: expectedVersion,
        p_patch: patch || {},
        p_delete_state: Boolean(deleteState),
        p_now: injectNow,
      })));
    },
    async downloadTokenCreate(o) {
      return ck(await sb.rpc('silio_download_token_create', {
        p_token_hash: o.tokenHash,
        p_drive_file_id: o.driveFileId,
        p_file_name: o.fileName,
        p_mime_type: o.mimeType ?? 'application/zip',
        p_file_size: o.fileSize ?? null,
        p_created_by: o.createdBy ?? null,
        p_ttl_seconds: o.ttlSeconds ?? 120,
      })) as any;
    },
    async downloadTokenConsume(tokenHash) {
      return (ck(await sb.rpc('silio_download_token_consume', { p_token_hash: tokenHash })) ?? null) as any;
    },
  };
}

// ======================================================================
//  أدوات عامة
// ======================================================================
const enc = new TextEncoder(), dec = new TextDecoder();
const allowedOrigins = () => env('APP_ORIGINS').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
export function matchOrigin(rawOrigin: string): string | null {
  const origin = String(rawOrigin || '').trim().replace(/\/$/, '');
  if (!origin) return null;
  const allowed = allowedOrigins();
  return allowed.includes(origin) ? origin : null;
}
export function corsHeaders(req?: Request): Record<string, string> {
  const base: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Vary': 'Origin',
  };
  const matched = req ? matchOrigin(req.headers.get('origin') || '') : null;
  if (matched) base['Access-Control-Allow-Origin'] = matched; // لا يُرسل '*' إطلاقاً
  return base;
}
const json = (o: unknown, s = 200, req?: Request) => new Response(JSON.stringify(o), { status: s, headers: { ...corsHeaders(req), 'Content-Type': 'application/json' } });
class HttpErr extends Error { constructor(public code: string, msg: string, public status = 400) { super(msg); } }
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (b: Uint8Array) => hex(await crypto.subtle.digest('SHA-256', b as BufferSource));
// MD5 (Drive يعيد md5Checksum لكل ملف — نقارنه ببصمتنا). بعض بيئات Deno لا تدعم MD5 في crypto.subtle،
// لذلك نستعمل تنفيذاً احتياطياً بلغة JS حتى لا يُتخطّى التحقق بصمت أبداً.
function md5js(data: Uint8Array): string {
  const K = new Uint32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const n = data.length, padLen = ((n + 8) >> 6 << 6) + 64, buf = new Uint8Array(padLen);
  buf.set(data); buf[n] = 0x80;
  const dv = new DataView(buf.buffer); dv.setUint32(padLen - 8, (n << 3) >>> 0, true); dv.setUint32(padLen - 4, Math.floor(n / 536870912), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476; const M = new Uint32Array(16);
  for (let o = 0; o < padLen; o += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(o + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0; A = D; D = C; C = B;
      const sh = S[(i >> 4) * 4 + (i % 4)]; B = (B + ((F << sh) | (F >>> (32 - sh)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new DataView(new ArrayBuffer(16)); [a0, b0, c0, d0].forEach((v, i) => out.setUint32(i * 4, v, true));
  return hex(out.buffer);
}
export async function md5(b: Uint8Array): Promise<string> {
  try { return hex(await (crypto.subtle as any).digest('MD5', b as BufferSource)); } catch { return md5js(b); }
}
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// مقارنة أسرار عبر SHA-256 وXOR لتقليل تسريب الطول والبادئة برمجياً دون الخروج المبكر عند اختلاف الطول:
export async function safeEq(a: string, b: string): Promise<boolean> {
  const ha = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(a) as BufferSource));
  const hb = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(b) as BufferSource));
  let d = a.length ^ b.length;
  for (let i = 0; i < ha.length; i++) d |= ha[i] ^ hb[i];
  return d === 0;
}
const clean = (s: string) => String(s).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 80) || '_';
function safeStoragePath(id: string, allowStaging = false): string {
  const s = String(id || '').trim();
  if (
    !s || s.length > 300 || s.startsWith('/') || s.endsWith('/') ||
    s.includes('..') || s.includes('//') || s.includes('\\') ||
    s.includes('?') || s.includes('#') || !/^[A-Za-z0-9_.\-\/]+$/.test(s)
  ) {
    throw new HttpErr('invalid_argument', 'مسار ملف التخزين غير صالح', 400);
  }
  if (!allowStaging && s.startsWith(STAGE_PREFIX)) {
    throw new HttpErr('invalid_argument', 'لا يُسمح بالوصول المباشر إلى ملفات التحضير المؤقتة', 400);
  }
  return s;
}
function encodeStoragePath(p: string): string {
  return safeStoragePath(p, true).split('/').map((seg) => encodeURIComponent(seg)).join('/');
}
function parseContentMd5Header(hdr: string | null | undefined): string | null {
  const raw = String(hdr || '').trim();
  if (!raw) return null;
  if (/^[0-9a-fA-F]{32}$/.test(raw)) return raw.toLowerCase();
  if (/^[A-Za-z0-9+/]{22}==$/.test(raw)) {
    try {
      const bin = atob(raw);
      if (bin.length === 16) {
        return [...bin].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
      }
    } catch { /* ignore invalid base64 */ }
  }
  return null;
}
function isSafeModelStoragePath(p: unknown): p is string {
  return typeof p === 'string' && /^(summer|winter)\//.test(p) && isSafeArchivePath(p);
}
const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
const missingSecrets = () => ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'].filter((k) => !env(k));

function encodeTusMetadata(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([k, v]) => `${k} ${b64Encode(enc.encode(v))}`)
    .join(',');
}

export interface StorageObjMeta {
  id: string;
  path: string;
  name: string;
  size: number;
  mimeType: string;
  createdTime: string;
  etag?: string | null;
  md5Checksum?: string | null;
}

// ======================================================================
//  عميل Supabase Storage (archive-backups)
// ======================================================================
export class StorageVault {
  constructor(private onFetch: typeof fetch = fetch) { }

  private cfg() {
    const url = env('SUPABASE_URL').trim().replace(/\/$/, '');
    const key = env('SUPABASE_SERVICE_ROLE_KEY').trim();
    if (!url || !key) throw new HttpErr('not_configured', 'إعدادات Supabase Storage غير مكتملة على الخادم', 500);
    const parsed = new URL(url);
    return {
      url,
      base: `${url}/storage/v1`,
      origin: parsed.origin,
      storagePrefix: `${parsed.pathname.replace(/\/$/, '')}/storage/v1`,
      key,
    };
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const { key } = this.cfg();
    return { apikey: key, Authorization: `Bearer ${key}`, ...extra };
  }

  private objectUrl(path: string, allowStaging = false) {
    const { base } = this.cfg();
    const safe = safeStoragePath(path, allowStaging);
    return `${base}/object/${encodeURIComponent(ARCHIVE_BUCKET())}/${encodeStoragePath(safe)}`;
  }

  private objectInfoUrl(path: string, allowStaging = false, authenticated = true) {
    const { base } = this.cfg();
    const safe = safeStoragePath(path, allowStaging);
    const bucket = encodeURIComponent(ARCHIVE_BUCKET());
    const encoded = encodeStoragePath(safe);
    return authenticated
      ? `${base}/object/info/authenticated/${bucket}/${encoded}`
      : `${base}/object/info/${bucket}/${encoded}`;
  }

  validateTusSessionUrl(sessionUrl: string): string {
    const { origin, storagePrefix } = this.cfg();
    let parsed: URL;
    try {
      parsed = new URL(String(sessionUrl || '').trim());
    } catch {
      throw new HttpErr('resumable_origin_mismatch', 'رابط جلسة TUS غير صالح', 502);
    }
    if (parsed.origin !== origin) {
      throw new HttpErr('resumable_origin_mismatch', `رفض رابط TUS خارج أصل التخزين المصرح به (${parsed.origin})`, 502);
    }
    const tusBasePath = `${storagePrefix}/upload/resumable/`;
    if (!parsed.pathname.startsWith(tusBasePath) || parsed.pathname.length <= tusBasePath.length || parsed.pathname.includes('..')) {
      throw new HttpErr('resumable_origin_mismatch', `مسار جلسة TUS غير متوافق مع نقطة نهاية التخزين (${parsed.pathname})`, 502);
    }
    if (parsed.username || parsed.password) {
      throw new HttpErr('resumable_origin_mismatch', 'رابط جلسة TUS يحتوي بيانات مصادقة غير مصرح بها', 502);
    }
    return parsed.toString();
  }

  resolveTusSessionUrl(loc: string): string {
    const raw = String(loc || '').trim();
    if (!raw || /[\x00-\x1f\s]/.test(raw)) {
      throw new HttpErr('storage_error', 'ترويسة Location لـ TUS فارغة أو غير صالحة', 502);
    }
    const { origin, base, storagePrefix } = this.cfg();
    let candidate: string;
    if (raw.startsWith('//')) {
      candidate = new URL(origin.split('//')[0] + raw).toString();
    } else if (raw.startsWith('/')) {
      if (raw.startsWith('/upload/resumable/') && !storagePrefix.endsWith('/upload/resumable')) {
        candidate = `${origin}${storagePrefix}${raw}`;
      } else {
        candidate = `${origin}${raw}`;
      }
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
      candidate = raw;
    } else if (raw.startsWith('upload/resumable/')) {
      candidate = `${base}/${raw}`;
    } else {
      candidate = new URL(raw, `${base}/upload/resumable/`).toString();
    }
    return this.validateTusSessionUrl(candidate);
  }

  private async errMsg(r: Response): Promise<{ msg: string; quotaOrLimit: boolean }> {
    const txt = await r.text().catch(() => '');
    let msg = txt || String(r.status);
    try { const j = JSON.parse(txt); msg = j?.message || j?.error || msg; } catch { /* plain text */ }
    const quotaOrLimit = r.status === 413 || r.status === 507 || /exceeded.*maximum|payload too large|entity too large|quota/i.test(msg);
    return { msg: String(msg), quotaOrLimit };
  }

  private async reqRetry(url: string, init: RequestInit, tries = 3): Promise<Response> {
    const backoffBase = env('SILIO_TEST') === '1' ? 5 : 300;
    let lastErr: any;
    for (let i = 0; i < tries; i++) {
      try {
        const r = await this.onFetch(url, { ...init, headers: this.headers((init.headers as Record<string, string>) || {}) });
        if ((r.status === 429 || r.status >= 500) && i < tries - 1) {
          await r.body?.cancel();
          await sleep(backoffBase * 2 ** i);
          continue;
        }
        return r;
      } catch (e) {
        if (e instanceof HttpErr) throw e;
        lastErr = e;
        if (i === tries - 1) throw new HttpErr('network', 'انقطع الاتصال بـ Supabase Storage: ' + (e as Error).message, 503);
        await sleep(backoffBase * 2 ** i);
      }
    }
    throw new HttpErr('network', 'تعذّر الاتصال بـ Supabase Storage: ' + String(lastErr || ''), 503);
  }

  async checkBucket(): Promise<{ ok: boolean; public?: boolean; error?: string }> {
    const { base } = this.cfg();
    try {
      const r = await this.reqRetry(`${base}/bucket/${encodeURIComponent(ARCHIVE_BUCKET())}`, { method: 'GET' }, 2);
      if (r.status === 404 || r.status === 400) {
        await r.body?.cancel();
        return { ok: false, error: `مخزن ${ARCHIVE_BUCKET()} غير موجود بعد — نفّذ database/10-archive-storage.sql` };
      }
      if (!r.ok) {
        const info = await this.errMsg(r);
        return { ok: false, error: info.msg };
      }
      const j = await r.json().catch(() => ({}));
      return { ok: true, public: Boolean(j.public) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private async fetchObjectInfo(safe: string, allowStaging: boolean): Promise<StorageObjMeta | null> {
    let r = await this.reqRetry(this.objectInfoUrl(safe, allowStaging, true), { method: 'GET' }, 3);
    if (r.status === 404) {
      await r.body?.cancel();
      r = await this.reqRetry(this.objectInfoUrl(safe, allowStaging, false), { method: 'GET' }, 2);
    }
    if (r.status === 404 || r.status === 400) {
      await r.body?.cancel();
      return null;
    }
    if (!r.ok) {
      const info = await this.errMsg(r);
      throw new HttpErr('storage_error', `قراءة بيانات Metadata للملف: ${info.msg}`, r.status >= 500 ? 503 : 502);
    }
    const contentMd5 = parseContentMd5Header(r.headers.get('content-md5'));
    const hdrEtag = r.headers.get('etag');
    const j = (await r.json().catch(() => null)) as any;
    if (!j || typeof j !== 'object') {
      throw new HttpErr('storage_error', 'استجابة Metadata غير صالحة من التخزين', 502);
    }
    const rawSize = j.size ?? j.contentLength ?? j.metadata?.size ?? j.metadata?.contentLength;
    const size = rawSize !== undefined && rawSize !== null ? Number(rawSize) : NaN;
    if (!Number.isFinite(size) || size < 0) {
      throw new HttpErr('storage_error', 'حجم الملف غير متوفر في بيانات Metadata', 502);
    }
    const createdRaw = String(j.createdAt || j.created_at || j.lastModified || j.updated_at || '');
    return {
      id: safe,
      path: safe,
      name: safe.split('/').pop() || safe,
      size,
      mimeType: String(j.contentType || j.metadata?.mimetype || j.metadata?.contentType || ''),
      createdTime: createdRaw ? new Date(createdRaw).toISOString() : '',
      etag: String(j.eTag || j.etag || j.metadata?.eTag || j.metadata?.etag || hdrEtag || '') || null,
      md5Checksum: contentMd5,
    };
  }

  async headObject(path: string, allowStaging = false): Promise<StorageObjMeta | null> {
    const safe = safeStoragePath(path, allowStaging);
    const r = await this.reqRetry(this.objectUrl(safe, allowStaging), { method: 'HEAD' }, 3);
    if (r.status === 404) {
      await r.body?.cancel();
      return null;
    }
    if (r.status === 400) {
      await r.body?.cancel();
      return await this.fetchObjectInfo(safe, allowStaging);
    }
    if (!r.ok) {
      const info = await this.errMsg(r);
      throw new HttpErr('storage_error', `قراءة بيانات الملف: ${info.msg}`, 502);
    }
    const etag = r.headers.get('etag');
    const contentMd5 = parseContentMd5Header(r.headers.get('content-md5'));
    const rawCl = r.headers.get('content-length');
    const hasCl = rawCl !== null && /^\d+$/.test(rawCl.trim());
    const mime = String(r.headers.get('content-type') || '');
    const lm = r.headers.get('last-modified') || '';
    await r.body?.cancel();

    if (!hasCl) {
      const info = await this.fetchObjectInfo(safe, allowStaging);
      if (!info) return null;
      return {
        ...info,
        etag: info.etag ?? etag,
        md5Checksum: info.md5Checksum ?? contentMd5,
        mimeType: info.mimeType || mime,
      };
    }

    return {
      id: safe,
      path: safe,
      name: safe.split('/').pop() || safe,
      size: Number(rawCl.trim()),
      mimeType: mime,
      createdTime: lm ? new Date(lm).toISOString() : '',
      etag,
      md5Checksum: contentMd5,
    };
  }

  async putObject(
    path: string,
    bytes: Uint8Array,
    mime: string,
    opts: boolean | { allowStaging?: boolean; upsert?: boolean } = false,
  ): Promise<{ id: string; path: string; size: number; md5Checksum: string | null; etag?: string | null; createdTime: string }> {
    const allowStaging = typeof opts === 'boolean' ? opts : Boolean(opts?.allowStaging);
    const upsert = typeof opts === 'boolean' ? true : (opts?.upsert ?? true);
    const safe = safeStoragePath(path, allowStaging);
    const r = await this.reqRetry(this.objectUrl(safe, allowStaging), {
      method: 'POST',
      headers: {
        'Content-Type': mime,
        'x-upsert': upsert ? 'true' : 'false',
        'cache-control': '3600',
      },
      body: bytes as BodyInit,
    }, 3);
    if (!r.ok) {
      const info = await this.errMsg(r);
      if (info.quotaOrLimit) throw new HttpErr('storage_limit', 'تجاوز حجم الحزمة الحد المسموح به في التخزين: ' + info.msg, r.status === 413 ? 413 : 507);
      throw new HttpErr('storage_error', `رفع ملف (${safe}): ${info.msg}`, r.status >= 500 ? 503 : 502);
    }
    const etag = r.headers.get('etag');
    const contentMd5 = parseContentMd5Header(r.headers.get('content-md5'));
    await r.body?.cancel();
    return {
      id: safe,
      path: safe,
      size: bytes.length,
      md5Checksum: contentMd5,
      etag,
      createdTime: new Date().toISOString(),
    };
  }

  async download(path: string, allowStaging = false): Promise<Uint8Array> {
    const r = await this.reqRetry(this.objectUrl(path, allowStaging), { method: 'GET' }, 3);
    if (r.status === 404 || r.status === 400) {
      await r.body?.cancel();
      throw new HttpErr('not_found', 'ملف النسخة غير موجود في التخزين', 404);
    }
    if (!r.ok) {
      const info = await this.errMsg(r);
      throw new HttpErr('storage_error', `تنزيل الملف (${r.status}): ${info.msg}`, 502);
    }
    return new Uint8Array(await r.arrayBuffer());
  }

  async downloadRange(path: string, start: number, end: number, allowStaging = false): Promise<Uint8Array> {
    if (end < start || start < 0) return new Uint8Array(0);
    const r = await this.reqRetry(this.objectUrl(path, allowStaging), {
      method: 'GET',
      headers: { Range: `bytes=${start}-${end}` },
    }, 3);
    if (r.status === 404 || r.status === 400) {
      await r.body?.cancel();
      throw new HttpErr('not_found', 'ملف النسخة غير موجود في التخزين', 404);
    }
    if (!r.ok && r.status !== 206) {
      const info = await this.errMsg(r);
      throw new HttpErr('storage_error', `قراءة نطاق الملف (${r.status}): ${info.msg}`, 502);
    }
    const buf = new Uint8Array(await r.arrayBuffer());
    return r.status === 200 && buf.length > end - start + 1 ? buf.subarray(start, end + 1) : buf;
  }

  async downloadStream(path: string): Promise<Response> {
    const r = await this.reqRetry(this.objectUrl(path, false), { method: 'GET' }, 2);
    if (r.status === 404 || r.status === 400) {
      await r.body?.cancel();
      throw new HttpErr('not_found', 'ملف النسخة غير موجود في التخزين', 404);
    }
    if (!r.ok || !r.body) {
      await r.body?.cancel();
      throw new HttpErr('storage_error', `تعذّر بث الملف من التخزين (${r.status})`, 502);
    }
    return r;
  }

  async listAll(prefix = ''): Promise<StorageObjMeta[]> {
    const { base } = this.cfg();
    const cleanRoot = prefix.replace(/^\/+|\/+$/g, '');
    const queue = [cleanRoot];
    const out: StorageObjMeta[] = [];
    while (queue.length) {
      const dir = queue.shift()!;
      if (dir === '_staging' || dir.startsWith(STAGE_PREFIX)) continue;
      let offset = 0;
      for (;;) {
        const r = await this.reqRetry(`${base}/object/list/${encodeURIComponent(ARCHIVE_BUCKET())}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prefix: dir,
            limit: 1000,
            offset,
            sortBy: { column: 'name', order: 'asc' },
          }),
        }, 3);
        if (!r.ok) {
          if (r.status === 404) { await r.body?.cancel(); break; }
          const info = await this.errMsg(r);
          throw new HttpErr('storage_error', `سرد ملفات التخزين: ${info.msg}`, 502);
        }
        const items = (await r.json().catch(() => [])) as any[];
        if (!Array.isArray(items) || !items.length) break;
        for (const it of items) {
          const nm = String(it?.name || '');
          if (!nm || nm === '.emptyFolderPlaceholder') continue;
          const full = dir ? `${dir}/${nm}` : nm;
          if (full.startsWith(STAGE_PREFIX) || full === '_staging') continue;
          if (it.id === null || it.id === undefined) {
            queue.push(full);
          } else {
            out.push({
              id: full,
              path: full,
              name: nm,
              size: Number(it.metadata?.size ?? 0),
              mimeType: String(it.metadata?.mimetype || ''),
              createdTime: String(it.created_at || it.updated_at || ''),
              etag: it.metadata?.eTag || null,
              md5Checksum: null,
            });
          }
        }
        if (items.length < 1000) break;
        offset += items.length;
      }
    }
    return out;
  }

  async deletePaths(paths: string[]): Promise<boolean> {
    if (!paths.length) return true;
    const { base } = this.cfg();
    let allOk = true;
    for (let i = 0; i < paths.length; i += 100) {
      const batch = paths.slice(i, i + 100).map((p) => safeStoragePath(p, true));
      const r = await this.reqRetry(`${base}/object/${encodeURIComponent(ARCHIVE_BUCKET())}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: batch }),
      }, 2);
      if (!r.ok && r.status !== 404) allOk = false;
      await r.body?.cancel();
    }
    return allOk;
  }

  // ---- TUS Resumable Upload (مطلوب لأحجام > 5 MiB أو التجميع المرحلي عبر Supabase Storage) ----
  async tusOpen(path: string, totalBytes: number, mime = 'application/zip'): Promise<string> {
    const safe = safeStoragePath(path, false);
    const { base } = this.cfg();
    const meta = encodeTusMetadata({
      bucketName: ARCHIVE_BUCKET(),
      objectName: safe,
      contentType: mime,
      cacheControl: '3600',
    });
    const r = await this.reqRetry(`${base}/upload/resumable`, {
      method: 'POST',
      headers: {
        'Tus-Resumable': '1.0.0',
        'Upload-Length': String(totalBytes),
        'Upload-Metadata': meta,
        'x-upsert': 'true',
      },
    }, 3);
    if (!r.ok) {
      const info = await this.errMsg(r);
      if (info.quotaOrLimit) throw new HttpErr('storage_limit', 'تجاوز حجم الحزمة الحد المسموح به في التخزين: ' + info.msg, r.status === 413 ? 413 : 507);
      throw new HttpErr('storage_error', `بدء جلسة الرفع المتدرج TUS: ${info.msg}`, r.status >= 500 ? 503 : 502);
    }
    const loc = r.headers.get('Location') || r.headers.get('location');
    await r.body?.cancel();
    if (!loc) throw new HttpErr('storage_error', 'لم يُرجع Supabase Storage رابط جلسة TUS', 502);
    return this.resolveTusSessionUrl(loc);
  }

  async tusHead(sessionUrl: string): Promise<{ status: 'active' | 'done' | 'lost'; acked: number; length?: number }> {
    const safeUrl = this.validateTusSessionUrl(sessionUrl);
    let r: Response;
    try {
      r = await this.onFetch(safeUrl, {
        method: 'HEAD',
        headers: this.headers({ 'Tus-Resumable': '1.0.0' }),
      });
    } catch (e) {
      throw new HttpErr('network', 'انقطع الاتصال أثناء فحص جلسة TUS في التخزين: ' + (e as Error).message, 503);
    }
    if (r.status === 404 || r.status === 410) {
      await r.body?.cancel();
      return { status: 'lost', acked: 0 };
    }
    if (!r.ok) {
      const info = await this.errMsg(r);
      throw new HttpErr('storage_error', `فشل فحص جلسة TUS (${r.status}): ${info.msg}`, r.status >= 500 ? 503 : 502);
    }
    const acked = Number(r.headers.get('Upload-Offset') ?? '0');
    const lenHdr = r.headers.get('Upload-Length');
    const length = lenHdr !== null ? Number(lenHdr) : undefined;
    await r.body?.cancel();
    return { status: length !== undefined && acked >= length ? 'done' : 'active', acked, length };
  }

  async tusPatchChunk(
    sessionUrl: string,
    offset: number,
    bytes: Uint8Array,
    totalBytes: number,
  ): Promise<{ acked: number; done: boolean }> {
    const safeUrl = this.validateTusSessionUrl(sessionUrl);
    const backoffBase = env('SILIO_TEST') === '1' ? 5 : 350;
    let curOffset = offset;
    for (let attempt = 0; attempt < 3; attempt++) {
      const slice = curOffset === offset ? bytes : bytes.subarray(curOffset - offset);
      if (slice.length === 0) {
        return { acked: curOffset, done: curOffset >= totalBytes };
      }
      try {
        const body = new Uint8Array(slice);
        const r = await this.onFetch(safeUrl, {
          method: 'PATCH',
          headers: this.headers({
            'Tus-Resumable': '1.0.0',
            'Upload-Offset': String(curOffset),
            'Content-Type': 'application/offset+octet-stream',
            'Content-Length': String(body.length),
          }),
          body,
        });
        if (r.status === 204 || r.status === 200 || r.status === 201) {
          const ackHdr = r.headers.get('Upload-Offset');
          const acked = ackHdr !== null ? Number(ackHdr) : (curOffset + body.length);
          await r.body?.cancel();
          return { acked, done: acked >= totalBytes };
        }
        if (r.status === 404 || r.status === 410) {
          await r.body?.cancel();
          throw new HttpErr('resumable_session_lost', 'انتهت جلسة الرفع المتدرج TUS في التخزين', 410);
        }
        if (r.status === 413) {
          const info = await this.errMsg(r);
          throw new HttpErr('storage_limit', 'تجاوز الملف الحد المسموح به: ' + info.msg, 413);
        }
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 409 && r.status !== 429) {
          const info = await this.errMsg(r);
          throw new HttpErr('storage_error', `رفع جزء TUS (${r.status}): ${info.msg}`, 502);
        }
        await r.body?.cancel();
      } catch (e) {
        if (e instanceof HttpErr && (e.code === 'resumable_session_lost' || e.code === 'resumable_origin_mismatch' || e.code === 'storage_limit' || e.code === 'storage_error')) throw e;
        if (attempt === 2) throw new HttpErr('network', 'انقطع الاتصال أثناء رفع الحزمة عبر TUS: ' + (e as Error).message, 503);
      }
      await sleep(backoffBase * 2 ** attempt);
      try {
        const q = await this.tusHead(safeUrl);
        if (q.status === 'lost') throw new HttpErr('resumable_session_lost', 'انتهت جلسة الرفع المتدرج TUS في التخزين', 410);
        if (q.status === 'done' || q.acked >= offset + bytes.length) {
          return { acked: q.status === 'done' ? totalBytes : q.acked, done: q.status === 'done' || q.acked >= totalBytes };
        }
        if (q.acked > curOffset) curOffset = q.acked;
      } catch (e) {
        if (e instanceof HttpErr && (e.code === 'resumable_session_lost' || e.code === 'resumable_origin_mismatch')) throw e;
        if (attempt === 2) throw new HttpErr('network', 'فشل استكمال جلسة الرفع عبر TUS بعد عدة محاولات', 503);
      }
    }
    throw new HttpErr('network', 'فشل رفع جزء TUS بعد عدة محاولات', 503);
  }
}

// ======================================================================
//  سياق التشغيل والمسارات داخل archive-backups
// ======================================================================
type Ctx = { store: Store; fetchFn: typeof fetch; now: () => Date; lockNow?: () => Date | null };
const lockClock = (c: Ctx): Date | null => (c.lockNow ? c.lockNow() : null);
function vaultOf(c: Ctx): StorageVault {
  return new StorageVault(c.fetchFn);
}
function archiveZipPath(scope: ScopeSpec, fileName: string): string {
  return scope.year !== null ? `zips/${scope.year}/${fileName}` : `zips/${scope.mode}/${fileName}`;
}

// ======================================================================
//  حزم ZIP المتدفقة (Supabase Storage: _staging + TUS Resumable + Range)
// ======================================================================
const ALL_SCOPE_TABLES: ScopeTable[] = ['summary', 'log', 'models', 'daily', 'settings'];
const ZIP_JSON_MAX_ROWS = 250;
const ZIP_JSON_MAX_BYTES = 512 * 1024;
const DEFAULT_STAGE_PART_BYTES = 4 * DRIVE_CHUNK_ALIGN; // 1 MiB لكل جزء مرحلي (يقسم 6 MiB بالضبط)

function isValidIsoDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

export function parseScope(input: any): ScopeSpec {
  const s = (input && typeof input === 'object' && input.scope && typeof input.scope === 'object') ? input.scope : (input || {});
  const mode = s.mode;
  if (mode !== 'year' && mode !== 'season' && mode !== 'range') {
    throw new HttpErr('invalid_argument', 'نوع النطاق غير صالح (year | season | range)', 400);
  }
  if (s.source !== undefined && s.source !== null && s.source !== 'live' && s.source !== 'archive') {
    throw new HttpErr('invalid_argument', 'مصدر البيانات غير صالح', 400);
  }
  const source: 'live' | 'archive' = s.source === 'archive' ? 'archive' : 'live';
  const rawYear = (s.year === undefined || s.year === null || s.year === '') ? null : Number(s.year);
  if (rawYear !== null && (!Number.isInteger(rawYear) || rawYear < 2000 || rawYear > 2200)) {
    throw new HttpErr('invalid_argument', 'سنة غير صالحة', 400);
  }
  const rawSeason = (s.season === undefined || s.season === null || s.season === '') ? null : String(s.season);
  if (rawSeason !== null && rawSeason !== 'summer' && rawSeason !== 'winter') {
    throw new HttpErr('invalid_argument', 'الموسم غير صالح (summer | winter)', 400);
  }
  const from = (s.from === undefined || s.from === null || s.from === '') ? null : String(s.from);
  const to = (s.to === undefined || s.to === null || s.to === '') ? null : String(s.to);
  if (mode === 'year' && rawYear === null) throw new HttpErr('invalid_argument', 'يجب تحديد السنة لنطاق السنة', 400);
  if (mode === 'season' && !rawSeason) throw new HttpErr('invalid_argument', 'يجب تحديد الموسم لنطاق الموسم', 400);
  if (mode === 'range' && (!isValidIsoDate(from) || !isValidIsoDate(to) || from > to)) {
    throw new HttpErr('invalid_argument', 'نطاق التاريخ غير صالح (YYYY-MM-DD ومن <= إلى)', 400);
  }
  if (source === 'archive' && rawYear === null) {
    throw new HttpErr('invalid_argument', 'النسخ من الأرشيف يتطلب تحديد السنة', 400);
  }
  let tables: ScopeTable[] = [...ALL_SCOPE_TABLES];
  if (s.tables !== undefined && s.tables !== null) {
    if (!Array.isArray(s.tables) || s.tables.length === 0) {
      throw new HttpErr('invalid_argument', 'يجب اختيار جدول واحد على الأقل للنسخ الاحتياطي', 400);
    }
    const dedup: ScopeTable[] = [];
    for (const t of s.tables) {
      if (!ALL_SCOPE_TABLES.includes(t as ScopeTable)) throw new HttpErr('invalid_argument', `جدول غير مدعوم: ${t}`, 400);
      if (!dedup.includes(t as ScopeTable)) dedup.push(t as ScopeTable);
    }
    tables = dedup;
  }
  return {
    mode,
    year: rawYear,
    season: rawSeason as 'summer' | 'winter' | null,
    from: mode === 'range' ? from : null,
    to: mode === 'range' ? to : null,
    source,
    tables,
    incUndatedDaily: Boolean(s.incUndatedDaily),
    includeImages: s.includeImages === undefined ? true : Boolean(s.includeImages),
  };
}

function zipFileName(scope: ScopeSpec, st: string): string {
  if (scope.mode === 'year') return `silio-backup-${scope.year}-${scope.source}-${st}.zip`;
  if (scope.mode === 'season') return `silio-backup-${scope.year ?? 'all'}-${scope.season}-${scope.source}-${st}.zip`;
  return `silio-backup-${scope.from}_to_${scope.to}-${scope.source}-${st}.zip`;
}

function buildReadmeText(scope: ScopeSpec, createdAt: string, createdBy: string, fileName: string): string {
  const scopeDesc =
    scope.mode === 'year' ? `السنة: ${scope.year}` + (scope.season ? ` · الموسم: ${scope.season}` : '')
    : scope.mode === 'season' ? `الموسم: ${scope.season}` + (scope.year ? ` · السنة: ${scope.year}` : ' (كل السنوات)')
    : `من ${scope.from} إلى ${scope.to}` + (scope.season ? ` · الموسم: ${scope.season}` : '');
  return [
    'سيليو (Silio) — نسخة احتياطية كاملة بصيغة ZIP القياسية',
    '================================================================',
    `اسم الملف   : ${fileName}`,
    `الإصدار     : silio-zip-archive v2`,
    `تاريخ الإنشاء: ${createdAt}`,
    `أنشئت بواسطة: ${createdBy}`,
    `المصدر      : ${scope.source === 'archive' ? 'الأرشيف (archive)' : 'البيانات الحيّة (live)'}`,
    `النطاق      : ${scopeDesc}`,
    `الجداول     : ${scope.tables.join(', ')}`,
    `تضمين الصور : ${scope.includeImages ? 'نعم' : 'لا'}`,
    '',
    'محتويات الأرشيف:',
    '  - data/<table-NNNN>.json : بيانات الجداول المحددة مقسمة بترتيب منتظم.',
    '  - images/...             : صور الموديلات الحالية والقديمة (imgOld) بصيغتها الأصلية.',
    '  - type-images/...        : صور الأنواع المستخرجة من إعدادات المواسم (settings.imgs).',
    '  - manifest.json          : فهرس التحقق الشامل (CRC32 + SHA256 + الإحصائيات + خريطة الاستعادة).',
    '',
    'ملاحظة أمنية: هذا الملف لا يحتوي على أي كلمات مرور أو مفاتيح سرّية أو رموز دخول.',
    'يمكن فك ضغطه بأي برنامج ZIP قياسي (Windows Explorer / 7-Zip / WinRAR / macOS / Linux unzip).',
  ].join('\n') + '\n';
}

interface PendingImageDesc {
  storagePath: string;
  modelId: string;
  code: string;
  season: string;
  slot: string;
  isOld: boolean;
}
interface PendingTypeImageDesc {
  season: string;
  settingsId: string;
  typeKey: string;
  rawVal: string;
}
interface StagedPartMeta {
  seq: number;
  path: string;
  start: number;
  end: number;
  size: number;
  sha256: string;
}
interface ZipCursor {
  phase: 'init' | 'rows' | 'images' | 'type_images' | 'finalize' | 'commit_init' | 'commit' | 'verify' | 'done';
  zipTimeIso: string;
  stamp: string;
  fileName: string;
  targetPath: string;
  streamHash: string;
  afterTbl: string | null;
  afterSeason: string | null;
  afterId: string | null;
  rowsDone: boolean;
  fileSeq: Record<string, number>;
  counts: { summary: number; models: number; daily: number; log: number; settings: number; images: number; oldImages: number; typeImages: number; skipped: number };
  qtyTotal: number;
  seenStoragePaths: string[];
  usedZipPaths: string[];
  pendingImages: PendingImageDesc[];
  pendingTypeImages: PendingTypeImageDesc[];
  md5State: IncrementalMd5State;
  stagedParts: StagedPartMeta[];
  stageSeq: number;
  stageAckedOffset: number;
  totalBytes?: number;
  cdOffset?: number;
  cdSize?: number;
  expectedMd5?: string;
  manifestSha?: string;
  targetUploaded?: boolean;
  uploadedCreatedTime?: string;
}

const LOCK_RENEW_INTERVAL_MS = 25_000;

function rethrowFencedLockError(e: unknown): never {
  if (e instanceof HttpErr) throw e;
  const m = String((e as Error)?.message || e);
  if (/job_lock_lost/.test(m)) {
    throw new HttpErr('job_lock_lost', 'انتهت ملكية القفل أو استحوذت خطوة أخرى على المهمة — أُلغي التحديث لمنع فقدان نقطة الاستئناف', 409);
  }
  if (/concurrent_step_conflict/.test(m)) {
    throw new HttpErr('concurrent_step_conflict', 'تعارض إصدار حالة المهمة أثناء التنفيذ المتزامن', 409);
  }
  throw e;
}

async function runFenced<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    rethrowFencedLockError(e);
  }
}

class ZipStepWriter {
  private tailChunks: Uint8Array[] = [];
  private tailByteLen = 0;
  zipOffset: number;
  driveAckedOffset: number;
  cdEntries: ZipCdEntry[];
  manifestItems: any[];
  cursor: ZipCursor;
  readonly usedPaths: Set<string>;
  readonly seenStorage: Set<string>;
  readonly dosTime: number;
  readonly dosDate: number;

  constructor(
    private store: Store,
    private jobId: string,
    private scope: ScopeSpec,
    public resumableUri: string | null,
    public driveFileId: string | null,
    initTail: Uint8Array,
    zipOffset: number,
    driveAckedOffset: number,
    cdEntries: ZipCdEntry[],
    manifestItems: any[],
    cursor: ZipCursor,
    public lockToken: string,
    public stateVersion: number | null = null,
    private nowFn: () => Date | null = () => null,
  ) {
    if (initTail.length) {
      this.tailChunks.push(initTail);
      this.tailByteLen = initTail.length;
    }
    this.zipOffset = zipOffset;
    this.driveAckedOffset = driveAckedOffset;
    this.cdEntries = cdEntries;
    this.manifestItems = manifestItems;
    this.cursor = cursor;
    this.cursor.stagedParts = Array.isArray(cursor.stagedParts) ? cursor.stagedParts : [];
    this.cursor.stageSeq = Number(cursor.stageSeq || 0);
    this.cursor.stageAckedOffset = Number(cursor.stageAckedOffset || 0);
    this.usedPaths = new Set(cursor.usedZipPaths || []);
    this.seenStorage = new Set(cursor.seenStoragePaths || []);
    const dt = dosDateTime(new Date(cursor.zipTimeIso));
    this.dosTime = dt.dosTime;
    this.dosDate = dt.dosDate;
  }

  tailLength() {
    return this.tailByteLen;
  }

  joinedTail(): Uint8Array {
    if (this.tailByteLen === 0) return new Uint8Array(0);
    if (this.tailChunks.length === 1) return this.tailChunks[0];
    const out = new Uint8Array(this.tailByteLen);
    let pos = 0;
    for (const ch of this.tailChunks) {
      out.set(ch, pos);
      pos += ch.length;
    }
    this.tailChunks = [out];
    return out;
  }

  consumeTailFront(count: number) {
    if (count <= 0) return;
    const joined = this.joinedTail();
    const rest = joined.subarray(count);
    this.tailChunks = rest.length ? [new Uint8Array(rest)] : [];
    this.tailByteLen = rest.length;
  }

  appendRaw(raw: Uint8Array) {
    if (!raw.length) return;
    this.tailChunks.push(raw);
    this.tailByteLen += raw.length;
    this.zipOffset += raw.length;
    this.cursor.md5State = md5StreamUpdate(this.cursor.md5State, raw);
  }

  async saveCheckpoint() {
    this.cursor.seenStoragePaths = [...this.seenStorage];
    this.cursor.usedZipPaths = [...this.usedPaths];
    const tail = this.joinedTail();
    const payload = {
      format: 'zip',
      scope: this.scope,
      resumable_uri: this.resumableUri,
      drive_file_id: this.driveFileId,
      zip_offset: this.zipOffset,
      drive_acked_offset: this.driveAckedOffset,
      tail_b64: b64Encode(tail),
      cd_entries: this.cdEntries,
      manifest_items: this.manifestItems,
      cursor: this.cursor,
    };
    if (!this.lockToken || !this.lockToken.trim()) {
      throw new HttpErr('job_lock_lost', 'رمز قفل الخطوة مفقود — أُلغي التحديث لمنع الكتابة غير المحمية', 409);
    }
    this.stateVersion = await runFenced(() => this.store.zipStateSaveFenced(
      this.jobId,
      payload,
      this.lockToken,
      this.stateVersion,
      this.nowFn(),
    ));
  }

  async appendEntry(desiredPath: string, uncompressed: Uint8Array, method: 0 | 8, meta: Record<string, any>) {
    const zipPath = ensureUniqueZipPath(desiredPath, this.usedPaths);
    const entryCrc = crc32(uncompressed);
    const shaHex = await sha256(uncompressed);
    const payload = method === 8 ? await deflateRaw(uncompressed) : uncompressed;
    const entry: ZipCdEntry = {
      name: zipPath,
      method,
      crc32: entryCrc,
      compSize: payload.length,
      uncompSize: uncompressed.length,
      offset: this.zipOffset,
      dosTime: this.dosTime,
      dosDate: this.dosDate,
    };
    const lfh = buildLocalFileHeader(entry);
    this.appendRaw(lfh);
    this.appendRaw(payload);
    this.cdEntries.push(entry);
    this.manifestItems.push({
      ...meta,
      zipPath,
      method,
      size: uncompressed.length,
      compSize: payload.length,
      crc32: crc32Hex(entryCrc),
      sha256: shaHex,
    });
  }

  // تفريغ أجزاء متوازنة إلى _staging/<jobId>/ لتفادي تراكم البايتات في الذاكرة أو القاعدة
  async flushStage(vault: StorageVault, stagePartBytes: number, flushAllRemainder = false) {
    while (this.tailByteLen >= stagePartBytes || (flushAllRemainder && this.tailByteLen > 0)) {
      await this.saveCheckpoint();
      const sendLen = this.tailByteLen >= stagePartBytes ? stagePartBytes : this.tailByteLen;
      const slice = new Uint8Array(this.joinedTail().subarray(0, sendLen));
      const seq = this.cursor.stageSeq + 1;
      const partPath = `${STAGE_PREFIX}${this.jobId}/part-${String(seq).padStart(5, '0')}.bin`;
      const partSha = await sha256(slice);
      await vault.putObject(partPath, slice, 'application/octet-stream', true);
      const start = this.cursor.stageAckedOffset;
      this.cursor.stageSeq = seq;
      this.cursor.stagedParts.push({ seq, path: partPath, start, end: start + sendLen, size: sendLen, sha256: partSha });
      this.cursor.stageAckedOffset = start + sendLen;
      this.consumeTailFront(sendLen);
      await this.saveCheckpoint();
    }
  }
}

async function readStagedWindow(vault: StorageVault, stagedParts: StagedPartMeta[], start: number, len: number): Promise<Uint8Array> {
  const out = new Uint8Array(len);
  const end = start + len;
  let pos = 0;
  for (const part of stagedParts) {
    if (part.end <= start || part.start >= end) continue;
    const overlapStart = Math.max(start, part.start);
    const overlapEnd = Math.min(end, part.end);
    if (overlapStart !== start + pos) {
      throw new HttpErr('resumable_session_lost', `فجوة في أجزاء التحضير المؤقتة عند الإزاحة ${start + pos}`, 410);
    }
    const localStart = overlapStart - part.start;
    const localEnd = overlapEnd - part.start - 1;
    const expectedLen = overlapEnd - overlapStart;
    const fullPart = localStart === 0 && localEnd === part.size - 1;
    const slice = fullPart
      ? await vault.download(part.path, true)
      : await vault.downloadRange(part.path, localStart, localEnd, true);
    if (slice.length !== expectedLen) {
      throw new HttpErr('zip_verify_failed', `اختلاف حجم جزء التحضير (${part.path}): ${slice.length} != ${expectedLen}`, 422);
    }
    if (fullPart && part.sha256 && (await sha256(slice)) !== part.sha256) {
      throw new HttpErr('zip_verify_failed', `تلف بصمة SHA256 لجزء التحضير المؤقت (${part.path})`, 422);
    }
    out.set(slice, pos);
    pos += slice.length;
  }
  if (pos !== len) {
    throw new HttpErr('resumable_session_lost', `نقص بايتات القراءة من أجزاء التحضير (${pos}/${len})`, 410);
  }
  return out;
}

export async function verifyZipInStorage(
  vault: StorageVault,
  storagePath: string,
  totalBytes: number,
  expectedMd5: string,
  cdEntries: ZipCdEntry[],
  cdOffset: number,
  cdSize: number,
  manifestSha?: string,
  opts: { cdChunkBytes?: number } = {},
) {
  const meta = await vault.headObject(storagePath);
  if (!meta) {
    throw new HttpErr('zip_verify_failed', 'فشل التحقق: ملف ZIP المرفوع غير موجود في Supabase Storage', 422);
  }
  if (meta.size !== totalBytes) {
    throw new HttpErr('size_mismatch', `فشل التحقق: حجم ملف ZIP في التخزين (${meta.size}) لا يطابق الحجم الفعلي (${totalBytes})`, 422);
  }
  if (meta.md5Checksum && expectedMd5 && meta.md5Checksum.toLowerCase() !== expectedMd5.toLowerCase()) {
    throw new HttpErr('checksum_mismatch', 'فشل التحقق: بصمة Content-MD5 من التخزين لا تطابق الأصل', 422);
  }
  const sig = await vault.downloadRange(storagePath, 0, Math.min(3, totalBytes - 1));
  if (sig.length < 4 || sig[0] !== 0x50 || sig[1] !== 0x4b || sig[2] !== 0x03 || sig[3] !== 0x04) {
    throw new HttpErr('zip_verify_failed', 'فشل التحقق: ترويسة ملف ZIP الأولى غير صالحة', 422);
  }

  const fetchRange = (s: number, e: number) => vault.downloadRange(storagePath, s, e);
  const tailStart = Math.max(0, totalBytes - 65557);
  const tail = await fetchRange(tailStart, totalBytes - 1);
  let eocd;
  try {
    eocd = parseEocdFromTail(tail, tailStart, totalBytes);
  } catch (e) {
    if (e instanceof HttpErr) throw e;
    throw new HttpErr('zip_verify_failed', 'فشل التحقق من سجل EOCD لملف ZIP: ' + (e as Error).message, 422);
  }
  if (eocd.totalEntries !== cdEntries.length || eocd.cdOffset !== cdOffset || eocd.cdSize !== cdSize) {
    throw new HttpErr('zip_verify_failed', `فشل التحقق: بيانات الفهرس المركزي (EOCD) غير متطابقة (${eocd.totalEntries}/${cdEntries.length})`, 422);
  }

  let manCd: ZipCdEntry | null = null;
  let checkedCount = 0;
  try {
    await streamRemoteCentralDirectory(
      eocd,
      tail,
      tailStart,
      fetchRange,
      (b, idx) => {
        const a = cdEntries[idx];
        if (!a || a.name !== b.name || (a.crc32 >>> 0) !== (b.crc32 >>> 0) || a.compSize !== b.compSize || a.offset !== b.offset) {
          throw new HttpErr('zip_verify_failed', `فشل التحقق: بصمة أو إزاحة الإدخال ${a?.name || b.name} غير متطابقة`, 422);
        }
        if (b.name === 'manifest.json') manCd = b;
        checkedCount++;
      },
      opts.cdChunkBytes,
    );
  } catch (e) {
    if (e instanceof HttpErr) throw e;
    throw new HttpErr('zip_verify_failed', 'فشل التحقق من سجلات Central Directory عبر Range: ' + (e as Error).message, 422);
  }
  if (checkedCount !== cdEntries.length) {
    throw new HttpErr('zip_verify_failed', 'فشل التحقق: عدد إدخالات ZIP غير متطابق', 422);
  }
  if (!manCd) {
    throw new HttpErr('zip_verify_failed', 'فشل التحقق: ملف manifest.json غير موجود في الفهرس المركزي', 422);
  }
  const foundManCd: ZipCdEntry = manCd;
  const dir: RemoteZipDirectory = {
    totalSize: totalBytes,
    eocd,
    entries: [foundManCd],
    entryMap: new Map([[foundManCd.name, foundManCd]]),
  };
  let manRes;
  try {
    manRes = await readRemoteZipEntry(dir, foundManCd, fetchRange, { verifyCrc: true, computeSha256: true });
  } catch (e) {
    if (e instanceof HttpErr) throw e;
    throw new HttpErr('zip_verify_failed', 'فشل التحقق من manifest.json عبر Range: ' + (e as Error).message, 422);
  }
  if (manifestSha && manRes.sha256 !== manifestSha.toLowerCase()) {
    throw new HttpErr('checksum_mismatch', 'فشل التحقق: بصمة manifest.json المستخرج من Storage لا تطابق الأصل', 422);
  }
  return meta;
}

async function cleanupStagingParts(vault: StorageVault, parts: StagedPartMeta[] | undefined) {
  if (!parts || !parts.length) return;
  try {
    await vault.deletePaths(parts.map((p) => p.path));
  } catch { /* تنظيف أفضل جهد ولا يفشل النسخة المكتملة */ }
}

async function cleanupFailedTargetZip(vault: StorageVault, targetPath: string | null | undefined): Promise<boolean> {
  if (!targetPath) return true;
  try {
    safeStoragePath(targetPath, false);
    return await vault.deletePaths([targetPath]);
  } catch {
    return false;
  }
}

async function completeZipJob(
  c: Ctx,
  job: any,
  scope: ScopeSpec,
  cursor: ZipCursor,
  storagePath: string,
  createdTime: string,
  totalBytes: number,
  expectedMd5: string,
  cdCount: number,
  manifestSha: string,
  lockToken: string,
  expectedVersion: number | null,
) {
  const doneMeta = {
    ...(job.meta || {}),
    format: 'zip',
    provider: 'supabase-storage',
    bucket: ARCHIVE_BUCKET(),
    scope,
    fileName: cursor.fileName,
    driveFileId: storagePath,
    storagePath,
    createdTime: createdTime || c.now().toISOString(),
    size: totalBytes,
    md5: expectedMd5,
    manifestSha256: manifestSha,
    cdCount,
    counts: cursor.counts,
    totals: { qty: cursor.qtyTotal },
    skipped: cursor.counts.skipped,
    verified: true,
  };
  await runFenced(() => c.store.jobPatchFenced(job.id, lockToken, expectedVersion, {
    status: 'done',
    error: null,
    files_done: cdCount,
    files_total: cdCount,
    bytes_done: totalBytes,
    bytes_total: totalBytes,
    finished_at: c.now().toISOString(),
    meta: doneMeta,
  }, true, lockClock(c)));
  const yearVal = scope.year ?? null;
  await c.store.notify('ok', `تم إنشاء حزمة ZIP وحفظها في التخزين`, `${cursor.fileName} · ${(totalBytes / 1048576).toFixed(2)} MB` + (cursor.counts.skipped ? ` · ${cursor.counts.skipped} عنصر متخطى` : ''), yearVal ?? undefined);
  await c.store.event('drive.backup.zip', yearVal, job.created_by, job.created_by_name, {
    jobId: job.id, driveFileId: storagePath, storagePath, fileName: cursor.fileName, size: totalBytes, scope, counts: cursor.counts,
  });
  const st = (await c.store.kvGet('drive.state')) || {};
  st.lastSuccess = c.now().toISOString();
  st.lastZipSuccess = { at: st.lastSuccess, fileName: cursor.fileName, driveFileId: storagePath, storagePath, size: totalBytes };
  if (yearVal) st.lastSuccessYear = yearVal;
  if (scope.source === 'archive' && yearVal) {
    st.archBacked = st.archBacked || {};
    const a = await c.store.archiveInfo(yearVal);
    if (a) st.archBacked[yearVal] = a.content_hash;
  }
  await c.store.kvSet('drive.state', st);
}

async function zipBackupStart(
  c: Ctx,
  rawScope: any,
  trigger: 'manual' | 'schedule' | 'retry',
  user: { id: string | null; name: string },
  retryOf?: string,
) {
  const scope = parseScope(rawScope);
  if (scope.source === 'archive' && !(await c.store.archiveInfo(scope.year!))) {
    throw new HttpErr('not_archived', 'هذه السنة غير مؤرشفة بعد — أنشئ الأرشيف أولاً أو انسخ من البيانات الحيّة', 409);
  }
  const vault = vaultOf(c);
  const bCheck = await vault.checkBucket();
  if (!bCheck.ok) {
    throw new HttpErr('storage_not_ready', bCheck.error || `مخزن ${ARCHIVE_BUCKET()} غير جاهز`, 412);
  }
  const summary = await c.store.scopeSummary(scope);
  const cObj = summary?.counts || {};
  const matchedRows = scope.tables.reduce((acc, t) => acc + Number(cObj[t] || 0), 0);
  if (matchedRows === 0) {
    throw new HttpErr('no_data', 'لا توجد بيانات مطابقة للنطاق المحدد', 404);
  }

  const nowDt = c.now();
  const zipTimeIso = nowDt.toISOString();
  const st = stamp(nowDt);
  const fileName = zipFileName(scope, st);
  const targetPath = archiveZipPath(scope, fileName);
  const streamHash = await c.store.scopeStreamHash(scope);

  const jobId = await c.store.jobCreate({
    kind: 'backup',
    year: scope.year ?? null,
    source: scope.source,
    trigger,
    status: 'pending',
    started_at: zipTimeIso,
    created_by: user.id,
    created_by_name: user.name,
    retry_of: retryOf ?? null,
    files_total: 0,
    bytes_total: 0,
    meta: { format: 'zip', provider: 'supabase-storage', bucket: ARCHIVE_BUCKET(), stamp: st, fileName, targetPath, scope, expectedCounts: cObj },
  });

  const cursor: ZipCursor = {
    phase: 'init',
    zipTimeIso,
    stamp: st,
    fileName,
    targetPath,
    streamHash,
    afterTbl: null,
    afterSeason: null,
    afterId: null,
    rowsDone: false,
    fileSeq: { daily: 0, log: 0, models: 0, settings: 0, summary: 0 },
    counts: { summary: 0, models: 0, daily: 0, log: 0, settings: 0, images: 0, oldImages: 0, typeImages: 0, skipped: 0 },
    qtyTotal: 0,
    seenStoragePaths: [],
    usedZipPaths: [],
    pendingImages: [],
    pendingTypeImages: [],
    md5State: md5StreamInit(),
    stagedParts: [],
    stageSeq: 0,
    stageAckedOffset: 0,
  };

  await c.store.zipStateUpsert(jobId, {
    format: 'zip',
    scope,
    resumable_uri: `staged://${jobId}`,
    drive_file_id: targetPath,
    zip_offset: 0,
    drive_acked_offset: 0,
    tail_b64: '',
    cd_entries: [],
    manifest_items: [],
    cursor,
  });
  return jobId;
}

type ZipStepOpts = {
  maxEntriesPerStep?: number;
  pageSize?: number;
  stagePartBytes?: number;
  tusChunkBytes?: number;
  directPutMax?: number;
};

const inFlightBackupSteps = new Set<string>();

async function withBackupJobLock<T>(
  c: Ctx,
  jobId: string,
  budgetMs: number,
  fn: (lockToken: string, renewLock: () => Promise<void>) => Promise<T>,
): Promise<T> {
  if (inFlightBackupSteps.has(jobId)) {
    throw new HttpErr('job_locked', 'خطوة أخرى قيد التنفيذ حالياً لهذه المهمة', 409);
  }
  inFlightBackupSteps.add(jobId);
  const lockToken = crypto.randomUUID();
  const ttlMs = Math.max(budgetMs + 30_000, 120_000);
  let acquired = false;
  try {
    acquired = await c.store.jobLockAcquire(jobId, lockToken, ttlMs, lockClock(c));
    if (!acquired) {
      throw new HttpErr('job_locked', 'خطوة أخرى قيد التنفيذ حالياً لهذه المهمة في مسار آخر', 409);
    }
    const renewLock = async () => {
      const still = await c.store.jobLockAcquire(jobId, lockToken, ttlMs, lockClock(c));
      if (!still) {
        throw new HttpErr('job_lock_lost', 'انتهت ملكية قفل الخطوة أثناء التنفيذ', 409);
      }
    };
    return await fn(lockToken, renewLock);
  } finally {
    inFlightBackupSteps.delete(jobId);
    if (acquired) {
      await c.store.jobLockRelease(jobId, lockToken).catch(() => false);
    }
  }
}

async function zipBackupStep(c: Ctx, job: any, budgetMs = STEP_BUDGET_MS, stepOpts: ZipStepOpts = {}) {
  if (job.status === 'done') return job;
  return await withBackupJobLock(c, job.id, budgetMs, async (lockToken, renewLock) => {
    const freshJob = await c.store.jobGet(job.id);
    if (!freshJob) throw new HttpErr('not_found', 'المهمة غير موجودة', 404);
    if (freshJob.status === 'done') return freshJob;
    job = freshJob;

    const st = await c.store.zipStateGet(job.id);
    if (!st || !st.cursor) throw new HttpErr('not_found', 'حالة استكمال ZIP غير موجودة لهذه المهمة', 404);

    const scope = parseScope(st.scope);
    const cursor: ZipCursor = st.cursor;
    const cdEntries: ZipCdEntry[] = Array.isArray(st.cd_entries) ? st.cd_entries : [];
    const manifestItems: any[] = Array.isArray(st.manifest_items) ? st.manifest_items : [];
    const tail = st.tail_b64 ? b64Decode(String(st.tail_b64)) : new Uint8Array(0);
    const zipOffset = Number(st.zip_offset || 0);
    const driveAckedOffset = Number(st.drive_acked_offset || 0);
    const initVersion = st.step_version !== undefined && st.step_version !== null ? Number(st.step_version) : 0;

    const t0 = Date.now();
    let lastRenewAt = t0;
    const maxEntries = stepOpts.maxEntriesPerStep ?? Number.MAX_SAFE_INTEGER;
    const pageLimit = Math.max(1, Math.min(stepOpts.pageSize ?? 250, 2000));
    const stagePartBytes = stepOpts.stagePartBytes ?? DEFAULT_STAGE_PART_BYTES;
    const tusChunkBytes = stepOpts.tusChunkBytes ?? TUS_CHUNK_SIZE;
    const directPutMax = stepOpts.directPutMax ?? DIRECT_PUT_MAX;
    let entriesAdded = 0;

    const vault = vaultOf(c);
    const targetPath = cursor.targetPath || st.drive_file_id || archiveZipPath(scope, cursor.fileName);

    const writer = new ZipStepWriter(
      c.store, job.id, scope, st.resumable_uri ?? null, targetPath,
      tail, zipOffset, driveAckedOffset, cdEntries, manifestItems, cursor,
      lockToken, initVersion, () => lockClock(c),
    );

    const maybeRenew = async () => {
      if (Date.now() - lastRenewAt >= 25_000) {
        await renewLock();
        lastRenewAt = Date.now();
      }
    };

    try {
      await c.store.jobUpdate(job.id, { status: 'running', error: null });
      const overBudget = () => (entriesAdded >= maxEntries) || (Date.now() - t0 >= budgetMs);

      // 1) المرحلة الأولى: README.txt
      if (cursor.phase === 'init') {
        const readme = enc.encode(buildReadmeText(scope, cursor.zipTimeIso, String(job.created_by_name || ''), cursor.fileName));
        await writer.appendEntry('README.txt', readme, 8, { kind: 'readme' });
        entriesAdded++;
        cursor.phase = 'rows';
        await writer.flushStage(vault, stagePartBytes);
      }

      // 2) المرحلة الثانية: تدفق الجداول بصفحات Keyset منظّمة
      while (cursor.phase === 'rows' && !overBudget()) {
        await maybeRenew();
        const page = await c.store.scopeRowsPage(scope, { tbl: cursor.afterTbl, season: cursor.afterSeason, id: cursor.afterId }, pageLimit);
        if (!page.length) {
          cursor.rowsDone = true;
          cursor.phase = 'images';
          break;
        }

        let idx = 0;
        while (idx < page.length && !overBudget()) {
          const tbl = page[idx].tbl;
          const batch: any[] = [];
          let approxJsonLen = 2;
          while (idx < page.length && page[idx].tbl === tbl && batch.length < ZIP_JSON_MAX_ROWS) {
            const r = page[idx];
            const itemObj = { season: r.season, id: r.id, data: r.data };
            const itemStrLen = JSON.stringify(itemObj).length + 2;
            if (batch.length > 0 && approxJsonLen + itemStrLen > ZIP_JSON_MAX_BYTES) break;
            batch.push(itemObj);
            approxJsonLen += itemStrLen;
            idx++;
            if (tbl === 'summary') {
              const d = r.data || {};
              cursor.qtyTotal += d.days && typeof d.days === 'object'
                ? Object.values(d.days).reduce((acc: number, v: any) => acc + (Number(v) || 0), 0)
                : Number(d.q) || 0;
            } else if (tbl === 'models' && scope.includeImages && r.data && typeof r.data === 'object') {
              const code = String(r.data.code || '');
              if (r.data.img && typeof r.data.img === 'object') {
                for (const slot of IMG_SLOTS) {
                  const p = r.data.img[slot];
                  if (typeof p === 'string' && p.trim() && !writer.seenStorage.has(p)) {
                    writer.seenStorage.add(p);
                    cursor.pendingImages.push({ storagePath: p, modelId: r.id, code, season: r.season, slot, isOld: false });
                  }
                }
              }
              const permitP = r.data.permitImg && typeof r.data.permitImg === 'object'
                ? r.data.permitImg.main
                : (typeof r.data.permitImg === 'string' ? r.data.permitImg : null);
              if (typeof permitP === 'string' && permitP.trim() && !writer.seenStorage.has(permitP)) {
                writer.seenStorage.add(permitP);
                cursor.pendingImages.push({ storagePath: permitP, modelId: r.id, code, season: r.season, slot: 'permit', isOld: false });
              }
              if (Array.isArray(r.data.imgOld)) {
                for (let oi = 0; oi < r.data.imgOld.length; oi++) {
                  const p = r.data.imgOld[oi];
                  if (typeof p === 'string' && p.trim() && !writer.seenStorage.has(p)) {
                    writer.seenStorage.add(p);
                    cursor.pendingImages.push({ storagePath: p, modelId: r.id, code, season: r.season, slot: `old_${oi + 1}`, isOld: true });
                  }
                }
              }
            } else if (tbl === 'settings' && scope.includeImages && r.data && typeof r.data.imgs === 'object' && r.data.imgs) {
              for (const [typeKey, rawVal] of Object.entries(r.data.imgs)) {
                if (typeof rawVal === 'string' && rawVal.trim()) {
                  cursor.pendingTypeImages.push({ season: r.season, settingsId: r.id, typeKey, rawVal });
                }
              }
            }
          }

          const seq = (cursor.fileSeq[tbl] = (cursor.fileSeq[tbl] || 0) + 1);
          const entryPath = `data/${tbl}-${String(seq).padStart(4, '0')}.json`;
          const jsonBytes = enc.encode(JSON.stringify(batch));
          await writer.appendEntry(entryPath, jsonBytes, 8, { kind: 'json', tbl, rowCount: batch.length });
          (cursor.counts as any)[tbl] = ((cursor.counts as any)[tbl] || 0) + batch.length;
          const lastWritten = batch[batch.length - 1];
          cursor.afterTbl = tbl;
          cursor.afterSeason = lastWritten.season;
          cursor.afterId = lastWritten.id;
          entriesAdded++;
          await writer.flushStage(vault, stagePartBytes);
        }
      }

      // 3) المرحلة الثالثة: صور الموديلات (img + imgOld) بلا إعادة ضغط (STORE = 0)
      while (cursor.phase === 'images' && !overBudget()) {
        await maybeRenew();
        if (!cursor.pendingImages.length) {
          cursor.phase = 'type_images';
          break;
        }
        const desc = cursor.pendingImages[0];
        const linkMap = await c.store.modelImageLinksGet([desc.storagePath]);
        const physPath = linkMap.get(desc.storagePath)?.physical_path ?? desc.storagePath;
        const bytes = await c.store.storageGet(physPath);
        if (!bytes) {
          cursor.counts.skipped++;
          writer.manifestItems.push({
            kind: 'skipped', itemKind: 'image', sourcePath: desc.storagePath,
            modelId: desc.modelId, season: desc.season, slot: desc.slot, isOld: desc.isOld, reason: 'الصورة غير موجودة في التخزين (Storage)',
          });
        } else {
          const imgInfo = detectImageMime(bytes, desc.storagePath);
          if (!imgInfo) {
            cursor.counts.skipped++;
            writer.manifestItems.push({
              kind: 'skipped', itemKind: 'image', sourcePath: desc.storagePath,
              modelId: desc.modelId, season: desc.season, slot: desc.slot, isOld: desc.isOld, reason: 'تنسيق صورة غير مدعوم أو ملف فارغ',
            });
          } else {
            let rel = sanitizeZipRelativePath(desc.storagePath);
            if (!/\.[a-z0-9]{2,5}$/i.test(rel)) rel += '.' + imgInfo.ext;
            await writer.appendEntry('images/' + rel, bytes, 0, {
              kind: 'image', storagePath: desc.storagePath, modelId: desc.modelId, code: desc.code,
              season: desc.season, slot: desc.slot, isOld: desc.isOld, mime: imgInfo.mime,
            });
            if (desc.isOld) cursor.counts.oldImages++;
            else cursor.counts.images++;
          }
        }
        cursor.pendingImages.shift();
        entriesAdded++;
        await writer.flushStage(vault, stagePartBytes);
      }

      // 4) المرحلة الرابعة: صور الأنواع من settings.imgs بصيغة ثنائية
      while (cursor.phase === 'type_images' && !overBudget()) {
        await maybeRenew();
        if (!cursor.pendingTypeImages.length) {
          cursor.phase = 'finalize';
          break;
        }
        const ti = cursor.pendingTypeImages[0];
        const decoded = decodeDataImageUri(ti.rawVal);
        if ('error' in decoded) {
          cursor.counts.skipped++;
          writer.manifestItems.push({
            kind: 'skipped', itemKind: 'type_image', season: ti.season, settingsId: ti.settingsId,
            typeKey: ti.typeKey, reason: decoded.error,
          });
        } else {
          const rel = `type-images/${safeZipSegment(ti.season)}/${safeZipSegment(ti.typeKey)}.${decoded.ext}`;
          await writer.appendEntry(rel, decoded.bytes, 0, {
            kind: 'type_image', season: ti.season, settingsId: ti.settingsId, typeKey: ti.typeKey, mime: decoded.mime,
          });
          cursor.counts.typeImages++;
        }
        cursor.pendingTypeImages.shift();
        entriesAdded++;
        await writer.flushStage(vault, stagePartBytes);
      }

      // 5) إغلاق ZIP مرة واحدة فقط (manifest.json + Central Directory + EOCD) ثم الانتقال الحتمي إلى commit_init
      if (cursor.phase === 'finalize' && !overBudget()) {
        await maybeRenew();
        const currentHash = await c.store.scopeStreamHash(scope);
        if (currentHash !== cursor.streamHash) {
          throw new HttpErr('concurrent_modification', 'تغيّرت البيانات أثناء تجهيز حزمة ZIP — تعذّر ضمان اتساق اللقطة، أعد المحاولة', 409);
        }

        const manifestObj = {
          format: 'silio-zip-archive',
          version: 2,
          app: 'silio',
          jobId: job.id,
          scope,
          createdAt: cursor.zipTimeIso,
          createdBy: job.created_by_name,
          streamHash: cursor.streamHash,
          counts: cursor.counts,
          totals: { qty: cursor.qtyTotal },
          dataFiles: writer.manifestItems.filter((x) => x.kind === 'json'),
          images: writer.manifestItems.filter((x) => x.kind === 'image'),
          typeImages: writer.manifestItems.filter((x) => x.kind === 'type_image'),
          skipped: writer.manifestItems.filter((x) => x.kind === 'skipped'),
          entriesCount: writer.cdEntries.length + 1,
        };
        const manifestBytes = enc.encode(JSON.stringify(manifestObj, null, 2));
        const manifestSha = await sha256(manifestBytes);
        await writer.appendEntry('manifest.json', manifestBytes, 8, { kind: 'manifest' });

        const cdOffset = writer.zipOffset;
        const { bytes: cdAndEocd, cdSize } = buildCentralDirectoryAndEocd(writer.cdEntries, cdOffset);
        writer.appendRaw(cdAndEocd);
        const totalBytes = writer.zipOffset;
        const expectedMd5 = md5StreamDigest(cursor.md5State);

        cursor.totalBytes = totalBytes;
        cursor.cdOffset = cdOffset;
        cursor.cdSize = cdSize;
        cursor.expectedMd5 = expectedMd5;
        cursor.manifestSha = manifestSha;
        // الانتقال الحتمي إلى commit_init وحفظه قبل أي عملية شبكة/TUS حتى لا تتكرر manifest.json أو CD/EOCD إطلاقاً
        cursor.phase = 'commit_init';
        entriesAdded++;
        await writer.saveCheckpoint();
        await c.store.jobUpdate(job.id, { bytes_total: totalBytes, meta: { ...(job.meta || {}), phase: cursor.phase, cdOffset, cdSize, totalBytes } });
      }

      // 5.5) تجهيز الرفع (مباشر للحزم <= directPutMax أو تفريغ آخر _staging ثم فتح جلسة TUS)
      if (cursor.phase === 'commit_init') {
        await maybeRenew();
        const totalBytes = Number(cursor.totalBytes || writer.zipOffset);

        if (cursor.stagedParts.length === 0 && totalBytes <= directPutMax && writer.tailLength() === totalBytes) {
          cursor.targetUploaded = true;
          await writer.saveCheckpoint();
          const finalBytes = writer.joinedTail();
          const uploaded = await vault.putObject(targetPath, finalBytes, 'application/zip', { allowStaging: false, upsert: true });
          cursor.uploadedCreatedTime = uploaded.createdTime;
          cursor.phase = 'verify';
          await writer.saveCheckpoint();
        } else {
          await writer.flushStage(vault, stagePartBytes, true);
          if (!writer.resumableUri || !writer.resumableUri.startsWith('http')) {
            cursor.targetUploaded = true;
            await writer.saveCheckpoint();
            const tusUrl = await vault.tusOpen(targetPath, totalBytes, 'application/zip');
            writer.resumableUri = tusUrl;
            writer.driveAckedOffset = 0;
          }
          cursor.phase = 'commit';
          await writer.saveCheckpoint();
        }
      }

      // 6) مرحلة الاعتماد المتدرج TUS (آمنة عند الانقطاع مع التحقق من Origin وHEAD Offset Reconciliation)
      if (cursor.phase === 'commit') {
        await maybeRenew();
        const totalBytes = Number(cursor.totalBytes || writer.zipOffset);
        const cdOffset = Number(cursor.cdOffset || 0);
        const cdSize = Number(cursor.cdSize || 0);
        if (!writer.resumableUri || !writer.resumableUri.startsWith('http')) {
          throw new HttpErr('resumable_session_lost', 'رابط جلسة TUS مفقود لرفع الحزمة', 410);
        }
        vault.validateTusSessionUrl(writer.resumableUri);

        if (writer.driveAckedOffset < totalBytes) {
          const q = await vault.tusHead(writer.resumableUri);
          if (q.status === 'lost') {
            throw new HttpErr('resumable_session_lost', 'انتهت جلسة الرفع المتدرج TUS في التخزين', 410);
          }
          if (q.acked < writer.driveAckedOffset) {
            throw new HttpErr('resumable_session_lost', `تعارض موضع TUS في التخزين (${q.acked} < ${writer.driveAckedOffset})`, 410);
          }
          if (q.acked > writer.driveAckedOffset) {
            writer.driveAckedOffset = q.acked;
            await writer.saveCheckpoint();
          }

          while (writer.driveAckedOffset < totalBytes && !overBudget()) {
            await maybeRenew();
            const winStart = writer.driveAckedOffset;
            const winLen = Math.min(tusChunkBytes, totalBytes - winStart);
            const chunkBytes = await readStagedWindow(vault, cursor.stagedParts, winStart, winLen);
            cursor.targetUploaded = true;
            await writer.saveCheckpoint();
            const res = await vault.tusPatchChunk(writer.resumableUri, winStart, chunkBytes, totalBytes);
            writer.driveAckedOffset = res.acked;
            entriesAdded++;
            await writer.saveCheckpoint();
            await c.store.jobUpdate(job.id, {
              status: 'running',
              files_done: writer.cdEntries.length,
              bytes_done: writer.driveAckedOffset,
              bytes_total: totalBytes,
              meta: { ...(job.meta || {}), phase: cursor.phase, cdOffset, cdSize, totalBytes, counts: cursor.counts },
            });
          }
        }

        if (writer.driveAckedOffset >= totalBytes) {
          cursor.phase = 'verify';
          await writer.saveCheckpoint();
        }
      }

      // 7) مرحلة التحقق النهائي عبر Range قبل اعتماد النسخة في السجل وحذف _staging/
      if (cursor.phase === 'verify') {
        await maybeRenew();
        const totalBytes = Number(cursor.totalBytes || writer.zipOffset);
        const expectedMd5 = String(cursor.expectedMd5 || '');
        const cdOffset = Number(cursor.cdOffset || 0);
        const cdSize = Number(cursor.cdSize || 0);
        const manifestSha = cursor.manifestSha;
        const verifiedMeta = await verifyZipInStorage(vault, targetPath, totalBytes, expectedMd5, writer.cdEntries, cdOffset, cdSize, manifestSha);
        cursor.phase = 'done';
        await cleanupStagingParts(vault, cursor.stagedParts);
        await completeZipJob(
          c, job, scope, cursor, targetPath,
          verifiedMeta.createdTime || cursor.uploadedCreatedTime || c.now().toISOString(),
          totalBytes, expectedMd5, writer.cdEntries.length, String(manifestSha || ''),
          lockToken, writer.stateVersion,
        );
        return await c.store.jobGet(job.id);
      }

      // نهاية الخطوة المؤقتة: حفظ المتبقي والعودة بحالة running
      await writer.saveCheckpoint();
      await c.store.jobUpdate(job.id, {
        status: 'running',
        files_done: writer.cdEntries.length,
        bytes_done: cursor.phase === 'commit' ? writer.driveAckedOffset : cursor.stageAckedOffset,
        meta: {
          ...(job.meta || {}),
          phase: cursor.phase,
          stagedParts: cursor.stagedParts.length,
          counts: cursor.counts,
          pendingImages: cursor.pendingImages.length,
        },
      });
      return await c.store.jobGet(job.id);
    } catch (e) {
      const code = e instanceof HttpErr ? e.code : 'zip_step_error';
      if (code === 'job_locked' || code === 'job_lock_lost' || code === 'concurrent_step_conflict') {
        throw e;
      }
      const msg = e instanceof HttpErr ? e.message : String((e as Error).message || e);
      const fatal = ['concurrent_modification', 'resumable_session_lost', 'resumable_origin_mismatch', 'checksum_mismatch', 'size_mismatch', 'zip_verify_failed', 'invalid_chunk_alignment', 'storage_limit', 'not_found'].includes(code)
        || /^zip_/.test(msg);
      const nextStatus = fatal ? 'failed' : 'partial';
      let targetDeleted = true;
      if (fatal) {
        await cleanupStagingParts(vault, cursor.stagedParts);
        if (cursor.targetUploaded || cursor.phase === 'verify') {
          targetDeleted = await cleanupFailedTargetZip(vault, targetPath);
        }
      }
      const errMeta = {
        ...(job.meta || {}),
        phase: cursor.phase,
        ...(!targetDeleted && cursor.targetUploaded ? { failedTargetCleanupPending: targetPath } : {}),
      };
      await c.store.jobUpdate(job.id, {
        status: nextStatus,
        error: `${code}: ${msg}`.slice(0, 450),
        finished_at: c.now().toISOString(),
        meta: errMeta,
      });
      await c.store.notify('err', 'تعطّل إنشاء حزمة ZIP', msg.slice(0, 220), scope.year ?? undefined);
      await c.store.event('drive.backup.failed', scope.year ?? null, job.created_by, job.created_by_name, { jobId: job.id, code, fatal, targetDeleted, error: msg.slice(0, 250) });
      return await c.store.jobGet(job.id);
    }
  });
}

async function zipBackupRetry(c: Ctx, job: any, user: { id: string | null; name: string }, trigger: 'manual' | 'retry') {
  const st = await c.store.zipStateGet(job.id);
  const fatal = /concurrent_modification|resumable_session_lost|resumable_origin_mismatch|checksum_mismatch|size_mismatch|zip_verify_failed|storage_limit|not_found|zip_/.test(String(job.error || ''))
    || st?.cursor?.phase === 'done';
  if (job.status === 'failed' || fatal || !st || !st.resumable_uri) {
    const scope = job.meta?.scope || st?.scope;
    const newId = await zipBackupStart(c, scope, trigger === 'manual' ? 'retry' : trigger, user, job.id);
    await c.store.jobUpdate(job.id, {
      status: 'failed',
      error: (job.error || '') + ' — أُعيدت في مهمة جديدة',
      meta: { ...(job.meta || {}), retriedByJobId: newId },
    });
    return newId;
  }
  const attempts = Number(job.meta?.retryAttempts || 0) + 1;
  await c.store.jobUpdate(job.id, { status: 'running', error: null, finished_at: null, meta: { ...(job.meta || {}), retryAttempts: attempts } });
  return job.id;
}

function parseZipMetaFromPath(path: string, name: string) {
  // silio-backup-2026-live-20261109-120000.zip أو silio-backup-all-winter-live-... أو range
  const ym = path.match(/^zips\/(\d{4})\//) || name.match(/^silio-backup-(\d{4})-/);
  const sm = name.match(/-(summer|winter)-/);
  const srcM = name.match(/-(live|archive)-\d{8}-\d{6}\.zip$/i);
  const mode = ym ? 'year' : sm ? 'season' : /_to_/.test(name) ? 'range' : null;
  return {
    mode,
    year: ym ? Number(ym[1]) : null,
    season: sm ? sm[1] : null,
    source: srcM ? srcM[1] : null,
  };
}

async function isApprovedUnregisteredZip(vault: StorageVault, meta: StorageObjMeta): Promise<boolean> {
  try {
    let totalSize = Number(meta.size || 0);
    if (!Number.isFinite(totalSize) || totalSize < 22) {
      const h = await vault.headObject(meta.path);
      if (!h || h.size < 22) return false;
      totalSize = h.size;
    }
    const fetchRange = (s: number, e: number) => vault.downloadRange(meta.path, s, e);
    const sig = await fetchRange(0, 3);
    if (sig.length < 4 || sig[0] !== 0x50 || sig[1] !== 0x4b || sig[2] !== 0x03 || sig[3] !== 0x04) {
      return false;
    }
    const dir = await readRemoteZipDirectory(totalSize, fetchRange);
    const manEntry = dir.entryMap.get('manifest.json');
    if (!manEntry) return false;
    const manRes = await readRemoteZipEntry(dir, manEntry, fetchRange, { verifyCrc: true, computeSha256: false });
    const man = JSON.parse(dec.decode(manRes.bytes));
    const issues: string[] = [];
    validateManifestCompat(man, issues);
    return issues.length === 0;
  } catch {
    return false;
  }
}

async function listZipBackups(c: Ctx) {
  const vault = vaultOf(c);
  const bCheck = await vault.checkBucket();
  if (!bCheck.ok) {
    throw new HttpErr('storage_not_ready', bCheck.error || `مخزن ${ARCHIVE_BUCKET()} غير جاهز`, 412);
  }
  const [files, zipJobs] = await Promise.all([
    vault.listAll(''),
    c.store.zipJobsIndex(),
  ]);
  // أحدث حالة مسجلة لكل مسار حزمة ZIP (مرتبة تنازلياً حسب created_at)
  const latestJobByPath = new Map<string, any>();
  for (const j of zipJobs) {
    const m = j?.meta || {};
    for (const p of [m.storagePath, m.driveFileId, m.targetPath]) {
      if (typeof p === 'string' && p && !latestJobByPath.has(p)) {
        latestJobByPath.set(p, j);
      }
    }
  }
  const out: any[] = [];
  for (const f of files) {
    if (f.path.startsWith(STAGE_PREFIX)) continue;
    if (!/\.zip$/i.test(f.name) && f.mimeType !== 'application/zip') continue;

    const tracked = latestJobByPath.get(f.path);
    if (tracked) {
      const m = tracked.meta || {};
      const expectedSize = m.size !== undefined ? Number(m.size) : Number(f.size || 0);
      if (tracked.status !== 'done' || m.verified === false || (Number(f.size || 0) > 0 && expectedSize !== Number(f.size))) {
        continue; // مرفوض: نسخة فاشلة أو قيد الإنشاء أو لم تجتز التحقق النهائي
      }
    } else {
      const okUnreg = await isApprovedUnregisteredZip(vault, f);
      if (!okUnreg) continue; // مرفوض: ملف ZIP غير معتمد أو تالف أو لا يحمل manifest قياسي سليم
    }

    const parsed = parseZipMetaFromPath(f.path, f.name);
    out.push({
      format: 'zip',
      driveFileId: f.path,
      storagePath: f.path,
      name: f.name,
      size: Number(f.size || 0),
      createdTime: f.createdTime,
      mode: parsed.mode,
      year: parsed.year,
      season: parsed.season,
      source: parsed.source,
      complete: true,
    });
  }
  return out.sort((a, b) => (a.createdTime < b.createdTime ? 1 : -1));
}

function fnBaseUrl(reqUrl: URL): string {
  const configured = env('PUBLIC_FUNCTION_URL').trim();
  if (configured) return configured.replace(/\/$/, '');
  const sbUrl = env('SUPABASE_URL').trim();
  if (sbUrl) return sbUrl.replace(/\/$/, '') + '/functions/v1/drive-archive';
  return `${reqUrl.origin}${reqUrl.pathname.replace(/\/(?:callback|download-zip)?\/?$/, '')}`;
}

function contentDispositionAttachment(fileName: string): string {
  const safeAscii = fileName.replace(/[^\x20-\x7e]|["\\;]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

async function createDownloadToken(c: Ctx, _req: Request, url: URL, body: any, user: { id: string; name: string }) {
  const rawId = String(body.driveFileId || body.storagePath || '').trim();
  if (!rawId) throw new HttpErr('invalid_argument', 'مسار ملف الحزمة مطلوب', 400);
  const path = safeStoragePath(rawId, false);
  const vault = vaultOf(c);
  const meta = await vault.headObject(path);
  if (!meta) throw new HttpErr('not_found', 'ملف الحزمة غير موجود في التخزين', 404);
  if (!/\.zip$/i.test(meta.name) && meta.mimeType !== 'application/zip') {
    throw new HttpErr('forbidden', 'هذا الملف لا ينتمي لحزم ZIP المصرح بتنزيلها', 403);
  }
  const fileName = String(body.fileName || meta.name || 'silio-backup.zip').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
  const fileSize = body.fileSize !== undefined ? Number(body.fileSize) : Number(meta.size || 0);
  const ttlSeconds = body.ttlSeconds !== undefined ? Number(body.ttlSeconds) : 120;
  const rawToken = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const tokenHash = await sha256(enc.encode(rawToken));
  const created = await c.store.downloadTokenCreate({
    tokenHash,
    driveFileId: meta.path,
    fileName,
    mimeType: 'application/zip',
    fileSize,
    createdBy: user.id,
    ttlSeconds,
  });
  await c.store.event('drive.zip.download_token', null, user.id, user.name, { driveFileId: meta.path, storagePath: meta.path, fileName });
  return {
    ok: true,
    token: rawToken,
    downloadUrl: `${fnBaseUrl(url)}/download-zip?token=${encodeURIComponent(rawToken)}`,
    fileName: created.fileName,
    fileSize,
    expiresAt: created.expiresAt,
  };
}

async function downloadZipByToken(c: Ctx, req: Request, url: URL): Promise<Response> {
  const rawToken = url.searchParams.get('token') || '';
  if (!rawToken || rawToken.length < 16) {
    throw new HttpErr('invalid_token', 'رابط التنزيل غير صالح', 400);
  }
  const tokenHash = await sha256(enc.encode(rawToken));
  const tok = await c.store.downloadTokenConsume(tokenHash);
  if (!tok) {
    throw new HttpErr('token_invalid_or_expired', 'انتهت صلاحية رابط التنزيل أو تم استخدامه بالفعل', 410);
  }
  const vault = vaultOf(c);
  const upstream = await vault.downloadStream(tok.driveFileId);
  const headers: Record<string, string> = {
    ...corsHeaders(req),
    'Content-Type': tok.mimeType || 'application/zip',
    'Content-Disposition': contentDispositionAttachment(tok.fileName || 'silio-backup.zip'),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (tok.fileSize) headers['Content-Length'] = String(tok.fileSize);
  return new Response(upstream.body, { status: 200, headers });
}

// ======================================================================
//  بناء حزمة النسخة (V1 التقليدية)
// ======================================================================
const IMG_SLOTS = ['full', 'top', 'bottom', 'main'];
export function imagesOf(rows: Row[]) {
  const out: { path: string; name: string; code: string; slot: string; season: string; modelId: string }[] = [], seen = new Set<string>();
  for (const r of rows) {
    if (r.tbl !== 'models' || !r.data || typeof r.data !== 'object') continue;
    if (r.data.img && typeof r.data.img === 'object') {
      for (const slot of IMG_SLOTS) {
        const p = r.data.img[slot];
        if (typeof p !== 'string' || !p || seen.has(p)) continue;
        seen.add(p);
        const tail = p.split('/').pop()!.replace(/\.[a-z0-9]+$/i, '');
        out.push({ path: p, name: `${clean(r.data.code || r.id)}__${slot}__${clean(tail)}.jpg`, code: String(r.data.code || ''), slot, season: r.season, modelId: r.id });
      }
    }
    const pp = r.data.permitImg && typeof r.data.permitImg === 'object'
      ? r.data.permitImg.main
      : (typeof r.data.permitImg === 'string' ? r.data.permitImg : null);
    if (typeof pp === 'string' && pp && !seen.has(pp)) {
      seen.add(pp);
      const tail = pp.split('/').pop()!.replace(/\.[a-z0-9]+$/i, '');
      out.push({ path: pp, name: `${clean(r.data.code || r.id)}__permit__${clean(tail)}.jpg`, code: String(r.data.code || ''), slot: 'permit', season: r.season, modelId: r.id });
    }
  }
  return out;
}
async function buildPackage(c: Ctx, year: number, source: 'archive' | 'live', by: string) {
  const rows = await c.store.yearRows(year, source);
  if (!rows.length) throw new HttpErr('no_data', source === 'archive' ? 'لا توجد لقطة أرشيف لهذه السنة' : 'لا توجد بيانات لهذه السنة', 404);
  rows.sort((a, b) => (a.tbl + a.season + a.id < b.tbl + b.season + b.id ? -1 : 1));
  const images = imagesOf(rows).map((i) => ({ path: i.path, name: i.name, code: i.code, slot: i.slot }));
  const counts = { summary: 0, models: 0, log: 0, images: images.length } as Record<string, number>;
  let qty = 0; const summary = rows.filter((r) => r.tbl === 'summary');
  for (const r of rows) if (r.tbl in counts) counts[r.tbl]++;
  for (const r of summary) { const d = r.data || {}; qty += d.days && typeof d.days === 'object' ? Object.values(d.days).reduce((s: number, v: any) => s + (Number(v) || 0), 0) : Number(d.q) || 0; }
  const body = { counts, rows, images };
  const checksum = await sha256(enc.encode(JSON.stringify(body)));
  const pkg = { format: 'silio-archive-package', version: 1, app: 'silio', year, source, createdAt: c.now().toISOString(), createdBy: by, totals: { qty }, checksum, ...body };
  return { pkg, images: imagesOf(rows) };
}

// ======================================================================
//  النسخ الاحتياطي (V1 المتوافق في Storage)
// ======================================================================
type Img = ReturnType<typeof imagesOf>[number];
async function backupStart(c: Ctx, year: number, source: 'archive' | 'live', trigger: 'manual' | 'schedule' | 'retry', user: { id: string | null; name: string }, retryOf?: string) {
  if (!Number.isInteger(year) || year < 2000 || year > 2200) throw new HttpErr('invalid_argument', 'سنة غير صالحة');
  if (source === 'archive' && !(await c.store.archiveInfo(year))) throw new HttpErr('not_archived', 'هذه السنة غير مؤرشفة بعد — أنشئ الأرشيف أولاً أو انسخ احتياطياً من البيانات الحيّة', 409);
  const vault = vaultOf(c);
  const bCheck = await vault.checkBucket();
  if (!bCheck.ok) throw new HttpErr('storage_not_ready', bCheck.error || `مخزن ${ARCHIVE_BUCKET()} غير جاهز`, 412);
  const { pkg, images } = await buildPackage(c, year, source, user.name);
  const bytes = enc.encode(JSON.stringify(pkg)), st = stamp(c.now());
  const dataSha = await sha256(bytes);
  const jobId = await c.store.jobCreate({
    kind: 'backup', year, source, trigger, status: 'running', started_at: c.now().toISOString(), created_by: user.id, created_by_name: user.name, retry_of: retryOf ?? null,
    files_total: 0, bytes_total: bytes.length, meta: { provider: 'supabase-storage', bucket: ARCHIVE_BUCKET(), stamp: st, dataSha256: dataSha, counts: pkg.counts, totals: pkg.totals },
  });
  const v1Tag = `${st}-${jobId.slice(0, 8)}`;
  const files: any[] = [];
  const jsonName = source === 'archive' ? `backup-${year}-${st}-archive.json` : `backup-${year}-${st}-live.json`;
  if (source === 'archive') files.push({ path: `data/${v1Tag}/archive-${year}.json`, kind: 'json', folder_key: 'data', drive_name: `archive-${year}.json`, status: 'pending' });
  files.push({ path: `backup/${jsonName}`, kind: 'json', folder_key: 'backup', drive_name: jsonName, status: 'pending' });
  for (const im of images) files.push({ path: `images/${im.name}`, kind: 'image', folder_key: 'images', drive_name: im.name, status: 'pending', source_path: im.path });
  await c.store.filesInsert(jobId, files);
  await c.store.jobUpdate(jobId, { files_total: files.length + 1 });   // +1 = ملف manifest النهائي
  // ملفات JSON أولاً في هذا الطلب نفسه (تبقى الصور للخطوات)
  for (const f of files.filter((x) => x.kind === 'json')) await uploadOne(c, vault, jobId, year, f, bytes, 'application/json');
  await finishIfDone(c, vault, jobId);
  return jobId;
}

async function verifyUploadedV1Object(vault: StorageVault, objPath: string, bytes: Uint8Array, sha: string, m5: string, serverMd5: string | null) {
  if (serverMd5) {
    if (serverMd5.toLowerCase() !== m5.toLowerCase()) {
      throw new HttpErr('checksum_mismatch', 'فشل التحقق: بصمة Content-MD5 لملف V1 لا تطابق الأصل', 422);
    }
    return;
  }
  const stored = await vault.download(objPath);
  if (stored.length !== bytes.length || (await sha256(stored)) !== sha) {
    throw new HttpErr('checksum_mismatch', 'فشل التحقق: بصمة SHA-256 للملف المرفوع لا تطابق الأصل', 422);
  }
}

async function uploadOne(c: Ctx, vault: StorageVault, jobId: string, year: number, f: any, bytes: Uint8Array, mime: string): Promise<boolean> {
  const sha = await sha256(bytes), m5 = await md5(bytes);
  try {
    let objPath = `v1/${year}/${f.path}`;
    const matchesExisting = async (candidatePath: string, ex: StorageObjMeta): Promise<boolean> => {
      if (ex.size !== bytes.length) return false;
      if (ex.md5Checksum && ex.md5Checksum.toLowerCase() === m5.toLowerCase()) return true;
      const stored = await vault.download(candidatePath);
      return stored.length === bytes.length && (await sha256(stored)) === sha;
    };

    if (f.kind === 'image') {
      const exBase = await vault.headObject(objPath);
      if (!exBase) {
        const up = await vault.putObject(objPath, bytes, mime, { allowStaging: false, upsert: false });
        await verifyUploadedV1Object(vault, objPath, bytes, sha, m5, up.md5Checksum);
      } else if (!(await matchesExisting(objPath, exBase))) {
        // الصورة تغيّرت مقارنة بنسخة سابقة: نكتب تحت مسار معنون بالمحتوى كي لا نُتلف النسخ الأقدم
        const versionedPath = `v1/${year}/images/v_${sha.slice(0, 12)}/${f.drive_name}`;
        objPath = versionedPath;
        const exVer = await vault.headObject(versionedPath);
        if (!exVer || !(await matchesExisting(versionedPath, exVer))) {
          const up = await vault.putObject(versionedPath, bytes, mime, { allowStaging: false, upsert: false });
          await verifyUploadedV1Object(vault, versionedPath, bytes, sha, m5, up.md5Checksum);
        }
      }
    } else {
      const ex = await vault.headObject(objPath);
      if (!ex || !(await matchesExisting(objPath, ex))) {
        const up = await vault.putObject(objPath, bytes, mime, { allowStaging: false, upsert: false });
        await verifyUploadedV1Object(vault, objPath, bytes, sha, m5, up.md5Checksum);
      }
    }

    await c.store.fileUpdate(jobId, f.path, { status: 'done', size: bytes.length, sha256: sha, md5: m5, drive_file_id: objPath, error: null });
    return true;
  } catch (e) {
    const j = await c.store.filesList(jobId); const prev = j.find((x) => x.path === f.path);
    await c.store.fileUpdate(jobId, f.path, { status: 'failed', error: String((e as Error).message).slice(0, 400), attempts: (prev?.attempts || 0) + 1 });
    return false;
  }
}

// تقدّم المهمة بدفعة صور ضمن ميزانية زمنية (أو خطوة بث ZIP). آمن للاستدعاء المتكرر ومقفل ذرّياً ضد التزامن.
async function backupStep(c: Ctx, jobId: string, budgetMs = STEP_BUDGET_MS, zipOpts: ZipStepOpts = {}) {
  const job = await c.store.jobGet(jobId);
  if (!job || job.kind !== 'backup') throw new HttpErr('not_found', 'المهمة غير موجودة', 404);
  if (job.status === 'done') return job;
  if (job.meta?.format === 'zip') return await zipBackupStep(c, job, budgetMs, zipOpts);
  return await withBackupJobLock(c, jobId, budgetMs, async (_lockToken, renewLock) => {
    const fresh = await c.store.jobGet(jobId);
    if (!fresh) throw new HttpErr('not_found', 'المهمة غير موجودة', 404);
    if (fresh.status === 'done') return fresh;
    const t0 = Date.now();
    let lastRenewAt = t0;
    const vault = vaultOf(c);
    await c.store.jobUpdate(jobId, { status: 'running' });
    const files = await c.store.filesList(jobId);
    const pendingImgs = files.filter((x) => x.kind === 'image' && x.status === 'pending');
    const linkMap = await c.store.modelImageLinksGet(pendingImgs.map((x) => String(x.source_path || '')).filter(Boolean));
    for (const f of pendingImgs) {
      if (Date.now() - t0 > budgetMs) break;
      if (Date.now() - lastRenewAt >= 25_000) {
        await renewLock();
        lastRenewAt = Date.now();
      }
      const physPath = linkMap.get(String(f.source_path || ''))?.physical_path ?? f.source_path;
      const bytes = await c.store.storageGet(physPath);
      if (!bytes) { await c.store.fileUpdate(jobId, f.path, { status: 'skipped', error: 'الصورة غير موجودة في Storage' }); continue; }
      await uploadOne(c, vault, jobId, fresh.year, f, bytes, 'image/jpeg');
    }
    await finishIfDone(c, vault, jobId);
    return await c.store.jobGet(jobId);
  });
}

const isV1ManifestPath = (p: string) => /^backup\/manifest(?:$|-)/.test(String(p || ''));

async function finishIfDone(c: Ctx, vault: StorageVault, jobId: string) {
  const job = await c.store.jobGet(jobId); const files = await c.store.filesList(jobId);
  const pend = files.filter((f) => f.status === 'pending' && !isV1ManifestPath(f.path));
  const fail = files.filter((f) => f.status === 'failed' && !isV1ManifestPath(f.path));
  const done = files.filter((f) => f.status === 'done' && !isV1ManifestPath(f.path)), skipped = files.filter((f) => f.status === 'skipped');
  const bytesDone = done.reduce((s, f) => s + Number(f.size || 0), 0);
  await c.store.jobUpdate(jobId, { files_done: done.length, bytes_done: bytesDone });
  if (pend.length) return;                                   // ما زال هناك عمل: الخطوة التالية
  if (fail.length) {
    await c.store.jobUpdate(jobId, { status: 'partial', error: `فشل رفع ${fail.length} ملف: ${fail[0].error}`, finished_at: c.now().toISOString() });
    await c.store.notify('err', `فشل النسخ الاحتياطي لسنة ${job.year}`, `لم يكتمل رفع ${fail.length} من ${files.length - 1} ملف. افتح سجل النسخ وأعد المحاولة.`, job.year);
    await c.store.event('drive.backup.failed', job.year, job.created_by, job.created_by_name, { jobId, failed: fail.length });
    return;
  }
  // كل الملفات جاهزة: ملف manifest هو علامة اكتمال النسخة (آخر ملف يُرفع)
  const man = {
    format: 'silio-backup-manifest', version: 1, jobId, year: job.year, source: job.source, createdAt: job.meta?.stamp, createdBy: job.created_by_name,
    counts: job.meta?.counts, totals: job.meta?.totals, dataSha256: job.meta?.dataSha256,
    files: done.map((f) => ({ path: f.path, kind: f.kind, folder: f.folder_key, name: f.drive_name, size: Number(f.size), sha256: f.sha256, md5: f.md5, driveFileId: f.drive_file_id, source: f.source_path || null })),
    skipped: skipped.map((f) => ({ path: f.path, name: f.drive_name, source: f.source_path, reason: f.error })),
  };
  const bytes = enc.encode(JSON.stringify(man, null, 1)), name = `manifest-${job.year}-${job.meta?.stamp}-${job.source}.json`;
  const mf = { path: `backup/${name}`, kind: 'json', folder_key: 'backup', drive_name: name, status: 'pending' };
  const existingMf = files.find((f) => f.path === mf.path);
  if (!existingMf) {
    await c.store.filesInsert(jobId, [mf]);
  } else if (existingMf.status !== 'pending') {
    await c.store.fileUpdate(jobId, mf.path, { status: 'pending', error: null });
  }
  const ok = await uploadOne(c, vault, jobId, job.year, mf, bytes, 'application/json');
  if (!ok) {
    await c.store.jobUpdate(jobId, { status: 'partial', error: 'تعذّر رفع ملف manifest', finished_at: c.now().toISOString() });
    await c.store.notify('err', `فشل النسخ الاحتياطي لسنة ${job.year}`, 'اكتملت الملفات لكن تعذّر رفع ملف التحقق النهائي. أعد المحاولة.', job.year);
    return;
  }
  const sz = bytesDone + bytes.length;
  await c.store.jobUpdate(jobId, { status: 'done', error: null, files_done: done.length + 1, bytes_done: sz, bytes_total: sz, finished_at: c.now().toISOString(), meta: { ...job.meta, skipped: skipped.length, manifest: name } });
  await c.store.notify('ok', `تم النسخ الاحتياطي لسنة ${job.year}`, `${done.length + 1} ملف · ${(sz / 1048576).toFixed(2)} MB` + (skipped.length ? ` · ${skipped.length} صورة غير موجودة في التخزين` : ''), job.year);
  await c.store.event('drive.backup', job.year, job.created_by, job.created_by_name, { jobId, files: done.length + 1, bytes: sz, source: job.source, trigger: job.trigger });
  const st = (await c.store.kvGet('drive.state')) || {};
  st.lastSuccess = c.now().toISOString(); st.lastSuccessYear = job.year;
  if (job.source === 'archive') { st.archBacked = st.archBacked || {}; const a = await c.store.archiveInfo(job.year); if (a) st.archBacked[job.year] = a.content_hash; }
  await c.store.kvSet('drive.state', st);
}

// إعادة المحاولة: محمية بقفل ذرّي على مستوى المهمة لمنع تكرار Retry عند النقر المزدوج أو تداخل tick().
async function backupRetry(c: Ctx, jobId: string, user: { id: string | null; name: string }, trigger: 'manual' | 'retry' = 'manual') {
  if (!jobId) throw new HttpErr('not_found', 'المهمة غير موجودة', 404);
  const pre = await c.store.jobGet(jobId);
  if (!pre || pre.kind !== 'backup') throw new HttpErr('not_found', 'المهمة غير موجودة', 404);
  return await withBackupJobLock(c, jobId, STEP_BUDGET_MS, async () => {
    const job = await c.store.jobGet(jobId);
    if (!job || job.kind !== 'backup') throw new HttpErr('not_found', 'المهمة غير موجودة', 404);
    if (job.status === 'done') throw new HttpErr('already_done', 'هذه النسخة مكتملة', 409);
    if (job.status === 'running' || job.status === 'pending') {
      throw new HttpErr('retry_in_progress', 'إعادة المحاولة قيد التنفيذ حالياً لهذه المهمة', 409);
    }
    if (job.meta?.retriedByJobId || /— أُعيدت في مهمة جديدة$/.test(String(job.error || ''))) {
      throw new HttpErr('already_retried', 'أُعيدت هذه المهمة بالفعل في مهمة جديدة', 409);
    }
    if (job.meta?.format === 'zip') return await zipBackupRetry(c, job, user, trigger);
    const files = await c.store.filesList(jobId), failed = files.filter((f) => f.status === 'failed');
    if (failed.some((f) => f.kind === 'json' && !isV1ManifestPath(f.path)) || !files.length) {
      const id = await backupStart(c, job.year, job.source, trigger === 'manual' ? 'retry' : trigger, user, jobId);
      await c.store.jobUpdate(jobId, {
        status: 'failed',
        error: (job.error || '') + ' — أُعيدت في مهمة جديدة',
        meta: { ...(job.meta || {}), retriedByJobId: id },
      });   // تُغلق القديمة كي لا تُعاد مرتين
      return id;
    }
    for (const f of failed) await c.store.fileUpdate(jobId, f.path, { status: 'pending', error: null });
    await c.store.jobUpdate(jobId, { status: 'running', error: null, finished_at: null });
    return jobId;
  });
}

// ======================================================================
//  فحص واستعادة حزم ZIP عبر HTTP Range وتجهيز تصدير Excel
// ======================================================================
function isZipStorageFile(meta: any): boolean {
  const nm = String(meta?.name || meta?.path || '').toLowerCase();
  const mt = String(meta?.mimeType || '').toLowerCase();
  return nm.endsWith('.zip') || mt === 'application/zip';
}

function summarizeRowForPreview(tbl: string, r: any) {
  const d = r?.data || {};
  if (tbl === 'summary') {
    const q = d.days && typeof d.days === 'object'
      ? Object.values(d.days).reduce((s: number, v: any) => s + (Number(v) || 0), 0)
      : Number(d.q) || 0;
    return { season: r.season, id: r.id, d: d.d || '', m: d.m || '', t: d.t || '', g: d.g || '', c: d.c || '', q };
  }
  if (tbl === 'models') {
    return {
      season: r.season, id: r.id, code: d.code || '', type: d.type || '', kind: d.kind || '',
      cycles: Array.isArray(d.cycles) ? d.cycles.length : 0,
      oldImgs: Array.isArray(d.imgOld) ? d.imgOld.length : 0,
    };
  }
  if (tbl === 'log') {
    return { season: r.season, id: r.id, batch: d.batch || r.id, d: d.d || '', rows: Array.isArray(d.rows) ? d.rows.length : 0 };
  }
  if (tbl === 'daily') {
    const cnt = Array.isArray(d.items) ? d.items.length : 1;
    return { season: r.season, id: r.id, d: d.d || '', m: d.m || '', items: cnt, q: Number(d.q) || 0 };
  }
  return {
    season: r.season, id: r.id,
    types: Array.isArray(d.types) ? d.types.length : 0,
    typeImages: d.imgs && typeof d.imgs === 'object' ? Object.keys(d.imgs).length : 0,
  };
}

function validateManifestCompat(man: any, issues: string[]) {
  if (!man || typeof man !== 'object') {
    issues.push('بيانات manifest غير صالحة');
    return;
  }
  if (man.format !== 'silio-zip-archive' || Number(man.version) !== 2 || (man.app && man.app !== 'silio')) {
    issues.push(`إصدار أو صيغة حزمة ZIP غير متوافقة: ${man.format || '?'} v${man.version ?? '?'}`);
  }
  const sc = man.scope;
  if (!sc || typeof sc !== 'object' || !['year', 'season', 'range'].includes(sc.mode)) {
    issues.push('نطاق البيانات داخل manifest غير متوافق أو تالف');
  } else if (!Array.isArray(sc.tables) || sc.tables.length === 0 || sc.tables.some((t: any) => !ALL_SCOPE_TABLES.includes(t))) {
    issues.push('قائمة الجداول داخل manifest تحتوي قيماً غير مدعومة');
  }
}

async function inspectZipInternal(c: Ctx, vault: StorageVault, meta: StorageObjMeta, opts: { verifyPayloads?: boolean } = {}) {
  const verifyPayloads = opts.verifyPayloads !== false;
  const totalSize = Number(meta.size || 0);
  const issues: string[] = [];
  const baseMeta = {
    format: 'zip' as const,
    driveFileId: meta.path,
    storagePath: meta.path,
    name: meta.name,
    size: totalSize,
    createdTime: meta.createdTime || null,
  };

  const fetchRange = (start: number, end: number) => vault.downloadRange(meta.path, start, end);
  let dir: RemoteZipDirectory;
  try {
    dir = await readRemoteZipDirectory(totalSize, fetchRange);
  } catch (e) {
    issues.push('فشل قراءة بنية ZIP عبر Range: ' + (e as Error).message);
    return {
      report: {
        ...baseMeta, ok: false, compatible: false, version: null, issues,
        scope: null, year: null, season: null, source: null, createdAt: null, createdBy: null,
        counts: {}, totals: {}, files: { total: 0, images: 0, oldImages: 0, typeImages: 0, imagesOk: 0, verifiedCount: 0 },
        skippedImages: 0, skipped: [], archiveExists: false, live: {}, preview: {},
        imagesStatus: { total: 0, existing: 0, missing: 0, typeImages: 0 },
      },
      dir: null as RemoteZipDirectory | null,
      man: null as any,
    };
  }

  const manEntry = dir.entryMap.get('manifest.json');
  if (!manEntry) {
    issues.push('ملف manifest.json مفقود داخل أرشيف ZIP');
    return {
      report: {
        ...baseMeta, ok: false, compatible: false, version: null, issues,
        scope: null, year: null, season: null, source: null, createdAt: null, createdBy: null,
        counts: {}, totals: {}, files: { total: dir.entries.length, images: 0, oldImages: 0, typeImages: 0, imagesOk: 0, verifiedCount: 0 },
        skippedImages: 0, skipped: [], archiveExists: false, live: {}, preview: {},
        imagesStatus: { total: 0, existing: 0, missing: 0, typeImages: 0 },
      },
      dir,
      man: null,
    };
  }

  let man: any = null;
  try {
    const manRes = await readRemoteZipEntry(dir, manEntry, fetchRange, { verifyCrc: true, computeSha256: true });
    man = JSON.parse(dec.decode(manRes.bytes));
  } catch (e) {
    issues.push('ملف manifest.json تالف أو غير صالح: ' + (e as Error).message);
  }

  validateManifestCompat(man, issues);
  if (!man || typeof man !== 'object') {
    return {
      report: {
        ...baseMeta, ok: false, compatible: false, version: null, issues,
        scope: null, year: null, season: null, source: null, createdAt: null, createdBy: null,
        counts: {}, totals: {}, files: { total: dir.entries.length, images: 0, oldImages: 0, typeImages: 0, imagesOk: 0, verifiedCount: 0 },
        skippedImages: 0, skipped: [], archiveExists: false, live: {}, preview: {},
        imagesStatus: { total: 0, existing: 0, missing: 0, typeImages: 0 },
      },
      dir,
      man: null,
    };
  }

  const dataFiles: any[] = Array.isArray(man.dataFiles) ? man.dataFiles : [];
  const manImages: any[] = Array.isArray(man.images) ? man.images : [];
  const manTypeImages: any[] = Array.isArray(man.typeImages) ? man.typeImages : [];
  const expectedSet = new Set<string>(['README.txt', 'manifest.json']);
  for (const x of [...dataFiles, ...manImages, ...manTypeImages]) {
    if (x?.zipPath) expectedSet.add(String(x.zipPath));
  }

  // اكتشاف الملفات المفقودة أو غير المتوقعة
  for (const exp of expectedSet) {
    if (!dir.entryMap.has(exp)) {
      issues.push(`ملف مفقود داخل الأرشيف: ${exp}`);
    }
  }
  for (const cd of dir.entries) {
    if (!expectedSet.has(cd.name)) {
      issues.push(`ملف غير متوقع خارج manifest داخل الأرشيف: ${cd.name}`);
    }
  }

  // مطابقة أحجام وCRC32 الفهرس مع manifest
  for (const item of [...dataFiles, ...manImages, ...manTypeImages]) {
    const cd = dir.entryMap.get(String(item.zipPath || ''));
    if (!cd) continue;
    if (item.size !== undefined && cd.uncompSize !== Number(item.size)) {
      issues.push(`حجم غير متطابق في الفهرس للملف ${item.zipPath}: ${cd.uncompSize} != ${item.size}`);
    }
    if (item.compSize !== undefined && cd.compSize !== Number(item.compSize)) {
      issues.push(`حجم مضغوط غير متطابق للملف ${item.zipPath}: ${cd.compSize} != ${item.compSize}`);
    }
    if (item.crc32 && crc32Hex(cd.crc32) !== String(item.crc32).toLowerCase()) {
      issues.push(`بصمة CRC32 غير متطابقة في الفهرس للملف ${item.zipPath}`);
    }
  }

  let verifiedCount = 1; // manifest.json verified
  if (dir.entryMap.has('README.txt')) {
    try {
      await readRemoteZipEntry(dir, dir.entryMap.get('README.txt')!, fetchRange, { verifyCrc: true, computeSha256: false });
      verifiedCount++;
    } catch (e) {
      issues.push('ملف README.txt تالف: ' + (e as Error).message);
    }
  }

  const live: Record<string, { total: number; missing: number; same: number; differ: number }> = {};
  const preview: Record<string, any[]> = {};
  for (const t of (man.scope?.tables || []) as string[]) {
    if (ALL_SCOPE_TABLES.includes(t as ScopeTable)) {
      live[t] = { total: 0, missing: 0, same: 0, differ: 0 };
      preview[t] = [];
    }
  }

  // التحقق من كل ملف بيانات + حساب الفروقات مع الحية + بناء المعاينة بدون تحميل الأرشيف كاملاً
  for (const df of dataFiles) {
    const entry = dir.entryMap.get(String(df.zipPath || ''));
    if (!entry) continue;
    try {
      const res = await readRemoteZipEntry(dir, entry, fetchRange, { verifyCrc: true, computeSha256: true });
      if (df.sha256 && res.sha256 !== String(df.sha256).toLowerCase()) {
        issues.push(`بصمة SHA256 لا تطابق لملف البيانات: ${df.zipPath}`);
        continue;
      }
      let rows: any[];
      try {
        rows = JSON.parse(dec.decode(res.bytes));
      } catch {
        issues.push(`ملف البيانات ليس JSON صالحاً: ${df.zipPath}`);
        continue;
      }
      if (!Array.isArray(rows)) {
        issues.push(`بنية JSON غير صالحة في: ${df.zipPath}`);
        continue;
      }
      if (df.rowCount !== undefined && rows.length !== Number(df.rowCount)) {
        issues.push(`عدد الصفوف لا يطابق manifest في ${df.zipPath}: ${rows.length} != ${df.rowCount}`);
      }
      verifiedCount++;

      const tbl = String(df.tbl || '');
      if (ALL_SCOPE_TABLES.includes(tbl as ScopeTable)) {
        if (!live[tbl]) live[tbl] = { total: 0, missing: 0, same: 0, differ: 0 };
        if (!preview[tbl]) preview[tbl] = [];
        for (const r of rows) {
          if (preview[tbl].length < 5) preview[tbl].push(summarizeRowForPreview(tbl, r));
        }
        const typedRows: Row[] = rows.map((r) => ({ tbl, season: String(r.season || ''), id: String(r.id || ''), data: r.data }));
        const ex = await c.store.liveExisting(tbl, typedRows);
        for (const r of typedRows) {
          const cur = ex.get(r.season + '|' + r.id);
          live[tbl].total++;
          if (cur === undefined) live[tbl].missing++;
          else if (JSON.stringify(cur) === JSON.stringify(r.data)) live[tbl].same++;
          else live[tbl].differ++;
        }
      }
    } catch (e) {
      issues.push((e as Error).message);
    }
  }

  let imagesOk = 0, existingImgs = 0, missingImgs = 0;
  const imgLinkMap = await c.store.modelImageLinksGet(manImages.map((i) => String(i?.storagePath || '')).filter(Boolean));
  for (const im of manImages) {
    const entry = dir.entryMap.get(String(im.zipPath || ''));
    if (!entry) continue;
    if (im.storagePath) {
      if (!isSafeModelStoragePath(im.storagePath)) {
        issues.push(`مسار تخزين غير آمن للصورة في manifest: ${im.storagePath}`);
        continue;
      }
      const linked = imgLinkMap.get(im.storagePath);
      const targetCheck = linked ? linked.physical_path : im.storagePath;
      if (await c.store.storageHas(targetCheck)) existingImgs++;
      else missingImgs++;
    }
    if (!verifyPayloads) {
      imagesOk++;
      continue;
    }
    try {
      const res = await readRemoteZipEntry(dir, entry, fetchRange, { verifyCrc: true, computeSha256: true });
      if (im.sha256 && res.sha256 !== String(im.sha256).toLowerCase()) {
        issues.push(`بصمة SHA256 لا تطابق للصورة: ${im.zipPath}`);
      } else {
        imagesOk++;
        verifiedCount++;
      }
    } catch (e) {
      issues.push((e as Error).message);
    }
  }

  for (const ti of manTypeImages) {
    const entry = dir.entryMap.get(String(ti.zipPath || ''));
    if (!entry) continue;
    if (!verifyPayloads) continue;
    try {
      const res = await readRemoteZipEntry(dir, entry, fetchRange, { verifyCrc: true, computeSha256: true });
      if (ti.sha256 && res.sha256 !== String(ti.sha256).toLowerCase()) {
        issues.push(`بصمة SHA256 لا تطابق لصورة النوع: ${ti.zipPath}`);
      } else {
        verifiedCount++;
      }
    } catch (e) {
      issues.push((e as Error).message);
    }
  }

  const yearVal = man.scope?.year ? Number(man.scope.year) : null;
  const arch = yearVal ? await c.store.archiveInfo(yearVal) : null;
  const currentImgsCount = manImages.filter((i) => !i.isOld).length;
  const oldImgsCount = manImages.filter((i) => !!i.isOld).length;

  return {
    report: {
      ...baseMeta,
      ok: issues.length === 0,
      compatible: !issues.some((s) => /غير متوافق|غير صالحة|غير مدعومة/.test(s)),
      version: Number(man.version || 2),
      issues,
      year: yearVal,
      season: man.scope?.season || null,
      source: man.scope?.source || 'live',
      scope: man.scope,
      createdAt: man.createdAt || meta.createdTime || null,
      createdBy: man.createdBy || null,
      counts: man.counts || {},
      totals: man.totals || {},
      files: {
        total: dir.entries.length,
        dataFiles: dataFiles.length,
        images: currentImgsCount,
        oldImages: oldImgsCount,
        typeImages: manTypeImages.length,
        imagesOk,
        verifiedCount,
      },
      skippedImages: (man.skipped || []).length,
      skipped: man.skipped || [],
      archiveExists: !!arch,
      live,
      preview,
      imagesStatus: {
        total: manImages.length,
        existing: existingImgs,
        missing: missingImgs,
        typeImages: manTypeImages.length,
      },
      excelAvailable: true,
    },
    dir,
    man,
  };
}

async function restoreStart(c: Ctx, body: any, user: { id: string; name: string }) {
  const rawId = String(body.driveFileId || body.storagePath || body.manifestId || '').trim();
  if (!rawId) throw new HttpErr('not_found', 'مسار ملف النسخة مطلوب', 404);
  const filePath = safeStoragePath(rawId, false);
  const vault = vaultOf(c);
  const meta = await vault.headObject(filePath);
  if (!meta) throw new HttpErr('not_found', 'ملف النسخة غير موجود في التخزين', 404);
  if (!isZipStorageFile(meta)) {
    throw new HttpErr('invalid_argument', 'الاستعادة المجزّأة مخصّصة لحزم ZIP — استخدم restore-apply للنسخ القديمة', 400);
  }

  const target = body.target === 'archive' ? 'archive' : 'live';
  const mode = body.mode === 'overwrite' ? 'overwrite' : 'missing';
  const restoreImages = body.images !== false;
  if (body.confirm !== true) throw new HttpErr('confirm_required', 'الاستعادة تتطلب موافقة صريحة', 409);
  if (target === 'live' && mode === 'overwrite' && body.confirmText !== 'استعادة وكتابة فوق') {
    throw new HttpErr('confirm_required', 'الكتابة فوق البيانات الحالية تتطلب كتابة عبارة التأكيد حرفياً', 409);
  }
  if (target === 'archive' && body.replaceArchive === true && body.confirmText !== 'استبدال الأرشيف') {
    throw new HttpErr('confirm_required', 'استبدال أرشيف قائم يتطلب كتابة عبارة التأكيد حرفياً', 409);
  }

  const { report: rep, dir, man } = await inspectZipInternal(c, vault, meta, { verifyPayloads: true });
  if (!rep.ok || !dir || !man) {
    throw new HttpErr('integrity_failed', 'فشل التحقق من سلامة النسخة — لم تُكتب أي بيانات: ' + (rep.issues || []).slice(0, 3).join(' | '), 422);
  }

  const availTables: ScopeTable[] = Array.isArray(man.scope?.tables) ? man.scope.tables : [...ALL_SCOPE_TABLES];
  let tables: ScopeTable[];
  if (Array.isArray(body.tables) && body.tables.length) {
    const reqTables: ScopeTable[] = [];
    for (const t of body.tables) {
      if (!ALL_SCOPE_TABLES.includes(t as ScopeTable)) throw new HttpErr('invalid_argument', `جدول غير معروف: ${t}`, 400);
      if (availTables.includes(t as ScopeTable) && !reqTables.includes(t as ScopeTable)) reqTables.push(t as ScopeTable);
    }
    tables = reqTables;
  } else {
    tables = [...availTables];
  }

  const yearVal = man.scope?.year ? Number(man.scope.year) : null;
  if (target === 'archive') {
    if (man.scope && man.scope.mode && man.scope.mode !== 'year') {
      throw new HttpErr('invalid_argument', 'استعادة كلقطة أرشيف مخصّصة لنسخ السنة الكاملة فقط (تجنباً لفقدان نصف السنة)', 400);
    }
    if (!yearVal || yearVal < 2000 || yearVal > 2200) {
      throw new HttpErr('invalid_argument', 'استعادة كلقطة أرشيف تتطلب نسخة سنوية محددة', 400);
    }
    const coreNeeded = (['summary', 'models', 'log'] as ScopeTable[]).filter((t) => availTables.includes(t));
    if (coreNeeded.some((t) => !tables.includes(t)) || !tables.length) {
      throw new HttpErr('invalid_argument', 'استعادة الأرشيف تكون للسنة كاملة (كل الجداول) للحفاظ على اتساقه', 400);
    }
  }

  const dataQueue = (man.dataFiles || []).filter((df: any) =>
    tables.includes(df.tbl as ScopeTable) && (target !== 'archive' || ['summary', 'models', 'log'].includes(df.tbl)),
  );
  const imgQueue = restoreImages ? (man.images || []) : [];
  const typeImgQueue = restoreImages && target === 'live' && tables.includes('settings') ? (man.typeImages || []) : [];

  const jobId = await c.store.jobCreate({
    kind: 'restore',
    year: yearVal,
    source: man.scope?.source || 'live',
    trigger: 'manual',
    status: 'pending',
    started_at: c.now().toISOString(),
    created_by: user.id,
    created_by_name: user.name,
    files_total: dataQueue.length + imgQueue.length + typeImgQueue.length,
    files_done: 0,
    meta: { format: 'zip', driveFileId: meta.id, target, mode, tables, restoreImages },
  });

  const initReport: any = {
    year: yearVal,
    scope: man.scope,
    target,
    mode,
    tables: Object.fromEntries(tables.map((t) => [t, t === 'settings' && mode === 'missing'
      ? { total: 0, inserted: 0, merged: 0, unchanged: 0 }
      : { total: 0, inserted: 0, same: 0, differ: 0 }])),
    images: { restored: 0, existing: 0, missing: 0 },
    typeImages: { restored: 0, existing: 0 },
    replaced: 0,
    replacedRows: [],
  };

  try {
    await c.store.zipStateUpsert(jobId, {
      format: 'zip',
      scope: man.scope || {},
      resumable_uri: null,
      drive_file_id: meta.id,
      zip_offset: Number(meta.size || 0),
      drive_acked_offset: 0,
      tail_b64: '',
      cd_entries: dir.entries,
      manifest_items: { dataQueue, imgQueue, typeImgQueue },
      cursor: {
        kind: 'restore',
        phase: 'data',
        driveFileId: meta.id,
        fileName: meta.name,
        totalSize: Number(meta.size || 0),
        eocd: dir.eocd,
        target,
        mode,
        replaceArchive: body.replaceArchive === true,
        tables,
        restoreImages,
        year: yearVal,
        createdAt: man.createdAt || meta.createdTime || null,
        dataIdx: 0,
        imgIdx: 0,
        typeImgIdx: 0,
        archiveRows: [],
        report: initReport,
      },
    });
  } catch (e) {
    await c.store.jobUpdate(jobId, {
      status: 'failed',
      error: String((e as Error)?.message || e).slice(0, 500),
      finished_at: c.now().toISOString(),
    }).catch(() => {});
    throw e;
  }

  return jobId;
}

async function cleanupOrphanRestoreBlobs(c: Ctx, prefix = RESTORE_BLOBS_PREFIX, graceSeconds = 86400) {
  const safePrefix = String(prefix || '').startsWith(RESTORE_BLOBS_PREFIX) ? String(prefix) : RESTORE_BLOBS_PREFIX;
  const listed = (await c.store.storageListPrefix(safePrefix)).filter((p) => p.startsWith(RESTORE_BLOBS_PREFIX));
  if (!listed.length) return { checked: 0, deleted: 0, skippedInUse: 0 };
  const inUse = new Set(await c.store.modelImagePathsInUse(listed, graceSeconds, lockClock(c)));
  let deleted = 0, skippedInUse = 0;
  for (const p of listed) {
    if (inUse.has(p)) { skippedInUse++; continue; }
    await c.store.storageDel(p);
    deleted++;
  }
  return { checked: listed.length, deleted, skippedInUse };
}

async function restoreStep(c: Ctx, jobId: string, budgetMs = STEP_BUDGET_MS, stepOpts: ZipStepOpts = {}) {
  if (!jobId) throw new HttpErr('not_found', 'مهمة الاستعادة غير موجودة', 404);
  const pre = await c.store.jobGet(jobId);
  if (!pre || pre.kind !== 'restore') throw new HttpErr('not_found', 'مهمة الاستعادة غير موجودة', 404);
  if (pre.status === 'done' || pre.status === 'failed') return pre;

  let shouldCleanupTemp = false;
  try {
    return await withBackupJobLock(c, jobId, budgetMs, async (lockToken, renewLock) => {
      const job = await c.store.jobGet(jobId);
      if (!job || job.kind !== 'restore') throw new HttpErr('not_found', 'مهمة الاستعادة غير موجودة', 404);
      if (job.status === 'done' || job.status === 'failed') return job;

    const st = await c.store.zipStateGet(jobId);
    if (!st || !st.cursor || st.cursor.kind !== 'restore') {
      throw new HttpErr('not_found', 'حالة استكمال الاستعادة مفقودة', 404);
    }
    const cursor = st.cursor;
    const { dataQueue = [], imgQueue = [], typeImgQueue = [] } = (st.manifest_items || {}) as any;
    const cdEntries: ZipCdEntry[] = Array.isArray(st.cd_entries) ? st.cd_entries : [];
    const entryMap = new Map<string, ZipCdEntry>(cdEntries.map((e) => [e.name, e]));
    const dir: RemoteZipDirectory = { totalSize: Number(cursor.totalSize), eocd: cursor.eocd, entries: cdEntries, entryMap };
    let stateVersion = st.step_version !== undefined && st.step_version !== null ? Number(st.step_version) : 0;

    const vault = vaultOf(c);
    const t0 = Date.now();
    let lastRenewAt = t0;
    const maxOps = stepOpts.maxEntriesPerStep ?? Number.MAX_SAFE_INTEGER;
    let ops = 0;
    const overBudget = () => ops >= maxOps || Date.now() - t0 >= budgetMs;
    const fetchRange = (start: number, end: number) => vault.downloadRange(cursor.driveFileId, start, end);
    const fencedNow = (): string | null => {
      const dt = lockClock(c);
      return env('SILIO_TEST') === '1' && dt ? dt.toISOString() : null;
    };
    const maybeRenew = async () => {
      if (Date.now() - lastRenewAt >= LOCK_RENEW_INTERVAL_MS) {
        await renewLock();
        lastRenewAt = Date.now();
      }
    };
    const forceRenew = async () => {
      await renewLock();
      lastRenewAt = Date.now();
    };

    const saveRestoreState = async () => {
      const doneOps = cursor.dataIdx + cursor.imgIdx + cursor.typeImgIdx;
      stateVersion = await runFenced(() => c.store.zipStateSaveFenced(
        jobId,
        {
          format: 'zip',
          scope: st.scope || {},
          resumable_uri: st.resumable_uri ?? null,
          drive_file_id: cursor.driveFileId,
          zip_offset: cursor.totalSize,
          drive_acked_offset: 0,
          tail_b64: '',
          cd_entries: cdEntries,
          manifest_items: { dataQueue, imgQueue, typeImgQueue },
          cursor,
        },
        lockToken,
        stateVersion,
        lockClock(c),
      ));
      await runFenced(() => c.store.jobPatchFenced(
        jobId,
        lockToken,
        stateVersion,
        {
          status: 'running',
          files_done: doneOps,
          meta: { ...(job.meta || {}), phase: cursor.phase, report: cursor.report },
        },
        false,
        lockClock(c),
      ));
    };

    try {
      const curStorageMeta = await vault.headObject(cursor.driveFileId);
      if (!curStorageMeta) {
        throw new HttpErr('not_found', 'اختفى ملف النسخة الاحتياطية من التخزين أثناء الاستعادة', 404);
      }
      if (curStorageMeta.size !== Number(cursor.totalSize)) {
        throw new HttpErr('integrity_failed', 'تغيّر حجم ملف النسخة في التخزين أثناء الاستعادة — توقفنا للحماية', 422);
      }
      await runFenced(() => c.store.jobPatchFenced(
        jobId,
        lockToken,
        stateVersion,
        { status: 'running', error: null },
        false,
        lockClock(c),
      ));

      // المرحلة 1: استعادة دفعات الجداول من data/*.json عبر Range
      while (cursor.phase === 'data' && cursor.dataIdx < dataQueue.length && !overBudget()) {
        const df = dataQueue[cursor.dataIdx];
        const entry = entryMap.get(df.zipPath);
        if (!entry) throw new HttpErr('integrity_failed', `ملف بيانات مفقود أثناء الاستعادة: ${df.zipPath}`, 422);
        const res = await readRemoteZipEntry(dir, entry, fetchRange, { verifyCrc: true, computeSha256: true });
        if (df.sha256 && res.sha256 !== String(df.sha256).toLowerCase()) {
          throw new HttpErr('integrity_failed', `اختلاف بصمة SHA256 لملف البيانات أثناء الاستعادة: ${df.zipPath}`, 422);
        }
        const chunkRows = JSON.parse(dec.decode(res.bytes));
        if (!Array.isArray(chunkRows)) throw new HttpErr('bad_backup', `بنية JSON غير صالحة في ${df.zipPath}`, 422);

        if (cursor.target === 'archive') {
          for (const r of chunkRows) {
            cursor.archiveRows.push({ tbl: df.tbl, season: r.season, id: r.id, data: r.data });
          }
        } else {
          const cleanRows = chunkRows.map((r: any) => ({ season: r.season, id: r.id, data: r.data }));
          if (cleanRows.length) {
            await maybeRenew();
            if (df.tbl === 'settings' && cursor.mode === 'missing') {
              const r = await runFenced(() => c.store.rpc('silio_merge_missing_settings_fenced', {
                p_job_id: jobId,
                p_lock_token: lockToken,
                p_expected_version: stateVersion,
                p_rows: cleanRows,
                p_now: fencedNow(),
              }));
              const repT = cursor.report.tables.settings || (cursor.report.tables.settings = { total: 0, inserted: 0, merged: 0, unchanged: 0 });
              repT.total += cleanRows.length;
              repT.inserted += Number(r.inserted || 0);
              repT.merged += Number(r.merged || 0);
              repT.unchanged += Number(r.unchanged || 0);
            } else {
              const r = await runFenced(() => c.store.rpc('silio_restore_rows_fenced', {
                p_job_id: jobId,
                p_lock_token: lockToken,
                p_expected_version: stateVersion,
                p_tbl: df.tbl,
                p_rows: cleanRows,
                p_mode: cursor.mode,
                p_now: fencedNow(),
              }));
              const repT = cursor.report.tables[df.tbl] || (cursor.report.tables[df.tbl] = { total: 0, inserted: 0, same: 0, differ: 0 });
              repT.total += cleanRows.length;
              repT.inserted += Number(r.inserted || 0);
              repT.same += Number(r.same || 0);
              repT.differ += Number(r.differ || 0);
              if (cursor.mode === 'overwrite' && Array.isArray(r.replaced) && r.replaced.length) {
                cursor.report.replaced += r.replaced.length;
                cursor.report.replacedRows.push(...r.replaced);
              }
            }
          }
        }
        cursor.dataIdx++;
        ops++;
        await saveRestoreState();
      }

      if (cursor.phase === 'data' && cursor.dataIdx >= dataQueue.length) {
        if (cursor.target === 'archive') {
          await forceRenew();
          const r = await runFenced(() => c.store.rpc('silio_archive_restore_snapshot_fenced', {
            p_job_id: jobId,
            p_lock_token: lockToken,
            p_expected_version: stateVersion,
            p_year: cursor.year,
            p_rows: cursor.archiveRows,
            p_replace: cursor.replaceArchive === true,
            p_user: job.created_by,
            p_user_name: job.created_by_name,
            p_meta: { fromDrive: cursor.driveFileId, backup: cursor.createdAt, format: 'zip' },
            p_now: fencedNow(),
          }));
          cursor.report.archive = r;
          cursor.archiveRows = [];
        }
        cursor.phase = cursor.restoreImages ? 'images' : 'done';
        await saveRestoreState();
      }

      // المرحلة 2: استعادة صور الموديلات (img + imgOld) عبر مسار مؤقت محمي واعتماد ذرّي في model_image_links
      while (cursor.phase === 'images' && cursor.imgIdx < imgQueue.length && !overBudget()) {
        await maybeRenew();
        const im = imgQueue[cursor.imgIdx];
        if (!isSafeModelStoragePath(im.storagePath)) {
          if (im.storagePath) throw new HttpErr('integrity_failed', `مسار تخزين غير آمن للصورة أثناء الاستعادة: ${im.storagePath}`, 422);
          cursor.imgIdx++;
          continue;
        }
        const linkMap = await c.store.modelImageLinksGet([im.storagePath]);
        const existingLink = linkMap.get(im.storagePath);
        let replaceDangling = false;
        if (existingLink) {
          if (await c.store.storageHas(existingLink.physical_path)) {
            cursor.report.images.existing++;
            cursor.imgIdx++;
            ops++;
            await saveRestoreState();
            continue;
          }
          // رابط معلّق في model_image_links يشير إلى ملف مفقود: نعيد ترميمه بمسار مؤقت جديد
          replaceDangling = true;
        } else if (await c.store.storageHas(im.storagePath)) {
          cursor.report.images.existing++;
          cursor.imgIdx++;
          ops++;
          await saveRestoreState();
          continue;
        }
        const entry = entryMap.get(im.zipPath);
        if (!entry) {
          cursor.report.images.missing++;
          cursor.imgIdx++;
          continue;
        }
        const res = await readRemoteZipEntry(dir, entry, fetchRange, { verifyCrc: true, computeSha256: true });
        if (im.sha256 && res.sha256 !== String(im.sha256).toLowerCase()) {
          throw new HttpErr('integrity_failed', `بصمة الصورة لا تطابق الأصل أثناء الاستعادة: ${im.zipPath}`, 422);
        }
        const detected = detectImageMime(res.bytes, im.zipPath);
        const mime = im.mime || detected?.mime || 'image/jpeg';
        const ext = detected?.ext || (mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg');
        const safeBase = clean(im.storagePath.split('/').pop()?.replace(/\.[a-z0-9]+$/i, '') || 'img');
        const tempPath = `${RESTORE_BLOBS_PREFIX}${jobId}/${lockToken}/${cursor.imgIdx}-${safeBase}.${ext}`;

        await forceRenew();
        await c.store.storagePut(tempPath, res.bytes, mime);

        try {
          const season = String(im.season || im.storagePath.split('/')[0] || '');
          const slot = ['full', 'top', 'bottom', 'main', 'permit'].includes(String(im.slot || '')) ? String(im.slot) : null;
          const commitRes = await runFenced(() => c.store.restoreCommitImageLinkFenced({
            jobId,
            lockToken,
            expectedVersion: stateVersion,
            logicalPath: im.storagePath,
            physicalPath: tempPath,
            season,
            modelId: im.modelId ?? null,
            slot,
            sha256: res.sha256,
            sizeBytes: res.bytes.length,
            mimeType: mime,
            userId: job.created_by ?? null,
            replaceDangling,
            now: lockClock(c),
          }));
          if (commitRes.committed) {
            cursor.report.images.restored++;
          } else {
            await c.store.storageDel(tempPath);
            cursor.report.images.existing++;
          }
        } catch (commitErr) {
          await c.store.storageDel(tempPath);
          throw commitErr;
        }

        cursor.imgIdx++;
        ops++;
        await saveRestoreState();
      }

      while (cursor.phase === 'images' && cursor.imgIdx >= imgQueue.length && cursor.typeImgIdx < typeImgQueue.length && !overBudget()) {
        await maybeRenew();
        const ti = typeImgQueue[cursor.typeImgIdx];
        const existingMap = await c.store.liveExisting('settings', [{ tbl: 'settings', season: ti.season, id: ti.settingsId || 'main', data: {} }]);
        const curCfg = existingMap.get(`${ti.season}|${ti.settingsId || 'main'}`);
        const curImgVal = curCfg?.imgs?.[ti.typeKey];
        if (typeof curImgVal === 'string' && curImgVal.trim()) {
          cursor.report.typeImages.existing++;
        } else {
          const entry = entryMap.get(ti.zipPath);
          if (entry) {
            const res = await readRemoteZipEntry(dir, entry, fetchRange, { verifyCrc: true, computeSha256: true });
            if (ti.sha256 && res.sha256 !== String(ti.sha256).toLowerCase()) {
              throw new HttpErr('integrity_failed', `بصمة صورة النوع لا تطابق الأصل: ${ti.zipPath}`, 422);
            }
            const mime = ti.mime || detectImageMime(res.bytes, ti.zipPath)?.mime || 'image/png';
            const uri = `data:${mime};base64,${b64Encode(res.bytes)}`;
            await maybeRenew();
            await runFenced(() => c.store.rpc('silio_merge_missing_settings_fenced', {
              p_job_id: jobId,
              p_lock_token: lockToken,
              p_expected_version: stateVersion,
              p_rows: [{ season: ti.season, id: ti.settingsId || 'main', data: { imgs: { [ti.typeKey]: uri } } }],
              p_now: fencedNow(),
            }));
            cursor.report.typeImages.restored++;
          }
        }
        cursor.typeImgIdx++;
        ops++;
        await saveRestoreState();
      }

      if (cursor.phase === 'images' && cursor.imgIdx >= imgQueue.length && cursor.typeImgIdx >= typeImgQueue.length) {
        cursor.phase = 'done';
      }

      if (cursor.phase === 'done') {
        const totalOps = dataQueue.length + imgQueue.length + typeImgQueue.length;
        await runFenced(() => c.store.jobPatchFenced(
          jobId,
          lockToken,
          stateVersion,
          {
            status: 'done',
            error: null,
            files_done: totalOps,
            files_total: totalOps,
            finished_at: c.now().toISOString(),
            meta: { ...(job.meta || {}), phase: 'done', report: cursor.report },
          },
          true,
          lockClock(c),
        ));
        await c.store.event('drive.restore', cursor.year, job.created_by, job.created_by_name, {
          jobId, format: 'zip', driveFileId: cursor.driveFileId, target: cursor.target, mode: cursor.mode, tables: cursor.tables, images: cursor.report.images, replaced: cursor.report.replaced,
        });
        const label = cursor.year ? `سنة ${cursor.year}` : (cursor.fileName || 'الحزمة');
        await c.store.notify('ok', `تمت استعادة ${label}`, cursor.target === 'archive' ? 'أُعيد بناء لقطة الأرشيف من حزمة ZIP في التخزين.' : `استعادة من ZIP إلى البيانات الحيّة (${cursor.mode === 'missing' ? 'المفقود فقط' : 'مع الكتابة فوق'}).`, cursor.year ?? undefined);
        shouldCleanupTemp = true;
        return await c.store.jobGet(jobId);
      }

      return await c.store.jobGet(jobId);
    } catch (e) {
      if (e instanceof HttpErr && (e.code === 'job_locked' || e.code === 'job_lock_lost' || e.code === 'concurrent_step_conflict')) {
        throw e;
      }
      const msg = e instanceof HttpErr ? e.message : String((e as Error).message || e);
      await runFenced(() => c.store.jobPatchFenced(
        jobId,
        lockToken,
        stateVersion,
        {
          status: 'failed',
          error: msg.slice(0, 500),
          finished_at: c.now().toISOString(),
          meta: { ...(job.meta || {}), report: cursor.report },
        },
        true,
        lockClock(c),
      ));
      shouldCleanupTemp = true;
      await c.store.notify('err', 'فشلت استعادة حزمة ZIP', msg.slice(0, 200), cursor.year ?? undefined);
      throw e;
    }
    });
  } finally {
    if (shouldCleanupTemp) {
      await cleanupOrphanRestoreBlobs(c, `${RESTORE_BLOBS_PREFIX}${jobId}/`).catch(() => {});
    }
  }
}

async function loadTablesFromZipRange(c: Ctx, vault: StorageVault, meta: StorageObjMeta) {
  const fetchRange = (start: number, end: number) => vault.downloadRange(meta.path, start, end);
  const dir = await readRemoteZipDirectory(Number(meta.size || 0), fetchRange);
  const manEntry = dir.entryMap.get('manifest.json');
  if (!manEntry) throw new HttpErr('bad_backup', 'ملف manifest.json مفقود في أرشيف ZIP', 422);
  const manRes = await readRemoteZipEntry(dir, manEntry, fetchRange, { verifyCrc: true, computeSha256: true });
  const man = JSON.parse(dec.decode(manRes.bytes));
  const compatIssues: string[] = [];
  validateManifestCompat(man, compatIssues);
  if (compatIssues.length) throw new HttpErr('bad_backup', compatIssues.join(' | '), 422);

  const tables: Record<ScopeTable, SimpleRow[]> = { summary: [], models: [], log: [], daily: [], settings: [] };
  for (const df of (man.dataFiles || []) as any[]) {
    const entry = dir.entryMap.get(String(df.zipPath || ''));
    if (!entry) throw new HttpErr('integrity_failed', `ملف بيانات مفقود داخل ZIP: ${df.zipPath}`, 422);
    const res = await readRemoteZipEntry(dir, entry, fetchRange, { verifyCrc: true, computeSha256: true });
    if (df.sha256 && res.sha256 !== String(df.sha256).toLowerCase()) {
      throw new HttpErr('integrity_failed', `تلف ملف البيانات داخل ZIP: ${df.zipPath}`, 422);
    }
    const rows = JSON.parse(dec.decode(res.bytes));
    const tbl = df.tbl as ScopeTable;
    if (ALL_SCOPE_TABLES.includes(tbl) && Array.isArray(rows)) {
      for (const r of rows) tables[tbl].push({ tbl, season: r.season, id: r.id, data: r.data });
    }
  }
  return { sourceType: 'zip' as const, name: meta.name, scope: man.scope, manifest: man, tables };
}

async function loadTablesFromScope(c: Ctx, rawScope: any) {
  const scope = parseScope(rawScope);
  const tables: Record<ScopeTable, SimpleRow[]> = { summary: [], models: [], log: [], daily: [], settings: [] };
  let afterTbl: string | null = null, afterSeason: string | null = null, afterId: string | null = null;
  for (;;) {
    const page = await c.store.scopeRowsPage(scope, { tbl: afterTbl, season: afterSeason, id: afterId }, 1000);
    if (!page.length) break;
    for (const r of page) {
      if (ALL_SCOPE_TABLES.includes(r.tbl as ScopeTable)) {
        tables[r.tbl as ScopeTable].push({ tbl: r.tbl, season: r.season, id: r.id, data: r.data });
      }
    }
    const last = page[page.length - 1];
    afterTbl = last.tbl; afterSeason = last.season; afterId = last.id;
  }
  return { sourceType: 'scope' as const, name: zipFileName(scope, stamp(c.now())).replace(/\.zip$/, ''), scope, manifest: null, tables };
}

async function resolveExcelSource(c: Ctx, body: any) {
  const rawId = String(body.driveFileId || body.storagePath || body.manifestId || '').trim();
  if (rawId) {
    const filePath = safeStoragePath(rawId, false);
    const vault = vaultOf(c);
    const meta = await vault.headObject(filePath);
    if (!meta) throw new HttpErr('not_found', 'ملف النسخة غير موجود في التخزين', 404);
    if (isZipStorageFile(meta)) {
      return await loadTablesFromZipRange(c, vault, meta);
    }
    const legacy = await inspectBackup(c, filePath);
    if (!legacy.ok) throw new HttpErr('integrity_failed', 'فشل التحقق من سلامة النسخة القديمة', 422);
    const man = JSON.parse(dec.decode(await vault.download(filePath)));
    const dataEntry = (man.files || []).find((f: any) => f.kind === 'json' && /^backup\/backup-/.test(f.path));
    const pkgPath = (dataEntry.driveFileId && String(dataEntry.driveFileId).startsWith('v1/'))
      ? String(dataEntry.driveFileId)
      : `v1/${man.year}/${dataEntry.path}`;
    const pkg = JSON.parse(dec.decode(await vault.download(pkgPath)));
    const tables: Record<ScopeTable, SimpleRow[]> = { summary: [], models: [], log: [], daily: [], settings: [] };
    for (const r of (pkg.rows || []) as Row[]) {
      if (ALL_SCOPE_TABLES.includes(r.tbl as ScopeTable)) tables[r.tbl as ScopeTable].push(r);
    }
    return { sourceType: 'legacy' as const, name: meta.name, scope: { mode: 'year', year: Number(man.year), source: man.source }, manifest: man, tables };
  }
  if (body.scope || body.mode) {
    return await loadTablesFromScope(c, body);
  }
  throw new HttpErr('invalid_argument', 'يجب تحديد driveFileId/manifestId أو scope لاستخراج بيانات Excel', 400);
}

async function handleExcelData(c: Ctx, body: any) {
  const src = await resolveExcelSource(c, body);
  return {
    ok: true,
    sourceType: src.sourceType,
    name: src.name,
    scope: src.scope,
    counts: Object.fromEntries(ALL_SCOPE_TABLES.map((t) => [t, src.tables[t].length])),
    data: src.tables,
  };
}

async function handleExcelExport(c: Ctx, req: Request, body: any): Promise<Response> {
  const validTargets = ['bundle', 'summary', 'models', 'log', 'daily', 'totals'] as const;
  const target = String(body.target || 'bundle');
  if (!(validTargets as readonly string[]).includes(target)) {
    throw new HttpErr('invalid_argument', 'نوع تصدير Excel غير صالح', 400);
  }
  const src = await resolveExcelSource(c, body);
  const onlyTarget = target === 'bundle' ? undefined : (target as ExcelTarget);
  const generated = await generateSilioExcelFiles(src.tables, { scope: src.scope, onlyTarget, now: c.now() });

  let outBytes: Uint8Array;
  let outName: string;
  let mimeType: string;
  const label = src.scope?.year || src.scope?.season || (src.scope?.from ? `${src.scope.from}_${src.scope.to}` : 'silio');
  if (target === 'bundle') {
    outBytes = await buildExcelZipBundle(generated, c.now());
    outName = `silio-excel-${label}.zip`.replace(/[^\w.\-]+/g, '_');
    mimeType = 'application/zip';
  } else {
    outBytes = generated[0].bytes;
    outName = generated[0].fileName;
    mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  }

  if (body.delivery === 'binary') {
    return new Response(new Uint8Array(outBytes), {
      status: 200,
      headers: {
        ...corsHeaders(req),
        'Content-Type': mimeType,
        'Content-Disposition': contentDispositionAttachment(outName),
        'Cache-Control': 'no-store',
        'Content-Length': String(outBytes.length),
      },
    });
  }

  const fileSummaries = await Promise.all(generated.map(async (f) => ({
    target: f.target,
    fileName: f.fileName,
    title: f.title,
    rowCount: f.rowCount,
    size: f.bytes.length,
    sha256: await sha256(f.bytes),
  })));
  return json({
    ok: true,
    target,
    sourceType: src.sourceType,
    fileName: outName,
    mimeType,
    size: outBytes.length,
    sha256: await sha256(outBytes),
    contentB64: b64Encode(outBytes),
    files: fileSummaries,
  }, 200, req);
}

// ======================================================================
//  الاستعادة (حزم ZIP + V1 المتوافقة داخل Supabase Storage)
// ======================================================================
async function listBackups(c: Ctx) {
  const vault = vaultOf(c);
  const bCheck = await vault.checkBucket();
  if (!bCheck.ok) {
    throw new HttpErr('storage_not_ready', bCheck.error || `مخزن ${ARCHIVE_BUCKET()} غير جاهز`, 412);
  }
  const files = await vault.listAll('v1');
  const byYear: Record<string, StorageObjMeta[]> = {};
  for (const f of files) {
    const m = f.path.match(/^v1\/(\d{4})\/backup\//);
    if (!m) continue;
    (byYear[m[1]] = byYear[m[1]] || []).push(f);
  }
  const out: any[] = [];
  for (const [yr, list] of Object.entries(byYear)) {
    const mans = list.filter((f) => /^manifest-\d{4}-/.test(f.name));
    const incomplete = list.filter((f) => /^backup-\d{4}-/.test(f.name) && !mans.some((m) => m.name.replace('manifest-', '').replace(/-(archive|live)\.json$/, '') === f.name.replace('backup-', '').replace(/-(archive|live)\.json$/, '')));
    for (const m of mans) out.push({ year: Number(yr), manifestId: m.path, name: m.name, size: Number(m.size || 0), createdTime: m.createdTime, complete: true, source: /-live\.json$/.test(m.name) ? 'live' : 'archive' });
    for (const f of incomplete) out.push({ year: Number(yr), manifestId: null, name: f.name, size: Number(f.size || 0), createdTime: f.createdTime, complete: false, source: /-live\.json$/.test(f.name) ? 'live' : 'archive' });
  }
  return out.sort((a, b) => (a.createdTime < b.createdTime ? 1 : -1));
}

// يقرأ النسخة ويتحقق من سلامتها كاملة (ZIP عبر Range أو V1 التقليدية)
async function inspectBackup(c: Ctx, manifestId: string, opts: { verifyPayloads?: boolean } = {}) {
  const rawId = String(manifestId || '').trim();
  if (!rawId) throw new HttpErr('not_found', 'مسار ملف النسخة مطلوب', 404);
  const id = safeStoragePath(rawId, false);
  const vault = vaultOf(c);
  const meta = await vault.headObject(id);
  if (!meta) throw new HttpErr('not_found', 'ملف النسخة غير موجود في التخزين', 404);
  if (isZipStorageFile(meta)) {
    return (await inspectZipInternal(c, vault, meta, opts)).report;
  }
  let man: any;
  try { man = JSON.parse(dec.decode(await vault.download(id))); } catch { throw new HttpErr('bad_backup', 'ملف التحقق (manifest) تالف أو غير مقروء', 422); }
  if (man.format !== 'silio-backup-manifest') throw new HttpErr('bad_backup', 'هذا ليس ملف نسخة احتياطية من سيليو', 422);
  const issues: string[] = [], year = Number(man.year);
  const allV1 = await vault.listAll(`v1/${year}`);
  const byPath = new Map<string, StorageObjMeta>(allV1.map((x) => [x.path, x]));
  const storageObjFor = (f: any) => {
    const dfid = f.driveFileId && !String(f.driveFileId).startsWith('..') ? String(f.driveFileId) : '';
    if (dfid && dfid.startsWith('v1/')) {
      return byPath.get(dfid);
    }
    const candidate = dfid || `v1/${year}/${f.path}`;
    return byPath.get(candidate) || byPath.get(`v1/${year}/${f.path}`) || allV1.find((x) => x.name === f.name && x.path.includes(`/${f.folder}/`));
  };
  let imagesOk = 0;
  for (const f of man.files || []) {
    const d = storageObjFor(f);
    if (!d) { issues.push(`ملف مفقود في التخزين: ${f.name}`); continue; }
    if (f.md5 && d.md5Checksum && f.md5 !== d.md5Checksum) issues.push(`بصمة ملف لا تطابق: ${f.name}`);
    else if (f.size && Number(d.size) !== f.size) issues.push(`حجم ملف لا يطابق: ${f.name}`);
    else if (opts.verifyPayloads !== false && f.sha256 && !(f.kind === 'json' && /^backup\/backup-/.test(String(f.path || '')))) {
      const actualSha = await sha256(await vault.download(d.path));
      if (actualSha !== String(f.sha256).toLowerCase()) issues.push(`بصمة SHA-256 لا تطابق: ${f.name}`);
      else if (f.kind === 'image') imagesOk++;
    } else if (f.kind === 'image') imagesOk++;
  }
  // ملف البيانات: التحقق من بصمة البايتات ثم بصمة المحتوى الداخلية
  const dataEntry = (man.files || []).find((f: any) => f.kind === 'json' && /^backup\/backup-/.test(f.path));
  let pkg: any = null;
  if (!dataEntry) issues.push('ملف البيانات غير مذكور في manifest');
  else {
    const d = storageObjFor(dataEntry);
    if (d) {
      const bytes = await vault.download(d.path);
      if ((await sha256(bytes)) !== man.dataSha256) issues.push('بصمة ملف البيانات لا تطابق بصمة manifest (الملف تالف أو عُدّل)');
      else {
        try {
          pkg = JSON.parse(dec.decode(bytes));
          const again = await sha256(enc.encode(JSON.stringify({ counts: pkg.counts, rows: pkg.rows, images: pkg.images })));
          if (again !== pkg.checksum) { issues.push('بصمة محتوى البيانات الداخلية لا تطابق'); pkg = null; }
        } catch { issues.push('ملف البيانات ليس JSON صالحاً'); pkg = null; }
      }
    }
  }
  const ok = issues.length === 0 && !!pkg;
  const rows: Row[] = pkg ? pkg.rows : [];
  const live: Record<string, any> = {};
  if (pkg) {
    for (const tbl of ['summary', 'models', 'log']) {
      const mine = rows.filter((r) => r.tbl === tbl), ex = await c.store.liveExisting(tbl, mine);
      let nw = 0, same = 0, differ = 0;
      for (const r of mine) { const cur = ex.get(r.season + '|' + r.id); if (cur === undefined) nw++; else if (JSON.stringify(cur) === JSON.stringify(r.data)) same++; else differ++; }
      live[tbl] = { total: mine.length, missing: nw, same, differ };
    }
  }
  const arch = await c.store.archiveInfo(year);
  return {
    ok, issues, year, source: man.source, createdAt: man.createdAt, createdBy: man.createdBy, counts: man.counts, totals: man.totals,
    files: { total: (man.files || []).length, images: (man.files || []).filter((f: any) => f.kind === 'image').length, imagesOk }, skippedImages: (man.skipped || []).length,
    archiveExists: !!arch, live,
  };
}

const TABLES = ['summary', 'models', 'log'] as const;
async function restoreApply(c: Ctx, body: any, user: { id: string; name: string }) {
  const rawId = String(body.driveFileId || body.storagePath || body.manifestId || '').trim();
  if (!rawId) throw new HttpErr('not_found', 'ملف النسخة غير موجود في التخزين', 404);
  const manifestId = safeStoragePath(rawId, false);
  const vault = vaultOf(c);
  const preMeta = await vault.headObject(manifestId);
  if (!preMeta) throw new HttpErr('not_found', 'ملف النسخة غير موجود في التخزين', 404);
  if (isZipStorageFile(preMeta)) {
    const jobId = await restoreStart(c, { ...body, driveFileId: manifestId }, user);
    let job: any;
    do {
      job = await restoreStep(c, jobId, STEP_BUDGET_MS);
    } while (job && job.status === 'running');
    return { jobId, job, report: job?.meta?.report };
  }
  const target = body.target === 'live' ? 'live' : 'archive', mode = body.mode === 'overwrite' ? 'overwrite' : 'missing';
  const tables: string[] = Array.isArray(body.tables) && body.tables.length ? body.tables.filter((t: string) => (TABLES as readonly string[]).includes(t)) : [...TABLES];
  if (body.confirm !== true) throw new HttpErr('confirm_required', 'الاستعادة تتطلب موافقة صريحة', 409);
  if (target === 'live' && mode === 'overwrite' && body.confirmText !== 'استعادة وكتابة فوق') throw new HttpErr('confirm_required', 'الكتابة فوق البيانات الحالية تتطلب كتابة عبارة التأكيد حرفياً', 409);
  if (target === 'archive' && body.replaceArchive === true && body.confirmText !== 'استبدال الأرشيف') throw new HttpErr('confirm_required', 'استبدال أرشيف قائم يتطلب كتابة عبارة التأكيد حرفياً', 409);
  const rep = await inspectBackup(c, manifestId);       // تحقق كامل قبل أي كتابة
  if (!rep.ok) throw new HttpErr('integrity_failed', 'فشل التحقق من سلامة النسخة — لم تُكتب أي بيانات: ' + rep.issues.slice(0, 3).join(' | '), 422);
  const man = JSON.parse(dec.decode(await vault.download(manifestId)));
  const dataEntry = man.files.find((f: any) => f.kind === 'json' && /^backup\/backup-/.test(f.path));
  const pkgPath = (dataEntry.driveFileId && String(dataEntry.driveFileId).startsWith('v1/'))
    ? String(dataEntry.driveFileId)
    : `v1/${man.year}/${dataEntry.path}`;
  const pkg = JSON.parse(dec.decode(await vault.download(pkgPath)));
  const jobId = await c.store.jobCreate({ kind: 'restore', year: man.year, source: man.source, trigger: 'manual', status: 'running', started_at: c.now().toISOString(), created_by: user.id, created_by_name: user.name, meta: { manifestId, target, mode, tables } });
  const report: any = { year: man.year, target, mode, tables: {}, images: { restored: 0, existing: 0, missing: 0 }, replaced: 0 };
  try {
    if (target === 'archive') {
      if (tables.length !== TABLES.length) throw new HttpErr('invalid_argument', 'استعادة الأرشيف تكون للسنة كاملة (كل الجداول) للحفاظ على اتساقه', 400);
      const snap = (pkg.rows as Row[]).map((r) => ({ tbl: r.tbl, season: r.season, id: r.id, data: r.data }));
      const r = await c.store.rpc('silio_archive_restore_snapshot', { p_year: man.year, p_rows: snap, p_replace: body.replaceArchive === true, p_user: user.id, p_user_name: user.name, p_meta: { fromStorage: manifestId, backup: man.createdAt } });
      report.archive = r;
    } else {
      for (const t of tables) {
        const mine = (pkg.rows as Row[]).filter((r) => r.tbl === t).map((r) => ({ season: r.season, id: r.id, data: r.data }));
        if (!mine.length) { report.tables[t] = { inserted: 0, same: 0, differ: 0, total: 0 }; continue; }
        const r = await c.store.rpc('silio_restore_rows', { p_tbl: t, p_rows: mine, p_mode: mode });
        report.tables[t] = { total: mine.length, inserted: r.inserted, same: r.same, differ: r.differ };
        if (mode === 'overwrite') { report.replaced += r.replaced.length; (report.replacedRows = report.replacedRows || []).push(...r.replaced); }
      }
    }
    if (body.images !== false) {
      const imgList = man.files.filter((x: any) => x.kind === 'image');
      if (imgList.length) {
        const pkgSlotByPath = new Map<string, string>();
        for (const im of (Array.isArray(pkg?.images) ? pkg.images : [])) {
          if (im && typeof im.path === 'string' && im.path && typeof im.slot === 'string' && im.slot) {
            pkgSlotByPath.set(im.path, im.slot);
          }
        }
        const v1Objs = await vault.listAll(`v1/${man.year}/images`);
        await withBackupJobLock(c, jobId, STEP_BUDGET_MS, async (lockToken, renewLock) => {
          const linkMap = await c.store.modelImageLinksGet(imgList.map((x: any) => String(x?.source || '')).filter(Boolean));
          let idx = 0;
          for (const f of imgList) {
            if (!isSafeModelStoragePath(f.source)) continue;
            await renewLock();
            const existingLink = linkMap.get(f.source);
            let replaceDangling = false;
            if (existingLink) {
              if (await c.store.storageHas(existingLink.physical_path)) { report.images.existing++; continue; }
              replaceDangling = true;
            } else if (await c.store.storageHas(f.source)) {
              report.images.existing++; continue;
            }
            const d = (f.driveFileId && String(f.driveFileId).startsWith('v1/'))
              ? v1Objs.find((x) => x.path === f.driveFileId)
              : v1Objs.find((x) => x.path === f.driveFileId || x.name === f.name);
            if (!d) { report.images.missing++; continue; }
            const imgBytes = await vault.download(d.path);
            const detected = detectImageMime(imgBytes, f.source);
            const mime = detected?.mime || 'image/jpeg';
            const ext = detected?.ext || 'jpg';
            const safeBase = clean(String(f.source).split('/').pop()?.replace(/\.[a-z0-9]+$/i, '') || 'img');
            const tempPath = `${RESTORE_BLOBS_PREFIX}${jobId}/${lockToken}/${idx++}-${safeBase}.${ext}`;
            await c.store.storagePut(tempPath, imgBytes, mime);
            try {
              const season = String(f.source).split('/')[0];
              const rawSlot = String(f.slot || pkgSlotByPath.get(String(f.source || '')) || '');
              const commitRes = await runFenced(() => c.store.restoreCommitImageLinkFenced({
                jobId,
                lockToken,
                expectedVersion: null,
                logicalPath: f.source,
                physicalPath: tempPath,
                season,
                modelId: null,
                slot: ['full', 'top', 'bottom', 'main', 'permit'].includes(rawSlot) ? rawSlot : null,
                sha256: f.sha256 ?? null,
                sizeBytes: imgBytes.length,
                mimeType: mime,
                userId: user.id,
                replaceDangling,
                now: lockClock(c),
              }));
              if (commitRes.committed) report.images.restored++;
              else { await c.store.storageDel(tempPath); report.images.existing++; }
            } catch (commitErr) {
              await c.store.storageDel(tempPath);
              throw commitErr;
            }
          }
        });
      }
    }
    await c.store.jobUpdate(jobId, { status: 'done', finished_at: c.now().toISOString(), meta: { manifestId, target, mode, tables, report } });
    await cleanupOrphanRestoreBlobs(c, `${RESTORE_BLOBS_PREFIX}${jobId}/`).catch(() => {});
    await c.store.event('drive.restore', man.year, user.id, user.name, { jobId, target, mode, tables, images: report.images, replaced: report.replaced });
    await c.store.notify('ok', `تمت استعادة سنة ${man.year}`, target === 'archive' ? 'أُعيد بناء لقطة الأرشيف من التخزين السحابي.' : `استعادة إلى البيانات الحيّة (${mode === 'missing' ? 'المفقود فقط' : 'مع الكتابة فوق'}).`, man.year);
    return { jobId, report };
  } catch (e) {
    const msg = e instanceof HttpErr ? e.message : String((e as Error).message || e);
    await c.store.jobUpdate(jobId, { status: 'failed', error: msg.slice(0, 500), finished_at: c.now().toISOString(), meta: { manifestId, target, mode, tables, report } });
    await cleanupOrphanRestoreBlobs(c, `${RESTORE_BLOBS_PREFIX}${jobId}/`).catch(() => {});
    await c.store.notify('err', `فشلت استعادة سنة ${man.year}`, msg.slice(0, 200), man.year);
    throw e;
  }
}

// ======================================================================
//  الجدولة والحالة العامة
// ======================================================================
export type Schedule = { mode: 'off' | 'daily' | 'weekly' | 'monthly'; hour: number; dow: number; dom: number; tz: string };
const DEF_SCHEDULE: Schedule = { mode: 'off', hour: 3, dow: 5, dom: 1, tz: 'Africa/Cairo' };
function tzOffsetMin(t: number, tz: string): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(t));
  const g = (k: string) => Number(p.find((x) => x.type === k)!.value);
  return Math.round((Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(t / 1000) * 1000) / 60000);
}
function localToUtc(y: number, mo: number, d: number, h: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, h); let t = guess - tzOffsetMin(guess, tz) * 60000;
  t = guess - tzOffsetMin(t, tz) * 60000; return t;
}
// آخر موعد مجدول ≤ الآن (بتوقيت المدير)
export function lastSlot(s: Schedule, now: Date): number | null {
  if (s.mode === 'off') return null;
  const tz = s.tz || 'Africa/Cairo', off = tzOffsetMin(now.getTime(), tz), lt = new Date(now.getTime() + off * 60000);
  let y = lt.getUTCFullYear(), m = lt.getUTCMonth() + 1, d = lt.getUTCDate();
  const dim = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  for (let i = 0; i < 70; i++) {
    const dt = new Date(Date.UTC(y, m - 1, d)), dow = dt.getUTCDay();
    const match = s.mode === 'daily' || (s.mode === 'weekly' && dow === s.dow) || (s.mode === 'monthly' && d === Math.min(s.dom, dim(y, m)));
    if (match) { const t = localToUtc(y, m, d, s.hour, tz); if (t <= now.getTime()) return t; }
    const prev = new Date(Date.UTC(y, m - 1, d - 1)); y = prev.getUTCFullYear(); m = prev.getUTCMonth() + 1; d = prev.getUTCDate();
  }
  return null;
}
async function getSchedule(c: Ctx): Promise<Schedule> { return { ...DEF_SCHEDULE, ...((await c.store.kvGet('drive.schedule')) || {}) }; }

// فحص دوري: يكمل المهام المفتوحة ثم يبدأ المجدولة المستحقة وينفّذ خطوتها الأولى فوراً ضمن مهلة Edge Function.
async function tick(c: Ctx, user: { id: string | null; name: string }, budgetMs = STEP_BUDGET_MS) {
  const vault = vaultOf(c);
  const bCheck = await vault.checkBucket();
  if (!bCheck.ok) return { ran: false, reason: 'storage_not_ready', error: bCheck.error };
  const out: any = { ran: false, advanced: [] as string[], started: [] as string[], skippedLocked: [] as string[] };
  const isTest = env('SILIO_TEST') === '1';
  const minSliceMs = isTest ? 1 : 1500;
  const deadline = Date.now() + Math.max(0, budgetMs);
  const remainingBudget = () => Math.max(0, deadline - Date.now());
  const hasBudget = () => remainingBudget() >= minSliceMs;

  // 1) مهام مفتوحة (تابع ضمن الميزانية الزمنية المتبقية مع تجاوز المقفلة حالياً بأمان)
  for (const j of await c.store.jobsOpen()) {
    if (j.kind !== 'backup' || !hasBudget()) continue;
    try {
      if (j.status === 'partial') {
        let maxAtt = 0;
        if (j.meta?.format === 'zip') {
          maxAtt = Number(j.meta?.retryAttempts || 0);
        } else {
          const files = await c.store.filesList(j.id);
          maxAtt = Math.max(0, ...files.filter((f) => f.status === 'failed').map((f) => f.attempts || 0));
        }
        if (j.trigger !== 'schedule' || maxAtt >= 3) continue;               // المحاولات اليدوية لا تُعاد تلقائياً؛ المجدولة 3 مرات
        const nid = await backupRetry(c, j.id, user, 'retry');
        await backupStep(c, nid, remainingBudget()); out.advanced.push(nid); out.ran = true; continue;
      }
      await backupStep(c, j.id, remainingBudget()); out.advanced.push(j.id); out.ran = true;
    } catch (e) {
      if (e instanceof HttpErr && ['job_locked', 'job_lock_lost', 'concurrent_step_conflict', 'retry_in_progress', 'already_retried', 'already_done'].includes(e.code)) {
        out.skippedLocked.push(j.id);
        continue;
      }
      throw e;
    }
  }

  // 2) طابور مؤجل سابق + موعد مجدول مستحق؟
  const sch = await getSchedule(c), slot = lastSlot(sch, c.now());
  const initState = (await c.store.kvGet('drive.state')) || {};
  const prevQueue: { year: number; source: 'archive' | 'live' }[] = Array.isArray(initState.queue) ? initState.queue : [];
  const dueNow = Boolean(slot && (!initState.lastSlot || Number(initState.lastSlot) < slot));

  const todo: { year: number; source: 'archive' | 'live' }[] = [...prevQueue];
  const seenTodo = new Set(todo.map((t) => `${t.source}:${t.year}`));

  if (dueNow && slot) {
    const localYear = new Date(c.now().getTime() + tzOffsetMin(c.now().getTime(), sch.tz) * 60000).getUTCFullYear();
    initState.lastSlot = slot;
    initState.queue = [];
    await c.store.kvSet('drive.state', initState);              // نحجز الموعد أولاً حتى لا يتكرر

    const liveSum = await c.store.scopeSummary({
      mode: 'year', year: localYear, season: null, from: null, to: null, source: 'live',
      tables: ALL_SCOPE_TABLES, incUndatedDaily: true, includeImages: false,
    });
    const liveCounts = liveSum?.counts || {};
    if (ALL_SCOPE_TABLES.some((t) => Number(liveCounts[t] || 0) > 0) && !seenTodo.has(`live:${localYear}`)) {
      seenTodo.add(`live:${localYear}`);
      todo.push({ year: localYear, source: 'live' });
    }
    for (const a of await c.store.archivedYears()) {
      if ((initState.archBacked || {})[a.year] !== a.content_hash && !seenTodo.has(`archive:${a.year}`)) {
        seenTodo.add(`archive:${a.year}`);
        todo.push({ year: a.year, source: 'archive' });
      }
    }
  } else if (prevQueue.length) {
    initState.queue = [];
    await c.store.kvSet('drive.state', initState);
  }

  if (!todo.length) return out;

  const openSched = new Set(
    (await c.store.jobsOpen())
      .filter((j) => j.kind === 'backup' && j.trigger === 'schedule')
      .map((j) => `${j.source}:${j.year}`),
  );
  const deferredQueue: { year: number; source: 'archive' | 'live' }[] = [];

  for (let i = 0; i < todo.length; i++) {
    const t = todo[i];
    if (openSched.has(`${t.source}:${t.year}`)) continue;
    if (!hasBudget()) {
      deferredQueue.push(...todo.slice(i));
      break;
    }
    try {
      const zid = await zipBackupStart(c, { mode: 'year', year: t.year, source: t.source, incUndatedDaily: true, includeImages: true }, 'schedule', user);
      out.started.push(zid);
      out.ran = true;
      if (hasBudget()) {
        try {
          await backupStep(c, zid, remainingBudget());
          out.advanced.push(zid);
        } catch (e) {
          if (e instanceof HttpErr && (e.code === 'job_locked' || e.code === 'job_lock_lost' || e.code === 'concurrent_step_conflict')) {
            out.skippedLocked.push(zid);
          } else {
            throw e;
          }
        }
      }
    } catch (e) {
      await c.store.notify('err', `فشل النسخ المجدول لسنة ${t.year}`, (e as Error).message.slice(0, 200), t.year);
    }
  }

  if (deferredQueue.length) {
    const latestState = (await c.store.kvGet('drive.state')) || {};
    latestState.queue = deferredQueue;
    await c.store.kvSet('drive.state', latestState);
  }
  return out;
}

// ======================================================================
//  الحالة العامة للواجهة
// ======================================================================
async function statusOf(c: Ctx) {
  const vault = vaultOf(c);
  const [bucket, schedule, state, jobs, archived] = await Promise.all([
    missingSecrets().length
      ? Promise.resolve<{ ok: boolean; public?: boolean; error?: string }>({ ok: false, error: 'إعدادات الخادم غير مكتملة' })
      : vault.checkBucket(),
    getSchedule(c),
    c.store.kvGet('drive.state').then((x) => x || {}),
    c.store.jobsRecent(25),
    c.store.archivedYears(),
  ]);
  const lastDone = jobs.find((j) => j.kind === 'backup' && j.status === 'done');
  const lastBad = jobs.find((j) => j.kind === 'backup' && (j.status === 'failed' || j.status === 'partial'));
  const perYear: Record<number, any> = {};
  for (const j of [...jobs].reverse()) if (j.kind === 'backup' && j.year) perYear[j.year] = { ...(perYear[j.year] || {}), last: j };
  return {
    provider: 'supabase-storage',
    bucket: ARCHIVE_BUCKET(),
    storageReady: bucket.ok,
    bucketPrivate: bucket.ok ? !bucket.public : null,
    storageError: bucket.ok ? null : (bucket.error || `مخزن ${ARCHIVE_BUCKET()} غير جاهز`),
    originsConfigured: allowedOrigins().length > 0,
    secretsMissing: missingSecrets(),
    connected: bucket.ok,
    account: null,
    folder: { id: ARCHIVE_BUCKET(), name: ARCHIVE_BUCKET(), url: null },
    schedule, lastScheduledSlot: state.lastSlot || null,
    lastSuccess: lastDone ? { at: lastDone.finished_at, year: lastDone.year, bytes: Number(lastDone.bytes_total), files: lastDone.files_done, source: lastDone.source } : null,
    lastFailure: lastBad ? { at: lastBad.finished_at, year: lastBad.year, error: lastBad.error, jobId: lastBad.id } : null,
    archivedBacked: Object.fromEntries(archived.map((a: any) => [a.year, (state.archBacked || {})[a.year] === a.content_hash])),
    openJobs: jobs.filter((j) => ['pending', 'running', 'partial'].includes(j.status)).map((j) => j.id),
  };
}

// ======================================================================
//  الموجّه
// ======================================================================
export async function handle(req: Request, c: Ctx): Promise<Response> {
  const reqOrigin = req.headers.get('origin');
  if (req.method === 'OPTIONS') {
    if (reqOrigin && !matchOrigin(reqOrigin)) {
      return new Response(JSON.stringify({ error: 'bad_origin', message: 'عنوان الموقع غير مضاف في APP_ORIGINS' }), { status: 403, headers: { 'Content-Type': 'application/json', 'Vary': 'Origin' } });
    }
    return new Response('ok', { status: 200, headers: corsHeaders(req) });
  }
  const url = new URL(req.url);
  try {
    if (req.method === 'GET' && (/\/download-zip\/?$/.test(url.pathname) || url.searchParams.get('action') === 'download-zip')) {
      if (reqOrigin && !matchOrigin(reqOrigin)) throw new HttpErr('bad_origin', 'عنوان الموقع غير مضاف في APP_ORIGINS', 403);
      return await downloadZipByToken(c, req, url);
    }
    if (req.method !== 'POST') throw new HttpErr('method_not_allowed', 'POST only', 405);
    if (reqOrigin && !matchOrigin(reqOrigin)) throw new HttpErr('bad_origin', 'عنوان الموقع غير مضاف في APP_ORIGINS', 403);
    const b = await req.json().catch(() => ({})), action = String(b.action || '');

    // --- الجدولة من الخادم (cron): بسرّ مشترك، بلا مستخدم ---
    if (action === 'cron-tick') {
      const sec = req.headers.get('x-cron-secret') || '', cronSec = env('CRON_SECRET');
      if (!cronSec || !(await safeEq(sec, cronSec))) throw new HttpErr('unauthorized', 'unauthorized', 401);
      const isTest = env('SILIO_TEST') === '1';
      const budgetMs = isTest && b.budgetMs !== undefined ? Math.max(0, Number(b.budgetMs)) : STEP_BUDGET_MS;
      return json(await tick(c, { id: null, name: 'الجدولة التلقائية' }, budgetMs), 200, req);
    }

    // --- كل ما عداه: مدير فعّال فقط، يُتحقق منه هنا على الخادم ---
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const u = jwt ? await c.store.getUser(jwt) : null;
    if (!u) throw new HttpErr('unauthorized', 'سجّل الدخول أولاً', 401);
    const me = await c.store.userInfo(u.id);
    if (!me || me.role !== 'a' || me.off) throw new HttpErr('forbidden', 'هذه العملية للمدير فقط', 403);
    const user = { id: u.id, name: me.name };

    switch (action) {
      case 'status': return json(await statusOf(c), 200, req);
      case 'save-schedule': {
        const s = b.schedule || {}, mode = ['off', 'daily', 'weekly', 'monthly'].includes(s.mode) ? s.mode : 'off';
        const tz = (() => { try { new Intl.DateTimeFormat('en', { timeZone: s.tz }); return s.tz; } catch { return DEF_SCHEDULE.tz; } })();
        const val: Schedule = { mode, hour: Math.min(23, Math.max(0, Math.floor(Number(s.hour) || 0))), dow: Math.min(6, Math.max(0, Math.floor(Number(s.dow) || 0))), dom: Math.min(31, Math.max(1, Math.floor(Number(s.dom) || 1))), tz };
        await c.store.kvSet('drive.schedule', val);
        const st = (await c.store.kvGet('drive.state')) || {}; st.lastSlot = lastSlot(val, c.now());   // لا نشغّل فوراً بأثر رجعي عند التفعيل
        await c.store.kvSet('drive.state', st);
        await c.store.event('drive.schedule', null, user.id, user.name, val);
        return json({ ok: true, schedule: val }, 200, req);
      }
      case 'scope-summary': return json(await c.store.scopeSummary(parseScope(b)), 200, req);
      case 'zip-backup-start': {
        const id = await zipBackupStart(c, b, 'manual', user);
        return json({ jobId: id, job: await c.store.jobGet(id) }, 200, req);
      }
      case 'backup-start': {
        if (b.format === 'zip' || b.scope) {
          const id = await zipBackupStart(c, b, 'manual', user);
          return json({ jobId: id, job: await c.store.jobGet(id) }, 200, req);
        }
        const year = Number(b.year), source = b.source === 'live' ? 'live' : 'archive';
        const id = await backupStart(c, year, source, 'manual', user);
        return json({ jobId: id, job: await c.store.jobGet(id) }, 200, req);
      }
      case 'backup-step': {
        const isTest = env('SILIO_TEST') === '1';
        const budgetMs = isTest && b.budgetMs !== undefined ? Math.max(1, Number(b.budgetMs)) : STEP_BUDGET_MS;
        const zipOpts: ZipStepOpts = isTest ? {
          ...(b.maxEntriesPerStep !== undefined ? { maxEntriesPerStep: Math.max(1, Number(b.maxEntriesPerStep)) } : {}),
          ...(b.pageSize !== undefined ? { pageSize: Math.max(1, Number(b.pageSize)) } : {}),
          ...(b.stagePartBytes !== undefined ? { stagePartBytes: Math.max(512, Number(b.stagePartBytes)) } : {}),
          ...(b.tusChunkBytes !== undefined ? { tusChunkBytes: Math.max(512, Number(b.tusChunkBytes)) } : {}),
          ...(b.directPutMax !== undefined ? { directPutMax: Math.max(0, Number(b.directPutMax)) } : {}),
        } : {};
        const j = await backupStep(c, String(b.jobId || ''), budgetMs, zipOpts);
        return json({ job: j }, 200, req);
      }
      case 'backup-retry': { const id = await backupRetry(c, String(b.jobId || ''), user); const j = await backupStep(c, id, 20_000); return json({ jobId: id, job: j }, 200, req); }
      case 'job-files': return json({ job: await c.store.jobGet(String(b.jobId || '')), files: await c.store.filesList(String(b.jobId || '')) }, 200, req);
      case 'run-due': {
        const isTest = env('SILIO_TEST') === '1';
        const budgetMs = isTest && b.budgetMs !== undefined ? Math.max(0, Number(b.budgetMs)) : STEP_BUDGET_MS;
        return json(await tick(c, user, budgetMs), 200, req);
      }
      case 'download-token': return json(await createDownloadToken(c, req, url, b, user), 200, req);
      case 'list-backups': return json({ backups: await listBackups(c), zipBackups: await listZipBackups(c) }, 200, req);
      case 'inspect-backup': return json(await inspectBackup(c, String(b.driveFileId || b.storagePath || b.manifestId || ''), { verifyPayloads: b.verifyPayloads !== false }), 200, req);
      case 'restore-preview': return json(await inspectBackup(c, String(b.driveFileId || b.storagePath || b.manifestId || ''), { verifyPayloads: b.verifyPayloads !== false }), 200, req);
      case 'restore-start': {
        const id = await restoreStart(c, b, user);
        return json({ jobId: id, job: await c.store.jobGet(id) }, 200, req);
      }
      case 'restore-step': {
        const isTest = env('SILIO_TEST') === '1';
        const budgetMs = isTest && b.budgetMs !== undefined ? Math.max(1, Number(b.budgetMs)) : STEP_BUDGET_MS;
        const stepOpts: ZipStepOpts = isTest && b.maxEntriesPerStep !== undefined ? { maxEntriesPerStep: Math.max(1, Number(b.maxEntriesPerStep)) } : {};
        const j = await restoreStep(c, String(b.jobId || ''), budgetMs, stepOpts);
        return json({ job: j }, 200, req);
      }
      case 'restore-apply': return json(await restoreApply(c, b, user), 200, req);
      case 'cleanup-restore-blobs': return json({ ok: true, ...(await cleanupOrphanRestoreBlobs(c, RESTORE_BLOBS_PREFIX, Number(b.graceSeconds ?? 86400) || 86400)) }, 200, req);
      case 'excel-data': return json(await handleExcelData(c, b), 200, req);
      case 'excel-export': return await handleExcelExport(c, req, b);
      default: throw new HttpErr('unknown_action', 'إجراء غير معروف', 400);
    }
  } catch (e) {
    if (e instanceof HttpErr) return json({ error: e.code, message: e.message }, e.status, req);
    console.error('drive-archive', e);
    return json({ error: 'internal', message: 'خطأ غير متوقع في الخادم' }, 500, req);
  }
}

if (env('SILIO_TEST') !== '1') {
  const store = supabaseStore();
  Deno.serve((req) => handle(req, { store, fetchFn: fetch, now: () => new Date() }));
}
