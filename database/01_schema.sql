-- CUT SILIO — database schema (tables, constraints, indexes)
-- Generated from the live project on 2026-12-06. Recreates the public schema from empty.
-- Run inside a fresh Supabase project (SQL editor or psql) BEFORE 02_functions.sql.

-- ===== extensions =====
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;
CREATE EXTENSION IF NOT EXISTS uuid-ossp WITH SCHEMA extensions;

-- ===== sequences =====
CREATE SEQUENCE IF NOT EXISTS public.archive_events_id_seq AS bigint START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS public.archive_notifications_id_seq AS bigint START WITH 1 INCREMENT BY 1;

-- ===== tables =====
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  event_type text NOT NULL,
  actor_uid uuid,
  target_uid uuid,
  before_state jsonb,
  after_state jsonb,
  details jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.archive_events (
  id bigint DEFAULT nextval('archive_events_id_seq'::regclass) NOT NULL,
  ts timestamp with time zone DEFAULT now() NOT NULL,
  year integer,
  kind text NOT NULL,
  user_id uuid,
  user_name text,
  detail jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.archive_kv (
  key text NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.archive_notifications (
  id bigint DEFAULT nextval('archive_notifications_id_seq'::regclass) NOT NULL,
  ts timestamp with time zone DEFAULT now() NOT NULL,
  level text DEFAULT 'info'::text NOT NULL,
  title text NOT NULL,
  body text,
  year integer,
  read boolean DEFAULT false NOT NULL
);
CREATE TABLE IF NOT EXISTS public.archive_rows (
  year integer NOT NULL,
  tbl text NOT NULL,
  season text NOT NULL,
  id text NOT NULL,
  data jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.archive_years (
  year integer NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  created_by uuid,
  created_by_name text,
  counts jsonb DEFAULT '{}'::jsonb NOT NULL,
  totals jsonb DEFAULT '{}'::jsonb NOT NULL,
  content_hash text NOT NULL,
  note text
);
CREATE TABLE IF NOT EXISTS public.chat_attachments (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  room_id uuid NOT NULL,
  uploaded_by uuid NOT NULL,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  byte_size bigint NOT NULL,
  width integer,
  height integer,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  room_id uuid NOT NULL,
  sender_id uuid NOT NULL,
  body text,
  attachment_id uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  deleted_at timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public.chat_reads (
  user_id uuid NOT NULL,
  room_id uuid NOT NULL,
  last_read_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.chat_room_members (
  room_id uuid NOT NULL,
  user_id uuid NOT NULL,
  joined_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.chat_rooms (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  kind text NOT NULL,
  dm_key text,
  title text,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.daily (
  season text NOT NULL,
  id text NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.drive_connection (
  id integer NOT NULL,
  account_email text,
  account_name text,
  refresh_token_enc text NOT NULL,
  scope text,
  root_folder_id text,
  root_folder_name text,
  folders jsonb DEFAULT '{}'::jsonb NOT NULL,
  connected_by uuid,
  connected_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.drive_download_tokens (
  token_hash text NOT NULL,
  drive_file_id text NOT NULL,
  file_name text NOT NULL,
  mime_type text DEFAULT 'application/zip'::text NOT NULL,
  file_size bigint,
  created_by uuid,
  expires_at timestamp with time zone NOT NULL,
  used_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.drive_job_files (
  job_id uuid NOT NULL,
  path text NOT NULL,
  kind text NOT NULL,
  folder_key text NOT NULL,
  drive_name text NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  size bigint,
  sha256 text,
  md5 text,
  drive_file_id text,
  error text,
  attempts integer DEFAULT 0 NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  source_path text
);
CREATE TABLE IF NOT EXISTS public.drive_job_locks (
  job_id uuid NOT NULL,
  lock_token text NOT NULL,
  acquired_at timestamp with time zone DEFAULT now() NOT NULL,
  expires_at timestamp with time zone NOT NULL
);
CREATE TABLE IF NOT EXISTS public.drive_jobs (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  kind text DEFAULT 'backup'::text NOT NULL,
  year integer,
  source text,
  trigger text DEFAULT 'manual'::text NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  started_at timestamp with time zone,
  finished_at timestamp with time zone,
  created_by uuid,
  created_by_name text,
  files_total integer DEFAULT 0 NOT NULL,
  files_done integer DEFAULT 0 NOT NULL,
  bytes_total bigint DEFAULT 0 NOT NULL,
  bytes_done bigint DEFAULT 0 NOT NULL,
  error text,
  retry_of uuid,
  meta jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.drive_prune_log (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  range_from date NOT NULL,
  range_to date NOT NULL,
  folder_id text,
  job_id uuid,
  counts jsonb DEFAULT '{}'::jsonb NOT NULL,
  total_rows bigint DEFAULT 0 NOT NULL,
  actor_uid uuid,
  actor_name text,
  result text DEFAULT 'done'::text NOT NULL,
  error text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.drive_zip_state (
  job_id uuid NOT NULL,
  format text DEFAULT 'zip'::text NOT NULL,
  scope jsonb DEFAULT '{}'::jsonb NOT NULL,
  resumable_uri text,
  drive_file_id text,
  zip_offset bigint DEFAULT 0 NOT NULL,
  drive_acked_offset bigint DEFAULT 0 NOT NULL,
  tail_b64 text DEFAULT ''::text NOT NULL,
  cd_entries jsonb DEFAULT '[]'::jsonb NOT NULL,
  manifest_items jsonb DEFAULT '[]'::jsonb NOT NULL,
  cursor jsonb DEFAULT '{}'::jsonb NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  step_version bigint DEFAULT 0 NOT NULL,
  active_lock_token text
);
CREATE TABLE IF NOT EXISTS public.log (
  season text NOT NULL,
  id text NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.logins (
  id text NOT NULL,
  ts bigint DEFAULT ((EXTRACT(epoch FROM now()) * (1000)::numeric))::bigint NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.model_image_commit_ops (
  user_id uuid NOT NULL,
  season text NOT NULL,
  model_id text NOT NULL,
  batch_key text NOT NULL,
  op_kind text NOT NULL,
  paths_digest text NOT NULL,
  result_img jsonb,
  result_img_old jsonb DEFAULT '[]'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.model_image_links (
  logical_path text NOT NULL,
  physical_path text NOT NULL,
  season text NOT NULL,
  model_id text,
  slot text,
  source text DEFAULT 'restore'::text NOT NULL,
  job_id uuid,
  sha256 text,
  size_bytes bigint,
  mime_type text,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.model_image_uploads (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  idempotency_key text NOT NULL,
  batch_key text,
  user_id uuid NOT NULL,
  season text NOT NULL,
  model_id text NOT NULL,
  slot text NOT NULL,
  storage_path text NOT NULL,
  payload_sha256 text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  status text DEFAULT 'uploading'::text NOT NULL,
  error_text text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  committed_at timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public.models (
  season text NOT NULL,
  id text NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.operations_audit_logs (
  id text NOT NULL,
  season text DEFAULT 'summer'::text NOT NULL,
  event_type text NOT NULL,
  record_id text,
  model_code text,
  card_id text,
  batch_id text,
  performed_by uuid,
  performed_by_name text,
  details jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.operations_batches (
  id text NOT NULL,
  season text DEFAULT 'summer'::text NOT NULL,
  batch_number bigint DEFAULT ((EXTRACT(epoch FROM now()) * (1000)::numeric))::bigint NOT NULL,
  idempotency_key text,
  posted_at timestamp with time zone DEFAULT now() NOT NULL,
  posted_by uuid NOT NULL,
  posted_by_name text,
  records_count integer DEFAULT 0 NOT NULL,
  qty_sum integer DEFAULT 0 NOT NULL,
  total_pieces integer DEFAULT 0 NOT NULL,
  total_unified integer DEFAULT 0 NOT NULL,
  record_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
  snapshot_before jsonb,
  is_rolled_back boolean DEFAULT false NOT NULL,
  rolled_back_at timestamp with time zone,
  rolled_back_by uuid,
  rolled_back_by_name text,
  notes text
);
CREATE TABLE IF NOT EXISTS public.operations_deleted_records (
  season text NOT NULL,
  record_id text NOT NULL,
  scope text DEFAULT 'ops'::text NOT NULL,
  deleted_by uuid DEFAULT auth.uid(),
  deleted_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.operations_packing_cards (
  id text NOT NULL,
  season text DEFAULT 'summer'::text NOT NULL,
  short_code text NOT NULL,
  model_name text,
  template_type text NOT NULL,
  run_number text,
  ratio integer DEFAULT 1 NOT NULL,
  warehouse_filter text,
  status text DEFAULT 'open'::text NOT NULL,
  closed_at timestamp with time zone,
  closed_by uuid,
  closed_by_name text,
  source_sheet text,
  is_standalone_kafaa boolean DEFAULT false NOT NULL,
  rows_a jsonb DEFAULT '[]'::jsonb NOT NULL,
  rows_b jsonb DEFAULT '[]'::jsonb NOT NULL,
  manual_edits jsonb DEFAULT '{}'::jsonb NOT NULL,
  committed_buckets jsonb DEFAULT '{}'::jsonb NOT NULL,
  consumed_record_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
  linked_kafaa_record_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
  blocked_while_closed_records jsonb DEFAULT '[]'::jsonb NOT NULL,
  images jsonb DEFAULT '{}'::jsonb NOT NULL,
  details jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.operations_pulls (
  id text NOT NULL,
  season text DEFAULT 'summer'::text NOT NULL,
  doc_no text,
  doc_date text,
  warehouse text,
  short_code text NOT NULL,
  item_name text,
  item_code text,
  group_name text,
  department text,
  issued_to text,
  color_raw text,
  color_normalized text,
  size_raw text,
  size_normalized text,
  qty integer DEFAULT 0 NOT NULL,
  pieces_per_theri integer,
  total_pieces integer DEFAULT 0 NOT NULL,
  category_key text DEFAULT 'other'::text NOT NULL,
  category_label text,
  piece_role text,
  piece_role_label text,
  structure_confidence text DEFAULT 'exact'::text,
  posting_status text DEFAULT 'pending'::text NOT NULL,
  posting_batch_id text,
  posted_at timestamp with time zone,
  posted_by uuid,
  raw_data jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  dup_snoozed_until timestamp with time zone
);
CREATE TABLE IF NOT EXISTS public.operations_sync_log (
  id text NOT NULL,
  season text DEFAULT 'summer'::text NOT NULL,
  sync_type text NOT NULL,
  model_code text,
  status text NOT NULL,
  details jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.plog (
  id text NOT NULL,
  ts bigint DEFAULT ((EXTRACT(epoch FROM now()) * (1000)::numeric))::bigint NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.roles (
  id text NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.settings (
  season text NOT NULL,
  id text NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.summary (
  season text NOT NULL,
  id text NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS public.users (
  id uuid NOT NULL,
  role text DEFAULT 'v'::text NOT NULL,
  off boolean DEFAULT false NOT NULL,
  data jsonb DEFAULT '{}'::jsonb NOT NULL,
  is_super_admin boolean DEFAULT false NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vision_model_signatures (
  season text NOT NULL,
  model_id text NOT NULL,
  image_slot text NOT NULL,
  logical_path text NOT NULL,
  physical_path text NOT NULL,
  image_sha256 text NOT NULL,
  provider text DEFAULT 'gemini'::text NOT NULL,
  model_version text NOT NULL,
  schema_version integer DEFAULT 1 NOT NULL,
  visual_profile jsonb DEFAULT '{}'::jsonb NOT NULL,
  search_text text DEFAULT ''::text NOT NULL,
  indexed_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS public.vision_scan_logs (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  user_id uuid NOT NULL,
  user_name text DEFAULT ''::text NOT NULL,
  scan_mode text NOT NULL,
  season_scope text DEFAULT 'all'::text NOT NULL,
  query_sha256 text,
  status text NOT NULL,
  top_season text,
  top_model_id text,
  top_model_code text,
  top_confidence numeric(5,4),
  candidates jsonb DEFAULT '[]'::jsonb NOT NULL,
  extracted jsonb DEFAULT '{}'::jsonb NOT NULL,
  provider text DEFAULT 'gemini'::text NOT NULL,
  model_version text,
  latency_ms integer,
  error_code text
);
CREATE TABLE IF NOT EXISTS public.youtube_connection (
  id integer DEFAULT 1 NOT NULL,
  account_email text,
  channel_id text,
  channel_title text,
  refresh_token_enc text NOT NULL,
  scope text,
  connected_at timestamp with time zone DEFAULT now() NOT NULL
);

-- ===== constraints =====
ALTER TABLE public.admin_audit_logs ADD CONSTRAINT admin_audit_logs_pkey PRIMARY KEY (id);
ALTER TABLE public.archive_events ADD CONSTRAINT archive_events_pkey PRIMARY KEY (id);
ALTER TABLE public.archive_kv ADD CONSTRAINT archive_kv_pkey PRIMARY KEY (key);
ALTER TABLE public.archive_notifications ADD CONSTRAINT archive_notifications_pkey PRIMARY KEY (id);
ALTER TABLE public.archive_notifications ADD CONSTRAINT archive_notifications_level_check CHECK ((level = ANY (ARRAY['ok'::text, 'err'::text, 'info'::text])));
ALTER TABLE public.archive_rows ADD CONSTRAINT archive_rows_pkey PRIMARY KEY (year, tbl, season, id);
ALTER TABLE public.archive_rows ADD CONSTRAINT archive_rows_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text])));
ALTER TABLE public.archive_rows ADD CONSTRAINT archive_rows_tbl_check CHECK ((tbl = ANY (ARRAY['summary'::text, 'models'::text, 'log'::text])));
ALTER TABLE public.archive_rows ADD CONSTRAINT archive_rows_year_fkey FOREIGN KEY (year) REFERENCES archive_years(year) ON DELETE CASCADE;
ALTER TABLE public.archive_years ADD CONSTRAINT archive_years_pkey PRIMARY KEY (year);
ALTER TABLE public.archive_years ADD CONSTRAINT archive_years_year_check CHECK (((year >= 2000) AND (year <= 2200)));
ALTER TABLE public.archive_years ADD CONSTRAINT archive_years_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.chat_attachments ADD CONSTRAINT chat_attachments_pkey PRIMARY KEY (id);
ALTER TABLE public.chat_attachments ADD CONSTRAINT chat_attachments_storage_path_key UNIQUE (storage_path);
ALTER TABLE public.chat_attachments ADD CONSTRAINT chat_attachments_byte_size_check CHECK (((byte_size > 0) AND (byte_size <= 26214400)));
ALTER TABLE public.chat_attachments ADD CONSTRAINT chat_attachments_room_id_fkey FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.chat_attachments ADD CONSTRAINT chat_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_pkey PRIMARY KEY (id);
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_body_len CHECK (((body IS NULL) OR (length(body) <= 4000)));
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_not_empty CHECK (((deleted_at IS NOT NULL) OR ((body IS NOT NULL) AND (length(btrim(body)) > 0)) OR (attachment_id IS NOT NULL)));
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_attachment_id_fkey FOREIGN KEY (attachment_id) REFERENCES chat_attachments(id) ON DELETE SET NULL;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_room_id_fkey FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.chat_reads ADD CONSTRAINT chat_reads_pkey PRIMARY KEY (user_id, room_id);
ALTER TABLE public.chat_reads ADD CONSTRAINT chat_reads_room_id_fkey FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.chat_reads ADD CONSTRAINT chat_reads_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.chat_room_members ADD CONSTRAINT chat_room_members_pkey PRIMARY KEY (room_id, user_id);
ALTER TABLE public.chat_room_members ADD CONSTRAINT chat_room_members_room_id_fkey FOREIGN KEY (room_id) REFERENCES chat_rooms(id) ON DELETE CASCADE;
ALTER TABLE public.chat_room_members ADD CONSTRAINT chat_room_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.chat_rooms ADD CONSTRAINT chat_rooms_pkey PRIMARY KEY (id);
ALTER TABLE public.chat_rooms ADD CONSTRAINT chat_rooms_kind_check CHECK ((kind = ANY (ARRAY['public'::text, 'dm'::text])));
ALTER TABLE public.chat_rooms ADD CONSTRAINT chat_rooms_shape CHECK ((((kind = 'dm'::text) AND (dm_key IS NOT NULL)) OR ((kind = 'public'::text) AND (dm_key IS NULL))));
ALTER TABLE public.chat_rooms ADD CONSTRAINT chat_rooms_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.daily ADD CONSTRAINT daily_pkey PRIMARY KEY (season, id);
ALTER TABLE public.daily ADD CONSTRAINT daily_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.drive_connection ADD CONSTRAINT drive_connection_pkey PRIMARY KEY (id);
ALTER TABLE public.drive_connection ADD CONSTRAINT drive_connection_id_check CHECK ((id = 1));
ALTER TABLE public.drive_download_tokens ADD CONSTRAINT drive_download_tokens_pkey PRIMARY KEY (token_hash);
ALTER TABLE public.drive_job_files ADD CONSTRAINT drive_job_files_pkey PRIMARY KEY (job_id, path);
ALTER TABLE public.drive_job_files ADD CONSTRAINT drive_job_files_folder_key_check CHECK ((folder_key = ANY (ARRAY['data'::text, 'images'::text, 'type-images'::text, 'backup'::text, 'zip'::text])));
ALTER TABLE public.drive_job_files ADD CONSTRAINT drive_job_files_kind_check CHECK ((kind = ANY (ARRAY['json'::text, 'image'::text, 'type_image'::text, 'zip'::text, 'readme'::text, 'manifest'::text])));
ALTER TABLE public.drive_job_files ADD CONSTRAINT drive_job_files_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'done'::text, 'failed'::text, 'skipped'::text])));
ALTER TABLE public.drive_job_files ADD CONSTRAINT drive_job_files_job_id_fkey FOREIGN KEY (job_id) REFERENCES drive_jobs(id) ON DELETE CASCADE;
ALTER TABLE public.drive_job_locks ADD CONSTRAINT drive_job_locks_pkey PRIMARY KEY (job_id);
ALTER TABLE public.drive_job_locks ADD CONSTRAINT drive_job_locks_job_id_fkey FOREIGN KEY (job_id) REFERENCES drive_jobs(id) ON DELETE CASCADE;
ALTER TABLE public.drive_jobs ADD CONSTRAINT drive_jobs_pkey PRIMARY KEY (id);
ALTER TABLE public.drive_jobs ADD CONSTRAINT drive_jobs_kind_check CHECK ((kind = ANY (ARRAY['backup'::text, 'restore'::text])));
ALTER TABLE public.drive_jobs ADD CONSTRAINT drive_jobs_source_check CHECK ((source = ANY (ARRAY['archive'::text, 'live'::text])));
ALTER TABLE public.drive_jobs ADD CONSTRAINT drive_jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text, 'partial'::text])));
ALTER TABLE public.drive_jobs ADD CONSTRAINT drive_jobs_trigger_check CHECK ((trigger = ANY (ARRAY['manual'::text, 'schedule'::text, 'retry'::text])));
ALTER TABLE public.drive_prune_log ADD CONSTRAINT drive_prune_log_pkey PRIMARY KEY (id);
ALTER TABLE public.drive_prune_log ADD CONSTRAINT drive_prune_log_result_check CHECK ((result = ANY (ARRAY['done'::text, 'failed'::text])));
ALTER TABLE public.drive_zip_state ADD CONSTRAINT drive_zip_state_pkey PRIMARY KEY (job_id);
ALTER TABLE public.drive_zip_state ADD CONSTRAINT drive_zip_state_format_check CHECK ((format = ANY (ARRAY['zip'::text, 'legacy'::text])));
ALTER TABLE public.drive_zip_state ADD CONSTRAINT drive_zip_state_job_id_fkey FOREIGN KEY (job_id) REFERENCES drive_jobs(id) ON DELETE CASCADE;
ALTER TABLE public.log ADD CONSTRAINT log_pkey PRIMARY KEY (season, id);
ALTER TABLE public.log ADD CONSTRAINT log_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.logins ADD CONSTRAINT logins_pkey PRIMARY KEY (id);
ALTER TABLE public.model_image_commit_ops ADD CONSTRAINT model_image_commit_ops_pkey PRIMARY KEY (user_id, season, model_id, batch_key);
ALTER TABLE public.model_image_commit_ops ADD CONSTRAINT model_image_commit_ops_op_kind_check CHECK ((op_kind = ANY (ARRAY['set'::text, 'remove'::text, 'set_permit'::text, 'remove_permit'::text])));
ALTER TABLE public.model_image_commit_ops ADD CONSTRAINT model_image_commit_ops_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text])));
ALTER TABLE public.model_image_links ADD CONSTRAINT model_image_links_pkey PRIMARY KEY (logical_path);
ALTER TABLE public.model_image_links ADD CONSTRAINT model_image_links_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text])));
ALTER TABLE public.model_image_links ADD CONSTRAINT model_image_links_slot_check CHECK (((slot IS NULL) OR (slot = ANY (ARRAY['full'::text, 'top'::text, 'bottom'::text, 'main'::text, 'permit'::text]))));
ALTER TABLE public.model_image_links ADD CONSTRAINT model_image_links_source_check CHECK ((source = ANY (ARRAY['upload'::text, 'restore'::text, 'migration'::text])));
ALTER TABLE public.model_image_links ADD CONSTRAINT model_image_links_job_id_fkey FOREIGN KEY (job_id) REFERENCES drive_jobs(id) ON DELETE SET NULL;
ALTER TABLE public.model_image_uploads ADD CONSTRAINT model_image_uploads_pkey PRIMARY KEY (id);
ALTER TABLE public.model_image_uploads ADD CONSTRAINT model_image_uploads_storage_path_key UNIQUE (storage_path);
ALTER TABLE public.model_image_uploads ADD CONSTRAINT model_image_uploads_user_id_season_model_id_slot_idempotenc_key UNIQUE (user_id, season, model_id, slot, idempotency_key);
ALTER TABLE public.model_image_uploads ADD CONSTRAINT model_image_uploads_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])));
ALTER TABLE public.model_image_uploads ADD CONSTRAINT model_image_uploads_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text])));
ALTER TABLE public.model_image_uploads ADD CONSTRAINT model_image_uploads_size_bytes_check CHECK (((size_bytes > 0) AND (size_bytes <= 5242880)));
ALTER TABLE public.model_image_uploads ADD CONSTRAINT model_image_uploads_slot_check CHECK ((slot = ANY (ARRAY['full'::text, 'top'::text, 'bottom'::text, 'main'::text, 'permit'::text])));
ALTER TABLE public.model_image_uploads ADD CONSTRAINT model_image_uploads_status_check CHECK ((status = ANY (ARRAY['uploading'::text, 'uploaded'::text, 'committed'::text, 'failed'::text, 'gc_deleted'::text])));
ALTER TABLE public.models ADD CONSTRAINT models_pkey PRIMARY KEY (season, id);
ALTER TABLE public.models ADD CONSTRAINT models_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.operations_audit_logs ADD CONSTRAINT operations_audit_logs_pkey PRIMARY KEY (id);
ALTER TABLE public.operations_audit_logs ADD CONSTRAINT operations_audit_logs_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.operations_audit_logs ADD CONSTRAINT operations_audit_logs_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES auth.users(id);
ALTER TABLE public.operations_batches ADD CONSTRAINT operations_batches_pkey PRIMARY KEY (id);
ALTER TABLE public.operations_batches ADD CONSTRAINT operations_batches_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.operations_batches ADD CONSTRAINT operations_batches_posted_by_fkey FOREIGN KEY (posted_by) REFERENCES auth.users(id);
ALTER TABLE public.operations_batches ADD CONSTRAINT operations_batches_rolled_back_by_fkey FOREIGN KEY (rolled_back_by) REFERENCES auth.users(id);
ALTER TABLE public.operations_deleted_records ADD CONSTRAINT operations_deleted_records_pkey PRIMARY KEY (season, record_id);
ALTER TABLE public.operations_deleted_records ADD CONSTRAINT operations_deleted_records_scope_check CHECK ((scope = ANY (ARRAY['ops'::text, 'all'::text, 'pulls'::text, 'log'::text])));
ALTER TABLE public.operations_deleted_records ADD CONSTRAINT operations_deleted_records_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.operations_packing_cards ADD CONSTRAINT operations_packing_cards_pkey PRIMARY KEY (season, id);
ALTER TABLE public.operations_packing_cards ADD CONSTRAINT operations_packing_cards_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.operations_packing_cards ADD CONSTRAINT operations_packing_cards_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])));
ALTER TABLE public.operations_packing_cards ADD CONSTRAINT operations_packing_cards_template_type_check CHECK ((template_type = ANY (ARRAY['tranj'::text, 'tshirt'::text, 'pants'::text, 'kafaa'::text])));
ALTER TABLE public.operations_packing_cards ADD CONSTRAINT operations_packing_cards_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES auth.users(id);
ALTER TABLE public.operations_pulls ADD CONSTRAINT operations_pulls_pkey PRIMARY KEY (id);
ALTER TABLE public.operations_pulls ADD CONSTRAINT operations_pulls_category_key_check CHECK ((category_key = ANY (ARRAY['theri'::text, 'broken'::text, 'kafaa'::text, 'grade'::text, 'samples'::text, 'defect_broken'::text, 'defect_grade'::text, 'other'::text])));
ALTER TABLE public.operations_pulls ADD CONSTRAINT operations_pulls_posting_status_check CHECK ((posting_status = ANY (ARRAY['pending'::text, 'posted'::text, 'rolled_back'::text])));
ALTER TABLE public.operations_pulls ADD CONSTRAINT operations_pulls_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.operations_pulls ADD CONSTRAINT operations_pulls_posted_by_fkey FOREIGN KEY (posted_by) REFERENCES auth.users(id);
ALTER TABLE public.operations_sync_log ADD CONSTRAINT operations_sync_log_pkey PRIMARY KEY (id);
ALTER TABLE public.plog ADD CONSTRAINT plog_pkey PRIMARY KEY (id);
ALTER TABLE public.roles ADD CONSTRAINT roles_pkey PRIMARY KEY (id);
ALTER TABLE public.settings ADD CONSTRAINT settings_pkey PRIMARY KEY (season, id);
ALTER TABLE public.settings ADD CONSTRAINT settings_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.summary ADD CONSTRAINT summary_pkey PRIMARY KEY (season, id);
ALTER TABLE public.summary ADD CONSTRAINT summary_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text, 'legacy'::text])));
ALTER TABLE public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE public.users ADD CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['a'::text, 'e'::text, 'v'::text])));
ALTER TABLE public.users ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_pkey PRIMARY KEY (season, model_id, image_slot);
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_image_sha256_check CHECK ((image_sha256 ~ '^[0-9a-f]{64}$'::text));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_image_slot_check CHECK ((image_slot = ANY (ARRAY['main'::text, 'top'::text, 'bottom'::text, 'permit'::text])));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_logical_path_check CHECK (((length(btrim(logical_path)) > 0) AND (length(logical_path) <= 300)));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_model_version_check CHECK (((length(btrim(model_version)) > 0) AND (length(model_version) <= 80)));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_physical_path_check CHECK (((length(btrim(physical_path)) > 0) AND (length(physical_path) <= 300)));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_provider_check CHECK (((length(btrim(provider)) > 0) AND (length(provider) <= 40)));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_schema_version_check CHECK ((schema_version >= 1));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_search_text_check CHECK (((POSITION(('data:image'::text) IN (lower(search_text))) = 0) AND (octet_length(search_text) <= 8192)));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_season_check CHECK ((season = ANY (ARRAY['summer'::text, 'winter'::text])));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_visual_profile_check CHECK (((jsonb_typeof(visual_profile) = 'object'::text) AND (POSITION(('data:image'::text) IN (lower((visual_profile)::text))) = 0) AND (octet_length((visual_profile)::text) <= 32768)));
ALTER TABLE public.vision_model_signatures ADD CONSTRAINT vision_model_signatures_season_model_id_fkey FOREIGN KEY (season, model_id) REFERENCES models(season, id) ON DELETE CASCADE;
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_pkey PRIMARY KEY (id);
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_candidates_check CHECK (((jsonb_typeof(candidates) = 'array'::text) AND (POSITION(('data:image'::text) IN (lower((candidates)::text))) = 0) AND (octet_length((candidates)::text) <= 16384)));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_extracted_check CHECK (((jsonb_typeof(extracted) = 'object'::text) AND (POSITION(('data:image'::text) IN (lower((extracted)::text))) = 0) AND (octet_length((extracted)::text) <= 16384)));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_latency_ms_check CHECK (((latency_ms IS NULL) OR (latency_ms >= 0)));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_query_sha256_check CHECK (((query_sha256 IS NULL) OR (query_sha256 ~ '^[0-9a-f]{64}$'::text)));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_scan_mode_check CHECK ((scan_mode = ANY (ARRAY['auto'::text, 'garment'::text, 'permit'::text])));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_season_scope_check CHECK ((season_scope = ANY (ARRAY['all'::text, 'summer'::text, 'winter'::text])));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_status_check CHECK ((status = ANY (ARRAY['matched'::text, 'no_match'::text, 'uncertain'::text, 'error'::text])));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_top_confidence_check CHECK (((top_confidence IS NULL) OR ((top_confidence >= (0)::numeric) AND (top_confidence <= (1)::numeric))));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_top_season_check CHECK (((top_season IS NULL) OR (top_season = ANY (ARRAY['summer'::text, 'winter'::text]))));
ALTER TABLE public.vision_scan_logs ADD CONSTRAINT vision_scan_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.youtube_connection ADD CONSTRAINT youtube_connection_pkey PRIMARY KEY (id);
ALTER TABLE public.youtube_connection ADD CONSTRAINT youtube_connection_single CHECK ((id = 1));

-- ===== indexes (not backing a constraint) =====
CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx ON public.admin_audit_logs USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_logs_target_idx ON public.admin_audit_logs USING btree (target_uid, created_at DESC);
CREATE INDEX IF NOT EXISTS archive_events_ts_idx ON public.archive_events USING btree (ts DESC);
CREATE INDEX IF NOT EXISTS archive_notifications_ts_idx ON public.archive_notifications USING btree (ts DESC);
CREATE INDEX IF NOT EXISTS archive_rows_year_tbl_idx ON public.archive_rows USING btree (year, tbl);
CREATE INDEX IF NOT EXISTS chat_attachments_room ON public.chat_attachments USING btree (room_id);
CREATE INDEX IF NOT EXISTS chat_messages_body_fts ON public.chat_messages USING gin (to_tsvector('simple'::regconfig, COALESCE(body, ''::text)));
CREATE INDEX IF NOT EXISTS chat_messages_room_time ON public.chat_messages USING btree (room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS chat_room_members_user ON public.chat_room_members USING btree (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_dm_key ON public.chat_rooms USING btree (dm_key) WHERE (kind = 'dm'::text);
CREATE UNIQUE INDEX IF NOT EXISTS chat_rooms_one_public ON public.chat_rooms USING btree (kind) WHERE (kind = 'public'::text);
CREATE INDEX IF NOT EXISTS drive_download_tokens_exp_idx ON public.drive_download_tokens USING btree (expires_at);
CREATE INDEX IF NOT EXISTS drive_jobs_created_idx ON public.drive_jobs USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS drive_jobs_status_idx ON public.drive_jobs USING btree (status) WHERE (status = ANY (ARRAY['pending'::text, 'running'::text, 'partial'::text]));
CREATE INDEX IF NOT EXISTS drive_prune_log_created_idx ON public.drive_prune_log USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS logins_ts_idx ON public.logins USING btree (ts DESC);
CREATE INDEX IF NOT EXISTS model_image_links_model_idx ON public.model_image_links USING btree (season, model_id);
CREATE INDEX IF NOT EXISTS model_image_links_phys_idx ON public.model_image_links USING btree (physical_path);
CREATE INDEX IF NOT EXISTS model_image_uploads_gc_idx ON public.model_image_uploads USING btree (status, updated_at);
CREATE INDEX IF NOT EXISTS ops_logs_season_created_idx ON public.operations_audit_logs USING btree (season, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ops_logs_season_id_idx ON public.operations_audit_logs USING btree (season, id);
CREATE UNIQUE INDEX IF NOT EXISTS ops_batches_idemp_idx ON public.operations_batches USING btree (season, idempotency_key) WHERE (idempotency_key IS NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ops_batches_season_id_idx ON public.operations_batches USING btree (season, id);
CREATE INDEX IF NOT EXISTS ops_batches_season_posted_idx ON public.operations_batches USING btree (season, posted_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ops_cards_id_idx ON public.operations_packing_cards USING btree (id);
CREATE INDEX IF NOT EXISTS ops_cards_season_code_idx ON public.operations_packing_cards USING btree (season, short_code);
CREATE INDEX IF NOT EXISTS ops_cards_status_idx ON public.operations_packing_cards USING btree (season, status);
CREATE INDEX IF NOT EXISTS ops_pulls_batch_idx ON public.operations_pulls USING btree (posting_batch_id);
CREATE INDEX IF NOT EXISTS ops_pulls_created_idx ON public.operations_pulls USING btree (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ops_pulls_season_id_idx ON public.operations_pulls USING btree (season, id);
CREATE INDEX IF NOT EXISTS ops_pulls_season_status_idx ON public.operations_pulls USING btree (season, posting_status);
CREATE INDEX IF NOT EXISTS ops_pulls_short_code_idx ON public.operations_pulls USING btree (season, short_code);
CREATE INDEX IF NOT EXISTS ops_sync_season_created_idx ON public.operations_sync_log USING btree (season, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ops_sync_season_id_idx ON public.operations_sync_log USING btree (season, id);
CREATE INDEX IF NOT EXISTS plog_ts_idx ON public.plog USING btree (ts DESC);
CREATE INDEX IF NOT EXISTS silio_users_super_admin_idx ON public.users USING btree (is_super_admin) WHERE (is_super_admin = true);
CREATE INDEX IF NOT EXISTS vision_model_signatures_logical_idx ON public.vision_model_signatures USING btree (logical_path);
CREATE INDEX IF NOT EXISTS vision_model_signatures_season_slot_idx ON public.vision_model_signatures USING btree (season, image_slot);
CREATE INDEX IF NOT EXISTS vision_model_signatures_sha_idx ON public.vision_model_signatures USING btree (image_sha256);
CREATE INDEX IF NOT EXISTS vision_scan_logs_top_model_idx ON public.vision_scan_logs USING btree (top_season, top_model_id) WHERE (top_model_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS vision_scan_logs_ts_idx ON public.vision_scan_logs USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS vision_scan_logs_user_ts_idx ON public.vision_scan_logs USING btree (user_id, created_at DESC);

-- ===== schema: ops_internal (internal helper table used by the operations RPCs) =====
CREATE SCHEMA IF NOT EXISTS ops_internal;
CREATE TABLE IF NOT EXISTS ops_internal.rpc_tx_guard (
  txid xid8 NOT NULL,
  op_kind text NOT NULL,
  batch_id text NOT NULL,
  actor uuid NOT NULL
);
ALTER TABLE ops_internal.rpc_tx_guard ADD CONSTRAINT rpc_tx_guard_pkey PRIMARY KEY (txid, op_kind, batch_id);
ALTER TABLE ops_internal.rpc_tx_guard ADD CONSTRAINT rpc_tx_guard_op_kind_check CHECK ((op_kind = ANY (ARRAY['post'::text, 'rollback'::text])));
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ops_internal.rpc_tx_guard TO postgres;
