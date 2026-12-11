// =====================================================================
// Supabase Edge Function: drive-backup
// نسخة احتياطية كاملة من CUT SILIO إلى جوجل درايف + استعادة من نسخة سابقة.
//
// • القراءة/الكتابة على قاعدة البيانات والتخزين بمفتاح الخدمة (service role).
// • كل إجراء من المتصفح يتطلب JWT مدير فعّال (users.role = 'a' و off = false).
// • التشغيل المجدول (كل ٦ شهور) يمرّر x-cron-secret فقط.
// • رمز تحديث جوجل يُخزَّن مشفّراً AES-GCM في public.drive_connection (سرّ DRIVE_TOKEN_KEY).
//
// الأسرار المطلوبة: DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET, DRIVE_TOKEN_KEY, CRON_SECRET
// تُحقن تلقائياً: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY
// =====================================================================
const env = (k: string) => Deno.env.get(k) ?? '';

const SB = env('SUPABASE_URL').replace(/\/+$/, '');
const SR = env('SUPABASE_SERVICE_ROLE_KEY');
const ANON = env('SUPABASE_ANON_KEY');
const CLIENT_ID = env('DRIVE_CLIENT_ID');
const CLIENT_SECRET = env('DRIVE_CLIENT_SECRET');
const TOKEN_KEY = env('DRIVE_TOKEN_KEY');
const CRON_SECRET = env('CRON_SECRET');
const ROOT_NAME = env('DRIVE_ROOT_NAME') || 'CUT-SILIO Backups';

const SCOPE = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';
const REDIRECT_URI = () => SB + '/functions/v1/drive-backup/oauth';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const BUCKETS = ['model-images', 'archive-backups'];
const STEP_BUDGET_MS = 75_000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (code: string, message: string, s = 400) => json({ ok: false, error: code, message }, s);

// ======================================================================
//  أدوات عامة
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
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeName(s: string): string {
  return String(s == null ? '' : s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180);
}
function pad(n: number): string { return String(n).padStart(2, '0'); }
function stamp(d = new Date()): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
function toCsv(rows: any[]): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v: any) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [cols.join(',')];
  for (const r of rows) lines.push(cols.map((c) => cell(r[c])).join(','));
  return '\uFEFF' + lines.join('\r\n');
}
// ---------- ZIP (تخزين بلا ضغط) لحزمة واحدة داخل فولدر النسخة ----------
const CRC_T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(u: Uint8Array): number {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < u.length; i++) c = CRC_T[(c ^ u[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zipStore(files: { name: string; bytes: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const now = new Date();
  const dt = ((now.getUTCFullYear() - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate();
  const tm = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1);
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.bytes);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, tm, true); lh.setUint16(12, dt, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, f.bytes.length, true); lh.setUint32(22, f.bytes.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, f.bytes);

    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, tm, true); ch.setUint16(14, dt, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, f.bytes.length, true); ch.setUint32(24, f.bytes.length, true);
    ch.setUint16(28, name.length, true); ch.setUint16(30, 0, true); ch.setUint16(32, 0, true);
    ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);

    offset += 30 + name.length + f.bytes.length;
  }
  let cdSize = 0;
  for (const c of central) cdSize += c.length;
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(4, 0, true); eocd.setUint16(6, 0, true);
  eocd.setUint16(8, files.length, true); eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, cdSize, true); eocd.setUint32(16, offset, true);
  eocd.setUint16(20, 0, true);
  const all = [...parts, ...central, new Uint8Array(eocd.buffer)];
  let total = 0;
  for (const a of all) total += a.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const a of all) { out.set(a, at); at += a.length; }
  return out;
}

function toJsonl(rows: any[]): string {
  return rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
}

// ======================================================================
//  قاعدة البيانات (PostgREST) والتخزين
// ======================================================================
function sbHeaders(extra: Record<string, string> = {}) {
  return { apikey: SR, Authorization: 'Bearer ' + SR, 'Content-Type': 'application/json', ...extra };
}
async function restGet(path: string): Promise<any[]> {
  const r = await fetch(SB + '/rest/v1' + path, { headers: sbHeaders() });
  if (!r.ok) throw new Error('rest_get_failed ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return await r.json();
}
async function restInsert(table: string, row: any): Promise<any> {
  const r = await fetch(SB + '/rest/v1/' + table, {
    method: 'POST',
    headers: sbHeaders({ Prefer: 'return=representation' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error('rest_insert_failed ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const d = await r.json();
  return Array.isArray(d) ? d[0] : d;
}
async function restPatch(table: string, filter: string, patch: any): Promise<void> {
  const r = await fetch(SB + '/rest/v1/' + table + '?' + filter, {
    method: 'PATCH',
    headers: sbHeaders({ Prefer: 'return=minimal' }),
    body: JSON.stringify(patch),
  });
  if (!r.ok) throw new Error('rest_patch_failed ' + r.status + ' ' + (await r.text()).slice(0, 200));
}
async function restRpc(name: string, args: any): Promise<any> {
  const r = await fetch(SB + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: sbHeaders(),
    body: JSON.stringify(args || {}),
  });
  const text = await r.text();
  if (!r.ok) throw new Error('rpc_' + name + '_failed ' + r.status + ' ' + text.slice(0, 300));
  try { return JSON.parse(text); } catch { return text; }
}
async function fetchAllRows(table: string): Promise<any[]> {
  const out: any[] = [];
  const page = 1000;
  let from = 0;
  for (;;) {
    const r = await fetch(`${SB}/rest/v1/${table}?select=*`, {
      headers: sbHeaders({ Range: `${from}-${from + page - 1}`, 'Range-Unit': 'items' }),
    });
    if (!r.ok) throw new Error(`table ${table}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const rows = await r.json();
    if (!Array.isArray(rows)) throw new Error(`table ${table}: unexpected body`);
    out.push(...rows);
    if (rows.length < page) break;
    from += page;
  }
  return out;
}
async function storageList(bucket: string, prefix = ''): Promise<{ name: string; path: string }[]> {
  const out: { name: string; path: string }[] = [];
  let offset = 0;
  const limit = 100;
  for (;;) {
    const r = await fetch(`${SB}/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers: sbHeaders(),
      body: JSON.stringify({ prefix, limit, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!r.ok) throw new Error('storage_list_failed ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const items = await r.json();
    for (const it of items) {
      const p = prefix ? prefix + '/' + it.name : it.name;
      const isFolder = !it.id && !it.metadata;
      if (isFolder) out.push(...(await storageList(bucket, p)));
      else out.push({ name: it.name, path: p });
    }
    if (items.length < limit) break;
    offset += limit;
  }
  return out;
}
async function storageDownload(bucket: string, path: string): Promise<Uint8Array> {
  const url = `${SB}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`;
  const r = await fetch(url, { headers: sbHeaders() });
  if (!r.ok) throw new Error('storage_download_failed ' + r.status + ' ' + path);
  return new Uint8Array(await r.arrayBuffer());
}

// ======================================================================
//  جوجل درايف
// ======================================================================
async function driveToken(): Promise<string> {
  const rows = await restGet('/drive_connection?select=refresh_token_enc&id=eq.1');
  const enc = rows[0]?.refresh_token_enc;
  if (!enc) throw new Error('not_connected');
  const refresh = await decSecret(enc);
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    refresh_token: refresh,
    grant_type: 'refresh_token',
  });
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) {
    throw new Error('google_token_failed ' + r.status + ' ' + String(d.error || '').slice(0, 120));
  }
  return d.access_token as string;
}
async function gfetch(url: string, tok: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(url, {
    ...init,
    headers: { Authorization: 'Bearer ' + tok, ...(init.headers || {}) },
  });
  const text = await r.text();
  if (!r.ok) throw new Error('drive_api_failed ' + r.status + ' ' + text.slice(0, 220));
  return text ? JSON.parse(text) : {};
}
async function findFolder(tok: string, name: string, parent: string | null): Promise<string | null> {
  const q = [
    `name='${name.replace(/'/g, "\\'")}'`,
    `mimeType='application/vnd.google-apps.folder'`,
    'trashed=false',
    parent ? `'${parent}' in parents` : '',
  ].filter(Boolean).join(' and ');
  const d = await gfetch(`${DRIVE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=10&spaces=drive`, tok);
  return d.files?.[0]?.id || null;
}
async function createFolder(tok: string, name: string, parent: string | null): Promise<string> {
  const meta: any = { name, mimeType: 'application/vnd.google-apps.folder' };
  if (parent) meta.parents = [parent];
  const d = await gfetch(`${DRIVE}/files?fields=id`, tok, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(meta),
  });
  return d.id as string;
}
async function ensureRoot(tok: string): Promise<string> {
  const rows = await restGet('/drive_connection?select=root_folder_id,folders&id=eq.1');
  const cur = rows[0]?.root_folder_id;
  if (cur) return cur;
  const found = (await findFolder(tok, ROOT_NAME, null)) || (await createFolder(tok, ROOT_NAME, null));
  await restPatch('drive_connection', 'id=eq.1', { root_folder_id: found, root_folder_name: ROOT_NAME });
  return found;
}
async function uploadFile(tok: string, parent: string, name: string, mime: string, bytes: Uint8Array): Promise<{ id: string; size: number }> {
  const boundary = 'silio' + Math.random().toString(36).slice(2);
  const meta = JSON.stringify({ name, parents: [parent] });
  const head = new TextEncoder().encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
    `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0); body.set(bytes, head.length); body.set(tail, head.length + bytes.length);
  const r = await fetch(`${UPLOAD}/files?uploadType=multipart&fields=id,size`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + tok, 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  const text = await r.text();
  if (!r.ok) throw new Error('drive_upload_failed ' + r.status + ' ' + text.slice(0, 220));
  const d = JSON.parse(text);
  return { id: d.id, size: Number(d.size || bytes.length) };
}
async function listChildren(tok: string, parent: string): Promise<any[]> {
  const q = encodeURIComponent(`'${parent}' in parents and trashed=false`);
  const d = await gfetch(
    `${DRIVE}/files?q=${q}&fields=files(id,name,mimeType,size,createdTime,modifiedTime)&pageSize=200&orderBy=createdTime desc`,
    tok,
  );
  return d.files || [];
}
async function downloadFile(tok: string, id: string): Promise<Uint8Array> {
  const r = await fetch(`${DRIVE}/files/${id}?alt=media`, { headers: { Authorization: 'Bearer ' + tok } });
  if (!r.ok) throw new Error('drive_download_failed ' + r.status);
  return new Uint8Array(await r.arrayBuffer());
}
// manifest.json is written inside the backup's "data" subfolder, so every reader
// must look there (root first for old backups, then data/).
async function readManifestFile(tok: string, folderId: string): Promise<any | null> {
  const direct = await readJsonFile(tok, folderId, 'manifest.json').catch(() => null);
  if (direct) return direct;
  const kids = await listChildren(tok, folderId);
  const dataDir = kids.find((k) => k.name === 'data' && k.mimeType === 'application/vnd.google-apps.folder');
  if (!dataDir) return null;
  return await readJsonFile(tok, dataDir.id, 'manifest.json').catch(() => null);
}

async function readJsonFile(tok: string, parent: string, name: string): Promise<any | null> {
  const kids = await listChildren(tok, parent);
  const f = kids.find((k) => k.name === name);
  if (!f) return null;
  try { return JSON.parse(new TextDecoder().decode(await downloadFile(tok, f.id))); } catch { return null; }
}

// ======================================================================
//  الهوية
// ======================================================================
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

// ======================================================================
//  إنشاء النسخة (push) — بخطوات محدودة زمنياً، تُستكمل بـ tick
// ======================================================================
type Cursor = {
  phase: 'data' | 'files' | 'verify' | 'done';
  manifestWritten?: boolean;
  manifestFileId?: string;
  verified?: any;
  tables: string[];
  ti: number;
  objects: { bucket: string; path: string }[];
  oi: number;
  folderId: string;
  rootId: string;
  dataFolderId?: string;
  counts: Record<string, number>;
  bytes: number;
  uploaded: number;
  startedAt: string;
  // نطاق تاريخي (تصدير نطاق فقط، بدون حذف). غيابه = نسخة كاملة.
  range?: { from: string; to: string } | null;
  // موديلات محددة بالمعرّف (تصدير المحدد فقط). غيابه = ليس تصدير موديلات.
  models?: string[] | null;
  folderName?: string;
};

async function jobPatch(jobId: string, patch: any) {
  await restPatch('drive_jobs', 'id=eq.' + jobId, patch);
}
const STALE_JOB_MS = 20 * 60 * 1000;
// A backup upload is driven by the open browser tab. If the tab closes, the job
// would sit "running" forever; after 20 minutes with no finish it is marked failed
// so the screen can show it stopped and offer a retry.
async function sweepStaleJobs() {
  try {
    const rows = await restGet('/drive_jobs?select=id,status,started_at,created_at&status=eq.running&kind=eq.backup&limit=20');
    const now = Date.now();
    for (const j of rows || []) {
      const t = new Date(j.started_at || j.created_at).getTime();
      if (!isFinite(t) || now - t < STALE_JOB_MS) continue;
      await restPatch('drive_jobs', 'id=eq.' + j.id, {
        status: 'failed',
        error: 'stale_timeout',
        finished_at: new Date().toISOString(),
      });
    }
  } catch (_) { /* never block the request */ }
}

async function jobGet(jobId: string): Promise<any | null> {
  const rows = await restGet(`/drive_jobs?select=*&id=eq.${jobId}`);
  return rows[0] || null;
}

// معرّفات موديلات: مصفوفة معرّفات نصية صحيحة، بلا تكرار، ١..٢٠٠
function normIds(v: any): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const x of v) {
    const s = String(x || '').trim();
    if (!/^[A-Za-z0-9-]{8,64}$/.test(s)) return null;
    if (out.indexOf(s) === -1) out.push(s);
  }
  if (!out.length || out.length > 200) return null;
  return out;
}

async function startJob(
  who: { id?: string; name?: string } | null,
  trigger: 'manual' | 'schedule',
  range: { from: string; to: string } | null = null,
  models: string[] | null = null,
) {
  const job = await restInsert('drive_jobs', {
    kind: 'backup',
    source: 'live',
    trigger,
    status: 'running',
    started_at: new Date().toISOString(),
    created_by: who?.id || null,
    created_by_name: who?.name || (trigger === 'schedule' ? 'تلقائي' : 'مدير'),
    meta: { phase: 'starting', range, models: models && models.length ? models : null },
  });
  return { jobId: job.id as string };
}

async function runSteps(jobId: string, budgetMs = STEP_BUDGET_MS): Promise<{ done: boolean; summary?: any; jobId: string }> {
  const t0 = Date.now();
  const job = await jobGet(jobId);
  if (!job) throw new Error('job_not_found');
  if (job.status === 'done' || job.status === 'partial' || job.status === 'failed') {
    return { done: true, summary: job.meta, jobId };
  }

  const tok = await driveToken();
  let cur: Cursor = (job.meta && job.meta.cursor) as Cursor;
  const range = (job.meta?.range as { from: string; to: string } | null | undefined) || null;
  const metaModels = Array.isArray(job.meta?.models) ? job.meta.models : (Array.isArray(job.meta?.cursor?.models) ? job.meta.cursor.models : null);
  const modelsIds: string[] | null = (metaModels && metaModels.length) ? (metaModels as string[]).map(String) : null;

  if (!cur || !cur.folderId) {
    const rootId = await ensureRoot(tok);
    const name = modelsIds
      ? `موديلات محددة (${stamp()})`
      : range
      ? `نطاق ${range.from} إلى ${range.to} (${stamp()})`
      : `${stamp()} (${job.trigger === 'schedule' ? 'تلقائي' : 'يدوي'})`;
    const folderName = safeName(name);
    const folderId = await createFolder(tok, folderName, rootId);
    const dataFolderId = await createFolder(tok, 'data', folderId);
    const tables = modelsIds
      ? ['models']
      : (range
        ? ((await restRpc('silio_drive_range_tables', {})) as string[])
        : ((await restRpc('silio_drive_tables', {})) as string[]));
    if (!Array.isArray(tables) || !tables.length) throw new Error('tables_unavailable');
    const objects: { bucket: string; path: string }[] = [];
    if (!range && !modelsIds) {
      await createFolder(tok, 'images', folderId);
      await createFolder(tok, 'backups', folderId);
      for (const b of BUCKETS) {
        try {
          for (const o of await storageList(b)) objects.push({ bucket: b, path: o.path });
        } catch { /* bucket may not exist */ }
      }
    }
    cur = {
      phase: 'data', tables, ti: 0, objects, oi: 0, folderId, rootId, dataFolderId,
      counts: {}, bytes: 0, uploaded: 0, startedAt: new Date().toISOString(),
      range, folderName, models: modelsIds,
    };
    await jobPatch(jobId, { meta: { cursor: cur, range }, files_total: tables.length * 2 + objects.length + 2 });
  }

  const put = async (parent: string, name: string, mime: string, bytes: Uint8Array, kind: string, folderKey: string, logical: string, sourcePath?: string) => {
    const up = await uploadFile(tok, parent, name, mime, bytes);
    cur.bytes += up.size;
    cur.uploaded += 1;
    if (logical === 'data/manifest.json') cur.manifestFileId = up.id;
    await fetch(SB + '/rest/v1/drive_job_files', {
      method: 'POST',
      headers: sbHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({
        job_id: jobId, path: logical, kind, folder_key: folderKey, drive_name: name,
        status: 'done', size: up.size, sha256: await sha256Hex(bytes), drive_file_id: up.id,
        source_path: sourcePath || null, attempts: 1, updated_at: new Date().toISOString(),
      }),
    });
  };

  while (Date.now() - t0 < budgetMs) {
    if (cur.phase === 'data') {
      if (cur.ti >= cur.tables.length) { cur.phase = 'files'; continue; }
      const t = cur.tables[cur.ti];
      const rows = (cur.models && cur.models.length)
        ? ((await restGet('/models?select=*&id=in.(' + cur.models.map((x) => encodeURIComponent(String(x))).join(',') + ')')) as any[])
        : cur.range
        ? ((await restRpc('silio_drive_range_rows', {
            p_table: t, p_from: cur.range.from, p_to: cur.range.to,
          })) as any[])
        : await fetchAllRows(t);
      cur.counts[t] = rows.length;
      const csv = toCsv(rows);
      const jsonl = toJsonl(rows);
      await put(cur.dataFolderId!, safeName(t + '.csv'), 'text/csv; charset=utf-8', new TextEncoder().encode(csv), 'json', 'data', `data/${t}.csv`);
      await put(cur.dataFolderId!, safeName(t + '.jsonl'), 'application/x-ndjson', new TextEncoder().encode(jsonl), 'json', 'data', `data/${t}.jsonl`);
      cur.ti += 1;
      await jobPatch(jobId, { meta: { cursor: cur }, files_done: cur.uploaded, bytes_done: cur.bytes });
      continue;
    }

    if (cur.phase === 'files') {
      if (cur.oi >= cur.objects.length) {
        if (!cur.manifestWritten) {
          const manifest = {
            app: 'CUT-SILIO',
            created_at: new Date().toISOString(),
            started_at: cur.startedAt,
            kind: cur.models ? 'models' : (cur.range ? 'range' : 'full'),
            range: cur.range || null,
            models: cur.models || null,
            trigger: job.trigger,
            created_by: job.created_by_name || '',
            folder_id: cur.folderId,
            tables: cur.counts,
            table_count: cur.tables.length,
            objects: cur.objects.length,
            files_uploaded: cur.uploaded,
            bytes: cur.bytes,
            scope: SCOPE,
          };
          await put(cur.dataFolderId!, 'manifest.json', 'application/json', new TextEncoder().encode(JSON.stringify(manifest, null, 2)), 'manifest', 'data', 'data/manifest.json');
          const schemaSql = await buildSchemaSql();
          await put(cur.dataFolderId!, 'schema.sql', 'text/plain; charset=utf-8', new TextEncoder().encode(schemaSql), 'json', 'data', 'data/schema.sql');
          cur.manifestWritten = true;
        }
        cur.phase = 'verify';
        await jobPatch(jobId, { meta: { cursor: cur }, files_done: cur.uploaded, bytes_done: cur.bytes });
        continue;
      }
      const o = cur.objects[cur.oi];
      const bytes = await storageDownload(o.bucket, o.path);
      const parent = o.bucket === 'model-images'
        ? (await ensureSub(tok, cur.folderId, ['images', ...o.path.split('/').slice(0, -1)]))
        : (await ensureSub(tok, cur.folderId, ['backups', ...o.path.split('/').slice(0, -1)]));
      const lower = o.path.toLowerCase();
      const mime = lower.endsWith('.png') ? 'image/png'
        : /\.jpe?g$/.test(lower) ? 'image/jpeg'
        : lower.endsWith('.webp') ? 'image/webp'
        : lower.endsWith('.pdf') ? 'application/pdf'
        : 'application/octet-stream';
      await put(
        parent, safeName(o.path.split('/').pop() || 'file'), mime, bytes,
        o.bucket === 'model-images' ? 'image' : 'type_image',
        o.bucket === 'model-images' ? 'images' : 'backup',
        `${o.bucket}/${o.path}`, `${o.bucket}/${o.path}`,
      );
      cur.oi += 1;
      await jobPatch(jobId, { meta: { cursor: cur }, files_done: cur.uploaded, bytes_done: cur.bytes });
      continue;
    }

    if (cur.phase === 'verify') {
      const v = await verifyRun(tok, jobId, cur);
      cur.verified = v;
      if (!v.ok) {
        await jobPatch(jobId, {
          status: 'partial', finished_at: new Date().toISOString(), error: 'verify_failed',
          meta: { cursor: cur, verified: v, folderId: cur.folderId, models: cur.models || null },
        });
        return { done: true, summary: { ok: false, verified: v, folderId: cur.folderId }, jobId };
      }
      cur.phase = 'done';
      continue;
    }
    break;
  }

  if (cur.phase !== 'done') {
    await jobPatch(jobId, { meta: { cursor: cur }, files_done: cur.uploaded, bytes_done: cur.bytes });
    return { done: false, jobId };
  }

  const summary = {
    ok: true,
    kind: cur.models ? 'models' : (cur.range ? 'range' : 'full'),
    range: cur.range || null,
    models: cur.models || null,
    folder_id: cur.folderId,
    folder_name: cur.folderName || `${stamp()} (${job.trigger === 'schedule' ? 'تلقائي' : 'يدوي'})`,
    tables: cur.counts,
    table_count: cur.tables.length,
    objects: cur.objects.length,
    files_uploaded: cur.uploaded,
    bytes: cur.bytes,
    verified: cur.verified || null,
  };
  await jobPatch(jobId, {
    status: 'done',
    finished_at: new Date().toISOString(),
    files_done: cur.uploaded,
    bytes_done: cur.bytes,
    meta: { cursor: cur, summary, verified: cur.verified || null, folderId: cur.folderId, rootId: cur.rootId, range: cur.range || null, models: cur.models || null },
  });
  return { done: true, summary, jobId };
}

// قائمة كل الملفات تحت فولدر (بالمسار الكامل)
async function listAll(tok: string, folderId: string, prefix = ''): Promise<{ id: string; name: string; path: string; size: number; mimeType: string }[]> {
  const out: { id: string; name: string; path: string; size: number; mimeType: string }[] = [];
  const kids = await listChildren(tok, folderId);
  for (const k of kids) {
    const p = prefix ? prefix + '/' + k.name : k.name;
    if (k.mimeType === 'application/vnd.google-apps.folder') out.push(...(await listAll(tok, k.id, p)));
    else out.push({ id: k.id, name: k.name, path: p, size: Number(k.size || 0), mimeType: k.mimeType });
  }
  return out;
}

// التحقق: كل ملف سُجّل في الدفتر يجب أن يوجد في الدرايف بنفس الحجم ونفس البصمة (sha256 بعد إعادة التنزيل)
const ZIP_CAP_BYTES = 120 * 1024 * 1024;

async function verifyRun(tok: string, jobId: string, cur: Cursor) {
  const expected = await restGet(`/drive_job_files?select=path,drive_name,size,sha256,drive_file_id&job_id=eq.${jobId}`);
  const inDrive = await listAll(tok, cur.folderId);
  const mismatches: any[] = [];
  const collected: { name: string; bytes: Uint8Array }[] = [];
  let bytes = 0;
  for (const f of expected) {
    const cand = inDrive.filter((d) => d.name === f.drive_name);
    const hit = cand.find((d) => Number(d.size) === Number(f.size)) || cand[0];
    if (!hit) { mismatches.push({ path: f.path, reason: 'missing_in_drive' }); continue; }
    if (Number(hit.size) !== Number(f.size)) { mismatches.push({ path: f.path, reason: 'size_mismatch', expected: f.size, actual: hit.size }); continue; }
    try {
      const bytesInDrive = await downloadFile(tok, hit.id);
      const h = await sha256Hex(bytesInDrive);
      if (h !== f.sha256) mismatches.push({ path: f.path, reason: 'sha256_mismatch' });
      else {
        bytes += Number(f.size);
        if (bytes <= ZIP_CAP_BYTES) collected.push({ name: String(f.path), bytes: bytesInDrive });
      }
    } catch (e) {
      mismatches.push({ path: f.path, reason: 'read_failed: ' + String((e as Error)?.message || e).slice(0, 80) });
    }
  }
  let zipInfo: any = null;
  if (mismatches.length === 0 && expected.length > 0) {
    try {
      if (bytes <= ZIP_CAP_BYTES && collected.length) {
        const zipName = `CUT-SILIO-${stamp().replace(/[: ]/g, '-')}.zip`;
        const zipBytes = zipStore(collected);
        const up = await uploadFile(tok, cur.folderId, zipName, 'application/zip', zipBytes);
        const zipSha = await sha256Hex(zipBytes);
        await fetch(SB + '/rest/v1/drive_job_files', {
          method: 'POST',
          headers: sbHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
          body: JSON.stringify({
            job_id: jobId, path: 'zip/' + zipName, kind: 'zip', folder_key: 'zip', drive_name: zipName,
            status: 'done', size: up.size, sha256: zipSha, drive_file_id: up.id, attempts: 1,
            updated_at: new Date().toISOString(),
          }),
        });
        const back = await downloadFile(tok, up.id);
        const backSha = await sha256Hex(back);
        zipInfo = {
          name: zipName, drive_file_id: up.id, size: up.size, sha256: zipSha,
          verified: backSha === zipSha && back.length === zipBytes.length,
          files_in_zip: collected.length,
        };
        if (!zipInfo.verified) mismatches.push({ path: 'zip/' + zipName, reason: 'zip_sha256_mismatch' });
        if (cur.manifestFileId) {
          const manifestNow = await readManifestFile(tok, cur.folderId).catch(() => null);
          if (manifestNow) {
            manifestNow.zip = { name: zipName, size: up.size, sha256: zipSha };
            await fetch(`${UPLOAD}/files/${cur.manifestFileId}?uploadType=media`, {
              method: 'PATCH',
              headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
              body: JSON.stringify(manifestNow),
            }).catch(() => {});
          }
        }
      } else {
        zipInfo = { skipped: true, reason: 'above_cap_or_empty', bytes };
      }
    } catch (e) {
      zipInfo = { error: String((e as Error)?.message || e).slice(0, 200) };
      mismatches.push({ path: 'zip', reason: 'zip_failed' });
    }
  }
  return {
    ok: mismatches.length === 0 && expected.length > 0,
    checked_at: new Date().toISOString(),
    files_expected: expected.length,
    files_in_drive: inDrive.length,
    bytes_verified: bytes,
    zip: zipInfo,
    mismatches: mismatches.slice(0, 50),
    mismatch_count: mismatches.length,
  };
}

async function ensureSub(tok: string, rootId: string, parts: string[]): Promise<string> {
  let cur = rootId;
  for (const p of parts) {
    const name = safeName(p);
    const found = (await findFolder(tok, name, cur)) || (await createFolder(tok, name, cur));
    cur = found;
  }
  return cur;
}

// بنية قاعدة البيانات نصياً (من information_schema) — لإعادة البناء بدون pg_dump
async function buildSchemaSql(): Promise<string> {
  const ddl = await restRpc('silio_drive_schema', {});
  return typeof ddl === 'string' ? ddl : JSON.stringify(ddl, null, 2);
}

// ======================================================================
//  الإجراءات
// ======================================================================
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);
  const isOauthCallback = url.pathname.endsWith('/oauth');

  try {
    // ---------- رد جوجل بعد الموافقة ----------
    if (isOauthCallback) {
      const code = url.searchParams.get('code') || '';
      const err = url.searchParams.get('error') || '';
      if (err) return htmlPage('تم إلغاء الربط', 'لم تُمنح الصلاحية، ولم يُحفظ أي شيء. يمكنك إغلاق هذه الصفحة والمحاولة لاحقاً.');
      if (!code) return htmlPage('رابط غير صالح', 'لم يصل رمز التفويض من جوجل.');
      if (!CLIENT_ID || !CLIENT_SECRET || !TOKEN_KEY) {
        return htmlPage('الإعداد ناقص', 'لم تُضبط مفاتيح جوجل على الخادم بعد.');
      }
      const body = new URLSearchParams({
        code,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: REDIRECT_URI(),
        grant_type: 'authorization_code',
      });
      const tr = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const td = await tr.json().catch(() => ({}));
      if (!tr.ok || !td.refresh_token) {
        return htmlPage('فشل الربط', 'جوجل لم يُرجع رمز تحديث. ' + String(td.error || tr.status));
      }
      let email = '';
      try {
        const ur = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: 'Bearer ' + td.access_token },
        });
        if (ur.ok) email = (await ur.json()).email || '';
      } catch { /* ignore */ }
      const encrypted = await encSecret(td.refresh_token);
      await fetch(SB + '/rest/v1/drive_connection?on_conflict=id', {
        method: 'POST',
        headers: sbHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
        body: JSON.stringify({
          id: 1,
          account_email: email,
          account_name: email,
          refresh_token_enc: encrypted,
          scope: td.scope || SCOPE,
          connected_at: new Date().toISOString(),
        }),
      });
      return htmlPage('تم ربط جوجل درايف', 'الحساب: ' + (email || '—') + '<br>يمكنك إغلاق هذه الصفحة والعودة إلى البرنامج.');
    }

    if (req.method !== 'POST') return fail('method_not_allowed', 'POST only', 405);
    const b = await req.json().catch(() => ({}));
    const action = String(b.action || '');

    // ---------- التشغيل المجدول ----------
    if (action === 'cron-run') {
      await sweepStaleJobs();
      const given = req.headers.get('x-cron-secret') || '';
      if (!CRON_SECRET || given !== CRON_SECRET) return fail('forbidden', 'bad cron secret', 403);
      if (!CLIENT_ID || !CLIENT_SECRET || !TOKEN_KEY) return fail('not_configured', 'google keys missing', 400);
      const { jobId } = await startJob(null, 'schedule');
      const r = await runSteps(jobId);
      return json({ ok: true, jobId, done: r.done, summary: r.summary || null });
    }

    // ---------- بقية الإجراءات: مدير فعّال فقط ----------
    const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const me = await adminFromJwt(jwt);
    if (!me) return fail('forbidden', 'هذه العملية للمدير فقط', 403);

    if (action === 'status') {
      await sweepStaleJobs();
      const rows = await restGet('/drive_connection?select=account_email,scope,root_folder_id,root_folder_name,connected_at&id=eq.1');
      const jobs = await restGet('/drive_jobs?select=id,status,error,trigger,created_at,finished_at,files_done,bytes_done,meta&kind=eq.backup&order=created_at.desc&limit=5');
      return json({
        ok: true,
        configured: { client_id: !!CLIENT_ID, client_secret: !!CLIENT_SECRET, token_key: !!TOKEN_KEY, cron_secret: !!CRON_SECRET },
        connected: rows[0] || null,
        root_name: ROOT_NAME,
        jobs: jobs.map((j) => ({
          id: j.id, status: j.status, trigger: j.trigger, created_at: j.created_at,
          finished_at: j.finished_at, files: j.files_done, bytes: j.bytes_done,
          error: j.error || null,
          folderId: j.meta?.folderId || null,
          range: j.meta?.range || null,
          tables: j.meta?.summary?.table_count || null,
          objects: j.meta?.summary?.objects || null,
        })),
      });
    }

    if (action === 'auth-url') {
      if (!CLIENT_ID) return fail('not_configured', 'لم يُضبط معرّف تطبيق جوجل بعد', 400);
      const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      u.searchParams.set('client_id', CLIENT_ID);
      u.searchParams.set('redirect_uri', REDIRECT_URI());
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', SCOPE);
      u.searchParams.set('access_type', 'offline');
      u.searchParams.set('prompt', 'consent');
      u.searchParams.set('include_granted_scopes', 'true');
      u.searchParams.set('login_hint', 'battahm68@gmail.com');
      return json({ ok: true, url: u.toString(), redirect_uri: REDIRECT_URI() });
    }

    if (action === 'disconnect') {
      await fetch(SB + '/rest/v1/drive_connection?id=eq.1', { method: 'DELETE', headers: sbHeaders() });
      return json({ ok: true });
    }

    if (action === 'run') {
      await sweepStaleJobs();
      if (!CLIENT_ID || !CLIENT_SECRET || !TOKEN_KEY) return fail('not_configured', 'مفاتيح جوجل غير مضبوطة على الخادم بعد', 400);
      const { jobId } = await startJob(me, 'manual');
      const r = await runSteps(jobId);
      return json({ ok: true, jobId, done: r.done, summary: r.summary || null });
    }

    // تصدير نطاق تاريخي إلى الدرايف فقط — لا حذف إطلاقاً
    if (action === 'range-export') {
      if (!CLIENT_ID || !CLIENT_SECRET || !TOKEN_KEY) return fail('not_configured', 'مفاتيح جوجل غير مضبوطة على الخادم بعد', 400);
      const from = String(b.from || '');
      const to = String(b.to || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return fail('bad_range', 'التاريخ بصيغة YYYY-MM-DD');
      }
      if (to < from) return fail('bad_range', 'نهاية النطاق قبل بدايته');
      const { jobId } = await startJob(me, 'manual', { from, to });
      const r = await runSteps(jobId);
      return json({ ok: true, jobId, done: r.done, summary: r.summary || null });
    }

    // قائمة الموديلات بأرقامها — تُقرأ بمفتاح الخدمة حتى تظهر كلها بلا قيود صلاحيات
    if (action === 'models-list') {
      const rows = await restGet('/models?select=id,season,data');
      const models = (rows || []).map((r: any) => ({
        id: String(r.id),
        season: String(r.season || ''),
        code: String((r.data && r.data.code) || ''),
        type: String((r.data && r.data.type) || ''),
        kind: String((r.data && r.data.kind) || ''),
        done: !!(r.data && r.data.done),
      })).sort((a: any, b: any) =>
        a.season === b.season
          ? String(a.code).localeCompare(String(b.code), 'ar', { numeric: true })
          : String(a.season).localeCompare(String(b.season))
      );
      return json({ ok: true, models });
    }

    // تصدير موديلات محددة إلى الدرايف — لا حذف إطلاقاً
    if (action === 'models-export') {
      if (!CLIENT_ID || !CLIENT_SECRET || !TOKEN_KEY) return fail('not_configured', 'مفاتيح جوجل غير مضبوطة على الخادم بعد', 400);
      const ids = normIds(b.ids);
      if (!ids) return fail('bad_ids', 'حدّد موديلاً واحداً على الأقل (بحد أقصى ٢٠٠)');
      const found = await restGet('/models?select=id&id=in.(' + ids.join(',') + ')');
      const have = new Set((found || []).map((r: any) => String(r.id)));
      const missing = ids.filter((i) => !have.has(i));
      if (missing.length) return fail('not_found', 'موديلات غير موجودة على القاعدة: ' + missing.length);
      const { jobId } = await startJob(me, 'manual', null, ids);
      const r = await runSteps(jobId);
      return json({ ok: true, jobId, done: r.done, summary: r.summary || null, ids });
    }

    // حذف الموديلات المحددة — بعد نسخة موثّقة على الدرايف تطابق نفس المعرّفات والعدد
    if (action === 'models-delete') {
      if (String(b.confirm || '') !== 'DELETE') return fail('confirm_required', 'الحذف يحتاج تأكيداً صريحاً');
      const folderId = String(b.folderId || '');
      if (!folderId) return fail('bad_request', 'folderId مطلوب');
      const ids = normIds(b.ids);
      if (!ids) return fail('bad_ids', 'لا موديلات محددة — لن يُحذف شيء');
      const jobs = await restGet('/drive_jobs?select=id,status,meta&kind=eq.backup&order=created_at.desc&limit=30');
      const key = ids.slice().sort().join(',');
      const verified = (jobs || []).find((j: any) => {
        const jm = Array.isArray(j.meta?.models) ? j.meta.models.map(String).slice().sort().join(',') : '';
        return j.meta?.folderId === folderId && j.meta?.verified?.ok === true && jm === key;
      });
      if (!verified) {
        return fail('not_verified', 'لا توجد نسخة موثّقة لهذه الموديلات بعينها على الدرايف — لن يُحذف شيء', 409);
      }
      const expCount = Number(verified.meta?.summary?.tables?.models ?? verified.meta?.cursor?.counts?.models ?? 0);
      const nowRows = await restGet('/models?select=id&id=in.(' + ids.join(',') + ')');
      const have = new Set((nowRows || []).map((r: any) => String(r.id)));
      const present = ids.filter((i) => have.has(i)).length;
      if (expCount !== ids.length || present !== ids.length) {
        return fail('count_mismatch', 'العدد لا يطابق النسخة: صُدِّر ' + expCount + '، موجود الآن ' + present + ' من ' + ids.length + ' — لن يُحذف شيء', 409);
      }
      const delRes = await fetch(SB + '/rest/v1/models?id=in.(' + ids.join(',') + ')', {
        method: 'DELETE',
        headers: sbHeaders({ Prefer: 'return=representation' }),
      });
      const delText = await delRes.text();
      if (!delRes.ok) return fail('delete_failed', delText.slice(0, 300), 500);
      let deleted: any[] = [];
      try { const parsed = JSON.parse(delText); deleted = Array.isArray(parsed) ? parsed : []; } catch { deleted = []; }
      const leftRows = await restGet('/models?select=id&id=in.(' + ids.join(',') + ')');
      const left = (leftRows || []).length;
      const allOk = deleted.length === ids.length && left === 0;
      try {
        await restInsert('plog', {
          id: 'prune_models_' + Date.now(),
          ts: Date.now(),
          data: {
            type: 'models_delete',
            total: deleted.length,
            tables: { models: deleted.length },
            exported: expCount,
            ids,
            folderId,
            jobId: verified.id,
            actor: me.name || '',
          },
        });
      } catch (_) { /* السجل لا يوقف العملية */ }
      return json({
        ok: allOk, deleted: deleted.length, exported: expCount, left,
        folderId, jobId: verified.id, ids, error: allOk ? null : 'count_mismatch_after',
      });
    }

    if (action === 'tick') {
      const jobId = String(b.jobId || '');
      if (!jobId) return fail('bad_request', 'jobId مطلوب');
      const r = await runSteps(jobId);
      return json({ ok: true, jobId, done: r.done, summary: r.summary || null });
    }

    if (action === 'prune-plan') {
      const from = String(b.from || '');
      const to = String(b.to || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return fail('bad_range', 'التاريخ بصيغة YYYY-MM-DD');
      }
      const plan = await restRpc('silio_drive_prune_plan', { p_from: from, p_to: to });
      const total = Object.values(plan || {}).reduce((a: number, v: any) => a + Number(v || 0), 0);
      return json({ ok: true, from, to, plan, total });
    }

    if (action === 'prune-exec') {
      const folderId = String(b.folderId || '');
      const from = String(b.from || '');
      const to = String(b.to || '');
      if (String(b.confirm || '') !== 'DELETE') return fail('confirm_required', 'الحذف يحتاج تأكيداً صريحاً');
      if (!folderId) return fail('bad_request', 'folderId مطلوب');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return fail('bad_range', 'التاريخ بصيغة YYYY-MM-DD');
      }
      // لا حذف إلا لنسخة نطاق مطابق تم التحقق من رفعها في الدرايف
      const jobs = await restGet(`/drive_jobs?select=id,status,meta&kind=eq.backup&order=created_at.desc&limit=20`);
      const verified = jobs.find((j) =>
        j.meta?.folderId === folderId &&
        j.meta?.verified?.ok === true &&
        j.meta?.range?.from === from &&
        j.meta?.range?.to === to
      );
      if (!verified) {
        return fail('not_verified', 'لا توجد نسخة موثّقة لهذا النطاق بعينه في الدرايف — لن يُحذف أي شيء', 409);
      }
      try {
        const counts = await restRpc('silio_drive_prune', { p_from: from, p_to: to });
        const total = Object.values(counts || {}).reduce((a: number, v: any) => a + Number(v || 0), 0);
        await fetch(SB + '/rest/v1/drive_prune_log', {
          method: 'POST',
          headers: sbHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({
            range_from: from, range_to: to, folder_id: folderId, job_id: verified.id,
            counts, total_rows: total, actor_uid: me.id, actor_name: me.name,
            result: 'done', created_at: new Date().toISOString(),
          }),
        });
        return json({ ok: true, deleted: counts, total, folderId, jobId: verified.id });
      } catch (e) {
        const msg = String((e as Error)?.message || e);
        await fetch(SB + '/rest/v1/drive_prune_log', {
          method: 'POST',
          headers: sbHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({
            range_from: from, range_to: to, folder_id: folderId, job_id: verified.id,
            counts: {}, total_rows: 0, actor_uid: me.id, actor_name: me.name,
            result: 'failed', error: msg.slice(0, 400), created_at: new Date().toISOString(),
          }),
        });
        return fail('prune_failed', msg, 500);
      }
    }

    if (action === 'prune-log') {
      const rows = await restGet('/drive_prune_log?select=*&order=created_at.desc&limit=30');
      return json({ ok: true, log: rows });
    }

    if (action === 'list') {
      const tok = await driveToken();
      const rootId = await ensureRoot(tok);
      const kids = await listChildren(tok, rootId);
      const jobs = await restGet('/drive_jobs?select=id,status,meta&kind=eq.backup&order=created_at.desc&limit=50');
      const verifiedByFolder = new Map<string, boolean>();
      for (const j of jobs) {
        const fid = j.meta?.folderId;
        if (fid) verifiedByFolder.set(fid, verifiedByFolder.get(fid) === true || j.meta?.verified?.ok === true);
      }
      const out = [];
      for (const k of kids) {
        if (k.mimeType !== 'application/vnd.google-apps.folder') continue;
        const man = await readManifestFile(tok, k.id);
        out.push({
          id: k.id, name: k.name, created: k.createdTime,
          tables: man?.table_count ?? null, objects: man?.objects ?? null,
          bytes: man?.bytes ?? null, trigger: man?.trigger ?? null,
          has_manifest: !!man, verified: verifiedByFolder.get(k.id) === true,
        });
      }
      return json({ ok: true, root: { id: rootId, name: ROOT_NAME }, folders: out });
    }

    if (action === 'restore') {
      const folderId = String(b.folderId || '');
      const confirm = String(b.confirm || '');
      const only = Array.isArray(b.tables) ? b.tables.map(String) : null;
      if (!folderId) return fail('bad_request', 'folderId مطلوب');
      if (confirm !== 'RESTORE') return fail('confirm_required', 'الاستعادة تحتاج تأكيداً صريحاً');
      const lastDone = await restGet('/drive_jobs?select=id,finished_at&kind=eq.backup&status=eq.done&order=finished_at.desc&limit=1');
      const finishedAt = lastDone[0]?.finished_at ? new Date(lastDone[0].finished_at).getTime() : 0;
      if (!finishedAt || Date.now() - finishedAt > 24 * 3600 * 1000) {
        return fail('backup_required', 'اعمل نسخة احتياطية جديدة أولاً (نسخة أمان قبل الاستعادة)', 409);
      }
      const tok = await driveToken();
      const man = await readManifestFile(tok, folderId);
      if (!man) return fail('manifest_missing', 'هذا الفولدر لا يحوي manifest.json — ليس نسخة صالحة');
      const dataFolder = (await listChildren(tok, folderId)).find((k) => k.name === 'data' && k.mimeType === 'application/vnd.google-apps.folder');
      if (!dataFolder) return fail('data_missing', 'لا يوجد فولدر data داخل النسخة');
      const files = await listChildren(tok, dataFolder.id);
      const tablesIn = Object.keys(man.tables || {});
      const wanted = only && only.length ? tablesIn.filter((t) => only.includes(t)) : tablesIn;
      const payload: Record<string, any[]> = {};
      for (const t of wanted) {
        const f = files.find((x) => x.name === t + '.jsonl');
        if (!f) continue;
        const text = new TextDecoder().decode(await downloadFile(tok, f.id));
        payload[t] = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
      }
      if (!Object.keys(payload).length) return fail('nothing_to_restore', 'لا توجد جداول قابلة للاستعادة');
      // الدمج على الخادم في معاملة واحدة: لا حذف ولا استبدال لأي صف موجود
      const r = await fetch(SB + '/rest/v1/rpc/silio_drive_restore', {
        method: 'POST',
        headers: sbHeaders(),
        body: JSON.stringify({ p_payload: payload }),
      });
      const txt = await r.text();
      if (!r.ok) {
        let body: any = null;
        try { body = JSON.parse(txt); } catch { /* نص غير JSON */ }
        const msg = String(body?.message || txt);
        let blocked: any = null;
        try {
          const m = JSON.parse(msg);
          if (m && m.silio_error === 'merge_blocked') blocked = m;
        } catch { /* ليس JSON */ }
        if (blocked) {
          return json({
            ok: false,
            error: 'merge_blocked',
            message: 'لم تُطبَّق الاستعادة: الجدول «' + blocked.table + '» لا يمكن دمجه بأمان — ' +
              String(blocked.reason || '').slice(0, 300),
            blocked: { table: blocked.table, reason: blocked.reason, report: blocked.report },
          });
        }
        return fail('restore_failed', msg.slice(0, 400), 500);
      }
      let report: any = {};
      try { report = JSON.parse(txt) || {}; } catch { report = {}; }
      const perTable = report.tables || {};
      const totals = Object.values(perTable).reduce(
        (a: any, v: any) => ({
          added: a.added + Number(v?.added || 0),
          skipped: a.skipped + Number(v?.skipped || 0),
          failed: a.failed + Number(v?.failed || 0),
        }),
        { added: 0, skipped: 0, failed: 0 },
      );
      return json({ ok: true, mode: 'merge', report: perTable, totals, tables: Object.keys(payload) });
    }

    return fail('unknown_action', 'unknown action');
  } catch (e) {
    const msg = String((e as Error)?.message || e);
    return json({ ok: false, error: 'server_error', message: msg }, 500);
  }
});

function htmlPage(title: string, body: string): Response {
  // صفحة تأكيد بسيطة كنص: بوابة Supabase تُعيد محتوى الدوال كـ text/plain،
  // فالنص يظهر مقروءاً دائماً بينما HTML قد يظهر كوسم خام.
  const text = `${title}\n\n${body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')}\n\nيمكنك إغلاق هذه الصفحة والعودة إلى البرنامج.`;
  return new Response(text, { headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
}
export {};
