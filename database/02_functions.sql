-- CUT SILIO — database functions (all public functions except the two range ones)
-- Order matters: SQL-language functions come after the functions they call.
-- Generated from the live project on 2026-12-06 and verified by creating them all in an empty schema.

CREATE OR REPLACE FUNCTION public.chat_can_post(p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.users u
    where u.id = p_uid
      and coalesce(u.off, false) = false
      and coalesce(u.role, 'v') <> 'v'
  );
$function$;

CREATE OR REPLACE FUNCTION public.chat_delete_message(p_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sender uuid;
  v_created timestamptz;
begin
  select sender_id, created_at into v_sender, v_created
  from public.chat_messages where id = p_id;

  if v_sender is null then
    return false;
  end if;

  if not (public.chat_is_admin(auth.uid())
          or (v_sender = auth.uid() and v_created > now() - interval '1 hour')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.chat_messages set deleted_at = now(), body = null
  where id = p_id;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_dm_list()
 RETURNS TABLE(room_id uuid, peer_id uuid, peer_email text, peer_admin boolean, last_at timestamp with time zone, last_body text, last_sender uuid, unread bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select m.room_id, peer.user_id,
         coalesce(nullif(pu.data->>'u',''), nullif(pu.data->>'email',''), ''),
         (pu.is_super_admin = true or pu.role = 'a'),
         last.last_at, last.body, last.sender_id, coalesce(un.cnt, 0)
  from public.chat_room_members m
  join public.chat_room_members peer on peer.room_id = m.room_id and peer.user_id <> m.user_id
  left join public.users pu on pu.id = peer.user_id
  left join lateral (
    select msg.created_at as last_at, msg.body, msg.sender_id
    from public.chat_messages msg
    where msg.room_id = m.room_id and msg.deleted_at is null
    order by msg.created_at desc limit 1) last on true
  left join lateral (
    select count(*) as cnt from public.chat_messages msg
    where msg.room_id = m.room_id and msg.deleted_at is null and msg.sender_id <> auth.uid()
      and msg.created_at > coalesce((select r.last_read_at from public.chat_reads r
        where r.user_id = auth.uid() and r.room_id = m.room_id), 'epoch'::timestamptz)) un on true
  where m.user_id = auth.uid()
  order by coalesce(last.last_at, m.joined_at) desc;
$function$;

CREATE OR REPLACE FUNCTION public.chat_is_admin(p_uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.users u
    where u.id = p_uid
      and coalesce(u.off, false) = false
      and (u.is_super_admin = true or u.role = 'a')
  );
$function$;

CREATE OR REPLACE FUNCTION public.chat_is_member(p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from public.users u
    where u.id = p_uid and coalesce(u.off, false) = false
  );
$function$;

CREATE OR REPLACE FUNCTION public.chat_mark_read(p_room uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.chat_can_read(p_room) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.chat_reads (user_id, room_id, last_read_at)
  values (auth.uid(), p_room, now())
  on conflict (user_id, room_id) do update set last_read_at = now();
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_members()
 RETURNS TABLE(user_id uuid, email text, role text, is_admin boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select u.id,
         coalesce(nullif(u.data->>'u',''), nullif(u.data->>'email',''), ''),
         coalesce(u.role, ''),
         (u.is_super_admin = true or u.role = 'a')
  from public.users u
  where coalesce(u.off, false) = false
    and u.id <> auth.uid()
    and public.chat_is_member(auth.uid())
  order by 2;
$function$;

CREATE OR REPLACE FUNCTION public.chat_open_dm(p_peer uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me   uuid := auth.uid();
  v_key  text;
  v_room uuid;
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not public.chat_is_member(v_me) then
    raise exception 'not_a_member' using errcode = '28000';
  end if;
  if p_peer is null or p_peer = v_me then
    raise exception 'bad_peer' using errcode = '22023';
  end if;
  if not public.chat_is_member(p_peer) then
    raise exception 'peer_not_a_member' using errcode = '22023';
  end if;

  v_key := least(v_me::text, p_peer::text) || ':' || greatest(v_me::text, p_peer::text);

  select id into v_room from public.chat_rooms where dm_key = v_key;
  if v_room is null then
    insert into public.chat_rooms (kind, dm_key, created_by)
    values ('dm', v_key, v_me)
    on conflict (dm_key) where kind = 'dm' do nothing
    returning id into v_room;
    if v_room is null then
      select id into v_room from public.chat_rooms where dm_key = v_key;
    end if;
  end if;

  insert into public.chat_room_members (room_id, user_id) values (v_room, v_me)
    on conflict do nothing;
  insert into public.chat_room_members (room_id, user_id) values (v_room, p_peer)
    on conflict do nothing;
  return v_room;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_path_room(p_name text)
 RETURNS uuid
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare v text;
begin
  -- objects live inside the chat-files bucket as <room_id>/<file>, so the room is the first folder
  v := (storage.foldername(p_name))[1];
  if v is null then
    v := (storage.foldername(p_name))[2];
  end if;
  return v::uuid;
exception when others then
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ops_block_deleted_pull_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if exists (
    select 1 from public.operations_deleted_records d
    where d.season = new.season
      and d.record_id = new.id
      and d.scope in ('ops', 'pulls', 'all')
  ) then
    return null;  -- صف محذوف نهائياً: يُتجاهل الإدراج بصمت
  end if;
  return new;
end
$function$;

CREATE OR REPLACE FUNCTION public.ops_db_usage()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'storage'
AS $function$
begin
  if not public.silio_can_ops('read') then
    raise exception 'غير مصرح';
  end if;
  return jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'storage_bytes', coalesce((select sum((metadata->>'size')::bigint) from storage.objects where bucket_id = 'model-images'), 0)
  );
end $function$;

CREATE OR REPLACE FUNCTION public.ops_protect_posted_records()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_tbl_owner oid;
  v_has_guard boolean := false;
begin
  -- حماية شاملة للسجلات المنشورة وحقول الترحيل (تمنع التلاعب المباشر أو تغيير الحالة أو تزوير أي متغير جلسة)
  if (OLD.posting_status = 'posted' or
      NEW.posting_status = 'posted' or
      NEW.posting_status is distinct from OLD.posting_status or
      NEW.posting_batch_id is distinct from OLD.posting_batch_id or
      NEW.posted_at is distinct from OLD.posted_at or
      NEW.posted_by is distinct from OLD.posted_by) then

    -- 1. التحقق غير القابل للتزوير من هوية الدور المنفذ فعلياً:
    --    المستخدم العادي (authenticated / anon) لا يمكنه مطلقاً امتلاك دور مالك الجدول أو الدوال (SECURITY DEFINER)
    select c.relowner into v_tbl_owner
    from pg_catalog.pg_class c
    where c.oid = TG_RELID;

    if v_tbl_owner is null or not pg_has_role(current_user, v_tbl_owner, 'MEMBER') then
      raise exception 'لا يُسمح بتعديل بيانات السجل المنشور أو حالة الترحيل مباشرة؛ يرجى استخدام إجراء الترحيل أو إلغاء الترحيل الرسمي.';
    end if;

    -- 2. عند المساس بسجل بحالة posted بالفعل: يشترط وجود تذكرة معاملة سارية داخل الجدول الداخلي المعزول ops_internal.rpc_tx_guard
    if OLD.posting_status = 'posted' then
      select exists (
        select 1
        from ops_internal.rpc_tx_guard g
        where g.txid = pg_current_xact_id()
          and g.op_kind = 'rollback'
          and g.batch_id = OLD.posting_batch_id
          and auth.uid() is not null
          and g.actor = auth.uid()
      ) into v_has_guard;

      if not v_has_guard then
        raise exception 'لا يُسمح بتعديل بيانات السجل المنشور مباشرة؛ يرجى استخدام إجراء إلغاء الترحيل الرسمي.';
      end if;
    end if;
  end if;
  return NEW;
end $function$;

CREATE OR REPLACE FUNCTION public.ops_rpc_post_batch(p_season text, p_batch_id text, p_record_ids text[], p_records_json jsonb DEFAULT '[]'::jsonb, p_user_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_uid                   uuid := auth.uid();
  v_batch_id              text;
  v_r                     record;
  v_elem                  jsonb;
  v_existing_batch        record;
  v_req_ids               text[];
  v_existing_ids          text[];
  v_json_ids              text[];
  v_req_count             integer := 0;
  v_distinct_count        integer := 0;
  v_json_distinct_count   integer := 0;
  v_locked_count          integer := 0;
  v_actual_updated        integer := 0;
  v_qty_sum               integer := 0;
  v_total_pieces          integer := 0;
  v_total_unified         integer := 0;
  v_card_exists           boolean := false;
  v_req_json_mode         text;
  v_req_json_canonical    jsonb := '[]'::jsonb;
  v_req_fingerprint_body  jsonb;
  v_req_digest            text;
  v_stored_snap           jsonb;
  v_stored_v4             jsonb;
  v_stored_json_mode      text;
  v_stored_json_canonical jsonb;
  v_stored_pulls_canon    jsonb;
  v_stored_digest         text;
  v_locked_pulls_canon    jsonb := '[]'::jsonb;
  v_cur_pulls_canon       jsonb := '[]'::jsonb;
  v_batch_envelope        jsonb;
  v_qty_raw               text;
  v_pcs_raw               text;
  v_ppt_raw               text;
  v_qty_val               integer;
  v_pcs_val               integer;
  v_ppt_val               integer;
  v_el_id                 text;
  v_lock_id               text;
  i                       integer;
  v_idx                   integer := 0;
begin
  -- 1. التحقق الصارم من هوية المستخدم والصلاحية (رفض anon ومعدومي الصلاحية والموقوفين)
  if v_uid is null then
    raise exception 'غير مصرّح للمستخدم المجهول (Anonymous) بتنفيذ هذه العملية.';
  end if;

  if not public.silio_can_ops('ops.pulls.post') then
    raise exception 'permission_denied: غير مصرّح لك بترحيل الشغل إلى الإنتاج.';
  end if;

  if p_season is null or p_season not in ('summer', 'winter', 'legacy') then
    raise exception 'invalid_season: الموسم غير صالح.';
  end if;

  if p_records_json is not null and jsonb_typeof(p_records_json) <> 'array' then
    raise exception 'invalid_records_json: صيغة بيانات السجلات غير صالحة (مصفوفة JSON مطلوبة).';
  end if;

  -- 2. فحص قائمة المعرفات قبل أي كتابة: رفض NULL أو الفارغ أو المسافات فقط أو التكرارات صراحةً
  if p_record_ids is null or array_length(p_record_ids, 1) is null or array_length(p_record_ids, 1) = 0 then
    raise exception 'no_records_selected: يجب تحديد سجل واحد على الأقل للترحيل.';
  end if;

  v_req_count := array_length(p_record_ids, 1);

  for i in 1 .. v_req_count loop
    if p_record_ids[i] is null or btrim(p_record_ids[i]) = '' then
      raise exception 'invalid_record_id_empty: يحتوي الطلب على معرف فارغ أو مسافات فقط في الموضع %.', i;
    end if;
  end loop;

  select count(distinct btrim(r_id))
  into v_distinct_count
  from unnest(p_record_ids) as r_id;

  if v_distinct_count <> v_req_count then
    raise exception 'duplicate_record_ids: يحتوي الطلب على معرفات مكررة في نفس الدفعة (% إجمالي، % فريد). يمنع التكرار صراحة.',
      v_req_count, v_distinct_count;
  end if;

  -- التطبيع الآمن (trim) مع ثبات الترتيب الدقيق للمعرّفات المرسلة
  select array_agg(btrim(t.r_id) order by t.ord)
  into v_req_ids
  from unnest(p_record_ids) with ordinality as t(r_id, ord);

  -- 3. التحقق الصارم من p_records_json (مطابقة 1-إلى-1 مع v_req_ids + التحويلات الرقمية الآمنة) وبناء التمثيل القانوني
  if p_records_json is null then
    v_req_json_mode := 'null';
    v_req_json_canonical := 'null'::jsonb;
  elsif jsonb_array_length(p_records_json) = 0 then
    v_req_json_mode := 'empty';
    v_req_json_canonical := '[]'::jsonb;
  else
    v_req_json_mode := 'array';

    if jsonb_array_length(p_records_json) <> v_req_count then
      raise exception 'invalid_records_json_mismatch: عدد عناصر p_records_json (%) لا يطابق عدد المعرّفات في p_record_ids (%).',
        jsonb_array_length(p_records_json), v_req_count;
    end if;

    v_idx := 0;
    -- ترتيب إدراج حتمي حسب id (ORDER BY btrim(j.el->>'id')) لمنع Deadlock 40P01 بين دفعتين متزامنتين
    for v_elem in
      select j.el
      from jsonb_array_elements(p_records_json) as j(el)
      order by btrim(j.el->>'id')
    loop
      v_idx := v_idx + 1;

      if v_elem is null or jsonb_typeof(v_elem) <> 'object' then
        raise exception 'invalid_records_json_mismatch: العنصر في الموضع % داخل p_records_json ليس كائن JSON صالحاً.', v_idx;
      end if;

      v_el_id := nullif(btrim(coalesce(v_elem->>'id', '')), '');
      if v_el_id is null then
        raise exception 'invalid_records_json_mismatch: العنصر في الموضع % داخل p_records_json يفتقر إلى معرّف (id) صالح.', v_idx;
      end if;

      -- التحقق الصارم من التحويلات الرقمية وحدود integer (0..2147483647) قبل أي تحويل (منع 22P02 و 22003)
      v_qty_raw := nullif(btrim(coalesce(v_elem->>'qty', '')), '');
      if v_qty_raw is not null then
        if v_qty_raw !~ '^[0-9]+$' then
          raise exception 'invalid_numeric_value: قيمة qty غير صالحة (%) في السجل %.', v_qty_raw, v_el_id;
        elsif length(ltrim(v_qty_raw, '0')) > 10 then
          raise exception 'invalid_numeric_value: قيمة qty تتجاوز الحد الأقصى المسموح (%) في السجل %.', v_qty_raw, v_el_id;
        elsif coalesce(nullif(ltrim(v_qty_raw, '0'), ''), '0')::bigint > 2147483647 then
          raise exception 'invalid_numeric_value: قيمة qty تتجاوز الحد الأقصى المسموح (%) في السجل %.', v_qty_raw, v_el_id;
        end if;
      end if;

      v_pcs_raw := nullif(btrim(coalesce(v_elem->>'totalPieces', '')), '');
      if v_pcs_raw is not null then
        if v_pcs_raw !~ '^[0-9]+$' then
          raise exception 'invalid_numeric_value: قيمة totalPieces غير صالحة (%) في السجل %.', v_pcs_raw, v_el_id;
        elsif length(ltrim(v_pcs_raw, '0')) > 10 then
          raise exception 'invalid_numeric_value: قيمة totalPieces تتجاوز الحد الأقصى المسموح (%) في السجل %.', v_pcs_raw, v_el_id;
        elsif coalesce(nullif(ltrim(v_pcs_raw, '0'), ''), '0')::bigint > 2147483647 then
          raise exception 'invalid_numeric_value: قيمة totalPieces تتجاوز الحد الأقصى المسموح (%) في السجل %.', v_pcs_raw, v_el_id;
        end if;
      end if;

      v_ppt_raw := nullif(btrim(coalesce(v_elem->>'piecesPerTheri', '')), '');
      if v_ppt_raw is not null then
        if v_ppt_raw !~ '^[0-9]+$' then
          raise exception 'invalid_numeric_value: قيمة piecesPerTheri غير صالحة (%) في السجل %.', v_ppt_raw, v_el_id;
        elsif length(ltrim(v_ppt_raw, '0')) > 10 then
          raise exception 'invalid_numeric_value: قيمة piecesPerTheri خارج النطاق المسموح (%) في السجل %.', v_ppt_raw, v_el_id;
        elsif coalesce(nullif(ltrim(v_ppt_raw, '0'), ''), '0')::bigint <= 0
           or coalesce(nullif(ltrim(v_ppt_raw, '0'), ''), '0')::bigint > 2147483647 then
          raise exception 'invalid_numeric_value: قيمة piecesPerTheri خارج النطاق المسموح (%) في السجل %.', v_ppt_raw, v_el_id;
        end if;
      end if;
    end loop;

    select
      array_agg(btrim(j.el->>'id') order by j.ord),
      count(distinct btrim(j.el->>'id'))
    into v_json_ids, v_json_distinct_count
    from jsonb_array_elements(p_records_json) with ordinality as j(el, ord);

    if v_json_distinct_count <> v_req_count then
      raise exception 'invalid_records_json_mismatch: يحتوي p_records_json على معرّفات مكررة (% إجمالي، % فريد).',
        v_req_count, v_json_distinct_count;
    end if;

    if v_json_ids is distinct from v_req_ids then
      raise exception 'invalid_records_json_mismatch: معرّفات أو ترتيب عناصر p_records_json لا تطابق p_record_ids بشكل 1-إلى-1.';
    end if;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'ord', j.ord,
          'id', btrim(j.el->>'id'),
          'docNo', coalesce(j.el->>'docNo', j.el->>'docNoNormalized', ''),
          'docDate', coalesce(j.el->>'docDate', j.el->>'docDateNormalized', ''),
          'warehouse', coalesce(j.el->>'warehouse', j.el->>'warehouseRaw', j.el->>'warehouseNormalized', ''),
          'shortCode', coalesce(j.el->>'shortCode', j.el->>'modelNumberNormalized', ''),
          'itemName', coalesce(j.el->>'itemName', j.el->>'itemNameRaw', j.el->>'itemNameNormalized', ''),
          'itemCode', coalesce(j.el->>'itemCode', j.el->>'itemCodeRaw', ''),
          'groupName', coalesce(j.el->>'groupName', j.el->>'groupRaw', j.el->>'groupNormalized', ''),
          'department', coalesce(j.el->>'department', j.el->>'departmentRaw', j.el->>'departmentNormalized', ''),
          'issuedTo', coalesce(j.el->>'issuedTo', j.el->>'issuedToRaw', j.el->>'issuedToNormalized', ''),
          'colorRaw', coalesce(j.el->>'colorRaw', ''),
          'colorNormalized', coalesce(j.el->>'colorNormalized', ''),
          'sizeRaw', coalesce(j.el->>'sizeRaw', ''),
          'sizeNormalized', coalesce(j.el->>'sizeNormalized', ''),
          'qty', coalesce(nullif(btrim(coalesce(j.el->>'qty', '')), '')::integer, 0),
          'piecesPerTheri', nullif(btrim(coalesce(j.el->>'piecesPerTheri', '')), '')::integer,
          'totalPieces', coalesce(nullif(btrim(coalesce(j.el->>'totalPieces', '')), '')::integer, 0),
          'categoryKey', coalesce(j.el->>'categoryKey', 'other'),
          'categoryLabel', coalesce(j.el->>'categoryLabel', ''),
          'pieceRole', coalesce(j.el->>'pieceRole', ''),
          'pieceRoleLabel', coalesce(j.el->>'pieceRoleLabel', ''),
          'structureConfidence', coalesce(j.el->>'structureConfidence', 'exact'),
          'notesRaw', coalesce(j.el->>'notesRaw', j.el->>'noteNormalized', j.el->>'notes', '')
        )
        order by j.ord
      ),
      '[]'::jsonb
    )
    into v_req_json_canonical
    from jsonb_array_elements(p_records_json) with ordinality as j(el, ord);
  end if;

  v_req_fingerprint_body := jsonb_build_object(
    'season', p_season,
    'record_ids', to_jsonb(v_req_ids),
    'records_json_mode', v_req_json_mode,
    'records_json_canonical', v_req_json_canonical
  );
  v_req_digest := md5(v_req_fingerprint_body::text);

  -- 4. قفل تنسيق التزامن + قفل صف الدفعة FOR UPDATE لمنع أي سباق مع ops_rpc_rollback_last_batch
  -- ترتيب الأقفال الصارم: advisory_lock -> operations_batches (FOR UPDATE) -> operations_pulls (ORDER BY id FOR UPDATE)
  v_batch_id := nullif(btrim(p_batch_id), '');

  if v_batch_id is not null then
    perform pg_advisory_xact_lock(hashtext('ops_post:' || v_batch_id));

    select * into v_existing_batch
    from public.operations_batches
    where id = v_batch_id or idempotency_key = v_batch_id
    order by id
    limit 1
    for update;

    if v_existing_batch.id is not null then
      -- أ) رفض فوري للدفعة التي تم التراجع عنها بعد قراءة الحالة المقفلة النهائية (لا نجاح وهمي ولا إعادة استخدام)
      if coalesce(v_existing_batch.is_rolled_back, false) then
        raise exception 'idempotency_batch_rolled_back: معرف الدفعة % تم التراجع عنه سابقاً ولا يجوز إعادة استخدامه أو إرجاع نجاح وهمي. يرجى إنشاء دفعة جديدة بمعرّف فريد.',
          v_batch_id;
      end if;

      -- ب) التحقق من توافق الموسم
      if v_existing_batch.season <> p_season then
        raise exception 'idempotency_payload_mismatch: معرف الدفعة % مستخدم مسبقاً في موسم مختلف (%).',
          v_batch_id, v_existing_batch.season;
      end if;

      -- ج) التحقق من التطابق الدقيق لمعرفات السجلات وترتيبها
      select coalesce(array_agg(e.elem order by e.ord), array[]::text[])
      into v_existing_ids
      from jsonb_array_elements_text(coalesce(v_existing_batch.record_ids, '[]'::jsonb)) with ordinality as e(elem, ord);

      if v_req_ids is distinct from v_existing_ids then
        raise exception 'idempotency_payload_mismatch: معرف الدفعة % مستخدم مسبقاً بمحتوى أو ترتيب سجلات مختلف (الأصلي: % سجل، الجديد: % سجل). تم رفض الطلب.',
          v_batch_id, coalesce(array_length(v_existing_ids, 1), 0), v_req_count;
      end if;

      -- د) مسار Fail-Closed للدفعات القديمة بلا بصمة V4 كاملة: رفض آمن دون مقارنة جزئية ودون تعديل البيانات
      v_stored_snap := v_existing_batch.snapshot_before;
      if v_stored_snap is null
         or coalesce(v_stored_snap->>'v', '') <> '4'
         or jsonb_typeof(v_stored_snap->'idempotency_v4') <> 'object' then
        raise exception 'idempotency_legacy_unverifiable: معرف الدفعة % يعود لدفعة سابقة لا تحتوي على بصمة تحقق كاملة (V4)؛ تم رفض إعادة الإرسال منعاً للنجاح الوهمي دون تعديل أي بيانات.',
          v_batch_id;
      end if;

      -- هـ) مقارنة البصمة الكاملة (V4): صيغة p_records_json + المحتوى القانوني لكل سجل + Digest
      v_stored_v4 := v_stored_snap->'idempotency_v4';
      v_stored_json_mode := v_stored_v4->>'records_json_mode';
      v_stored_json_canonical := v_stored_v4->'records_json_canonical';
      v_stored_pulls_canon := v_stored_v4->'locked_pulls_canonical';
      v_stored_digest := v_stored_v4->>'request_digest';

      if v_req_json_mode is distinct from v_stored_json_mode then
        raise exception 'idempotency_payload_mismatch: عدم تطابق صيغة بيانات السجلات (p_records_json) عند إعادة إرسال الدفعة % (الأصلي: %، الجديد: %).',
          v_batch_id, coalesce(v_stored_json_mode, 'unknown'), v_req_json_mode;
      end if;

      if v_req_digest is distinct from v_stored_digest
         or v_req_json_canonical is distinct from v_stored_json_canonical then
        raise exception 'idempotency_payload_mismatch: تم رصد اختلاف في بيانات أو كميات أو ترتيب أحد السجلات داخل الدفعة %. تم رفض الطلب.',
          v_batch_id;
      end if;

      -- في حالة الدفعة التي أُنشئت دون p_records_json ('empty' أو 'null')، التحقق كذلك من ثبات صفوف operations_pulls
      if v_req_json_mode <> 'array' then
        select coalesce(
          jsonb_agg(
            jsonb_build_object(
              'ord', u.ord,
              'id', p.id,
              'docNo', coalesce(p.doc_no, ''),
              'docDate', coalesce(p.doc_date, ''),
              'warehouse', coalesce(p.warehouse, ''),
              'shortCode', coalesce(p.short_code, ''),
              'itemName', coalesce(p.item_name, ''),
              'itemCode', coalesce(p.item_code, ''),
              'groupName', coalesce(p.group_name, ''),
              'department', coalesce(p.department, ''),
              'issuedTo', coalesce(p.issued_to, ''),
              'colorRaw', coalesce(p.color_raw, ''),
              'colorNormalized', coalesce(p.color_normalized, ''),
              'sizeRaw', coalesce(p.size_raw, ''),
              'sizeNormalized', coalesce(p.size_normalized, ''),
              'qty', coalesce(p.qty, 0),
              'piecesPerTheri', p.pieces_per_theri,
              'totalPieces', coalesce(p.total_pieces, 0),
              'categoryKey', coalesce(p.category_key, 'other'),
              'categoryLabel', coalesce(p.category_label, ''),
              'pieceRole', coalesce(p.piece_role, ''),
              'pieceRoleLabel', coalesce(p.piece_role_label, ''),
              'structureConfidence', coalesce(p.structure_confidence, 'exact')
            )
            order by u.ord
          ),
          '[]'::jsonb
        )
        into v_cur_pulls_canon
        from unnest(v_req_ids) with ordinality as u(id, ord)
        join public.operations_pulls p
          on p.season = p_season and p.id = u.id;

        if v_cur_pulls_canon is distinct from v_stored_pulls_canon then
          raise exception 'idempotency_payload_mismatch: تغيرت بيانات السجلات المرتبطة بالدفعة % عن الحالة الأصلية عند إعادة الإرسال.',
            v_batch_id;
        end if;
      end if;

      return jsonb_build_object(
        'ok', true,
        'idempotent_replay', true,
        'batch_id', v_existing_batch.id,
        'records_count', v_existing_batch.records_count,
        'qty_sum', v_existing_batch.qty_sum,
        'total_pieces', v_existing_batch.total_pieces,
        'total_unified', v_existing_batch.total_unified
      );
    end if;
  else
    v_batch_id := 'batch_' || to_char(now(), 'YYYYMMDD_HH24MISS') || '_' || substr(md5(random()::text), 1, 6);
    perform pg_advisory_xact_lock(hashtext('ops_post:' || v_batch_id));
  end if;

  -- 5. قفل تنسيق حتمي على مستوى معرّفات السجلات بترتيب تصاعدي (ORDER BY id) لمنع Deadlock 40P01
  --    الناتج عن الإدراج التخميني المتزامن (speculative token) في INSERT ... ON CONFLICT بين دفعتين مختلفتين
  for v_lock_id in
    select u.id
    from unnest(v_req_ids) as u(id)
    order by hashtext(p_season || ':' || u.id), u.id
  loop
    perform pg_advisory_xact_lock(9051, hashtext(p_season || ':' || v_lock_id));
  end loop;

  -- 5ب. إدراج أي سجلات جديدة ممررة في p_records_json بحالة pending بترتيب حتمي حسب id
  if v_req_json_mode = 'array' then
    -- ترتيب إدراج حتمي حسب id (ORDER BY btrim(j.el->>'id')) لمنع Deadlock 40P01 بين دفعتين متزامنتين
    for v_elem in
      select j.el
      from jsonb_array_elements(p_records_json) as j(el)
      order by btrim(j.el->>'id')
    loop
      v_qty_val := coalesce(nullif(btrim(coalesce(v_elem->>'qty', '')), '')::integer, 0);
      v_ppt_val := nullif(btrim(coalesce(v_elem->>'piecesPerTheri', '')), '')::integer;
      v_pcs_val := coalesce(nullif(btrim(coalesce(v_elem->>'totalPieces', '')), '')::integer, 0);

      insert into public.operations_pulls (
        id, season, doc_no, doc_date, warehouse, short_code, item_name, item_code,
        group_name, department, issued_to, color_raw, color_normalized, size_raw,
        size_normalized, qty, pieces_per_theri, total_pieces, category_key,
        category_label, piece_role, piece_role_label, structure_confidence,
        posting_status, raw_data, created_at, updated_at
      ) values (
        btrim(v_elem->>'id'),
        p_season,
        coalesce(v_elem->>'docNo', v_elem->>'docNoNormalized'),
        coalesce(v_elem->>'docDate', v_elem->>'docDateNormalized'),
        coalesce(v_elem->>'warehouse', v_elem->>'warehouseRaw', v_elem->>'warehouseNormalized'),
        coalesce(v_elem->>'shortCode', v_elem->>'modelNumberNormalized', ''),
        coalesce(v_elem->>'itemName', v_elem->>'itemNameRaw', v_elem->>'itemNameNormalized'),
        coalesce(v_elem->>'itemCode', v_elem->>'itemCodeRaw'),
        coalesce(v_elem->>'groupName', v_elem->>'groupRaw', v_elem->>'groupNormalized'),
        coalesce(v_elem->>'department', v_elem->>'departmentRaw', v_elem->>'departmentNormalized'),
        coalesce(v_elem->>'issuedTo', v_elem->>'issuedToRaw', v_elem->>'issuedToNormalized'),
        v_elem->>'colorRaw',
        v_elem->>'colorNormalized',
        v_elem->>'sizeRaw',
        v_elem->>'sizeNormalized',
        v_qty_val,
        v_ppt_val,
        v_pcs_val,
        coalesce(v_elem->>'categoryKey', 'other'),
        v_elem->>'categoryLabel',
        v_elem->>'pieceRole',
        v_elem->>'pieceRoleLabel',
        coalesce(v_elem->>'structureConfidence', 'exact'),
        'pending',
        v_elem,
        now(),
        now()
      )
      on conflict (id) do nothing;
    end loop;
  end if;

  -- 6. قفل السجلات المستهدفة بترتيب حتمي (ORDER BY id) لمنع Deadlock والتحقق من أهلية الكل (All-or-Nothing)
  for v_r in
    select * from public.operations_pulls
    where season = p_season
      and id = any(v_req_ids)
      and posting_status = 'pending'
    order by id
    for update
  loop
    v_locked_count := v_locked_count + 1;

    if v_r.category_key = 'kafaa' then
      if v_r.short_code is null or v_r.short_code = '' then
        raise exception 'تعذر الترحيل: يوجد سجل كفاءة بدون رقم موديل.';
      end if;

      select exists(
        select 1 from public.operations_packing_cards
        where season = p_season and short_code = v_r.short_code
      ) into v_card_exists;

      if not v_card_exists then
        raise exception 'لا يوجد باكينج للموديل رقم %', v_r.short_code;
      end if;
    end if;

    v_qty_sum := v_qty_sum + coalesce(v_r.qty, 0);
    v_total_pieces := v_total_pieces + coalesce(v_r.total_pieces, 0);

    if v_r.category_key in ('samples', 'defect_broken', 'defect_grade') then
      v_total_unified := v_total_unified + coalesce(v_r.total_pieces, 0);
    elsif v_r.piece_role = 'tranj_full' then
      v_total_unified := v_total_unified + (coalesce(v_r.total_pieces, 0) * 2);
    else
      v_total_unified := v_total_unified + coalesce(v_r.total_pieces, 0);
    end if;
  end loop;

  if v_locked_count = 0 then
    raise exception 'no_pending_records_found: لا توجد سجلات بانتظار الترحيل (ربما رُحّلت بالفعل في طلب آخر).';
  end if;

  if v_locked_count <> v_req_count then
    raise exception 'partial_or_invalid_records: تعذر الترحيل لأن بعض السجلات المطلوبة غير موجودة أو رُحّلت مسبقاً أو تتبع موسماً آخر (المطلوب: %, المؤهل: %). تم إلغاء العملية بالكامل منعاً للترحيل الجزئي.', v_req_count, v_locked_count;
  end if;

  -- التقاط لقطة السجلات الفعلية المقفلة بالترتيب المرسل لتوثيق البصمة الكاملة (V4)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'ord', u.ord,
        'id', p.id,
        'docNo', coalesce(p.doc_no, ''),
        'docDate', coalesce(p.doc_date, ''),
        'warehouse', coalesce(p.warehouse, ''),
        'shortCode', coalesce(p.short_code, ''),
        'itemName', coalesce(p.item_name, ''),
        'itemCode', coalesce(p.item_code, ''),
        'groupName', coalesce(p.group_name, ''),
        'department', coalesce(p.department, ''),
        'issuedTo', coalesce(p.issued_to, ''),
        'colorRaw', coalesce(p.color_raw, ''),
        'colorNormalized', coalesce(p.color_normalized, ''),
        'sizeRaw', coalesce(p.size_raw, ''),
        'sizeNormalized', coalesce(p.size_normalized, ''),
        'qty', coalesce(p.qty, 0),
        'piecesPerTheri', p.pieces_per_theri,
        'totalPieces', coalesce(p.total_pieces, 0),
        'categoryKey', coalesce(p.category_key, 'other'),
        'categoryLabel', coalesce(p.category_label, ''),
        'pieceRole', coalesce(p.piece_role, ''),
        'pieceRoleLabel', coalesce(p.piece_role_label, ''),
        'structureConfidence', coalesce(p.structure_confidence, 'exact')
      )
      order by u.ord
    ),
    '[]'::jsonb
  )
  into v_locked_pulls_canon
  from unnest(v_req_ids) with ordinality as u(id, ord)
  join public.operations_pulls p
    on p.season = p_season and p.id = u.id;

  v_batch_envelope := jsonb_build_object(
    'v', 4,
    'idempotency_v4', jsonb_build_object(
      'season', p_season,
      'record_ids', to_jsonb(v_req_ids),
      'records_json_mode', v_req_json_mode,
      'records_json_canonical', v_req_json_canonical,
      'locked_pulls_canonical', v_locked_pulls_canon,
      'request_digest', v_req_digest
    )
  );

  -- 7. تحديث ذري محمي بتذكرة المعاملة الداخلية ops_internal.rpc_tx_guard
  insert into ops_internal.rpc_tx_guard (txid, op_kind, batch_id, actor)
  values (pg_current_xact_id(), 'post', v_batch_id, v_uid)
  on conflict (txid, op_kind, batch_id) do update set actor = excluded.actor;

  update public.operations_pulls
  set posting_status = 'posted',
      posting_batch_id = v_batch_id,
      posted_at = now(),
      posted_by = v_uid,
      updated_at = now()
  where season = p_season
    and id = any(v_req_ids)
    and posting_status = 'pending';

  get diagnostics v_actual_updated = row_count;

  delete from ops_internal.rpc_tx_guard
  where txid = pg_current_xact_id() and op_kind = 'post' and batch_id = v_batch_id;

  if v_actual_updated <> v_locked_count or v_actual_updated = 0 then
    raise exception 'concurrency_conflict: تعارض تزامن أثناء التحديث. المتوقع %, المحدث فعلياً %', v_locked_count, v_actual_updated;
  end if;

  -- 8. توثيق الدفعة + بصمة V4 (snapshot_before) وسجل التدقيق ذرياً داخل نفس المعاملة
  insert into public.operations_batches (
    id, season, batch_number, idempotency_key, posted_at, posted_by, posted_by_name,
    records_count, qty_sum, total_pieces, total_unified, record_ids, snapshot_before, notes
  ) values (
    v_batch_id, p_season, (extract(epoch from now()) * 1000)::bigint, v_batch_id,
    now(), v_uid, coalesce(p_user_name, 'مستخدم سيليو'),
    v_actual_updated, v_qty_sum, v_total_pieces, v_total_unified,
    to_jsonb(v_req_ids), v_batch_envelope, 'ترحيل دفعة تشغيل'
  );

  insert into public.operations_audit_logs (
    id, season, event_type, batch_id, performed_by, performed_by_name, details
  ) values (
    'log_' || v_batch_id, p_season, 'pull_posted', v_batch_id,
    v_uid, coalesce(p_user_name, 'مستخدم سيليو'),
    jsonb_build_object(
      'batch_id', v_batch_id,
      'records_count', v_actual_updated,
      'qty_sum', v_qty_sum,
      'total_pieces', v_total_pieces,
      'total_unified', v_total_unified
    )
  );

  return jsonb_build_object(
    'ok', true,
    'idempotent_replay', false,
    'batch_id', v_batch_id,
    'records_count', v_actual_updated,
    'qty_sum', v_qty_sum,
    'total_pieces', v_total_pieces,
    'total_unified', v_total_unified
  );
end $function$;

CREATE OR REPLACE FUNCTION public.ops_rpc_rollback_last_batch(p_season text, p_batch_id text DEFAULT NULL::text, p_user_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_batch public.operations_batches;
  v_uid uuid := auth.uid();
  v_rolled_count integer;
  v_target_batch_id text;
  v_user_role text;
begin
  -- 1. التحقق الصارم من هوية المستخدم والصلاحية العامة للتراجع (رفض anon ومعدومي الصلاحية)
  if v_uid is null then
    raise exception 'غير مصرّح للمستخدم المجهول (Anonymous) بإلغاء الترحيل.';
  end if;

  if not public.silio_can_ops('ops.rollback') then
    raise exception 'غير مصرّح لك بإلغاء الترحيل.';
  end if;

  v_user_role := public.silio_role();

  -- قفل تنسيق معاملي على مستوى الموسم لمنع سباق التراجع عن آخر دفعة أو إلغاء دفعتين متتاليتين عند التزامن
  perform pg_advisory_xact_lock(hashtext('ops_rb_' || coalesce(p_season, '')));

  -- 2. تحديد وقفل الدفعة المستهدفة ذرياً لمنع التزامن والتعارض (Deterministic Row Lock)
  v_target_batch_id := nullif(btrim(p_batch_id), '');

  if v_target_batch_id is not null then
    select * into v_batch
    from public.operations_batches
    where season = p_season and id = v_target_batch_id
    for update;
  else
    -- جلب آخر دفعة في الموسم مطلقاً (بصرف النظر عن is_rolled_back) ثم فحص حالتها تحت القفل؛
    -- يمنع ذلك EvalPlanQual من القفز لدفعة أقدم عند الطلبات المتزامنة ويمنع التراجع عن أكثر من آخر دفعة.
    select * into v_batch
    from public.operations_batches
    where season = p_season
    order by posted_at desc, batch_number desc, id desc
    limit 1
    for update;
  end if;

  -- 3. التحقق بعد الحصول على القفل الحصري (Post-Lock State Verifications)
  if v_batch.id is null then
    raise exception 'لا توجد دفعات ترحيل سابقة لإلغائها في هذا الموسم.';
  end if;

  -- أ) منع التراجع المكرر عن نفس الدفعة بعد فحص الحالة تحت القفل
  if v_batch.is_rolled_back then
    raise exception 'هذه الدفعة تم إلغاؤها بالفعل سابقاً.';
  end if;

  -- ب) التحقق الصارم من ملكية الدفعة:
  -- منشئ الدفعة وحده يستطيع التراجع عن دفعته؛ بينما المدير العام ('a') يستطيع التراجع عن أي دفعة.
  -- لا يُسمح لمشرف (حتى لو كان يملك ops.rollback) بالتراجع عن دفعة مستخدم آخر ما لم يكن مديراً عاماً.
  if coalesce(v_user_role, '') <> 'a' and v_batch.posted_by is distinct from v_uid then
    raise exception 'لا يحق لك التراجع عن دفعة أنشأها مستخدم آخر؛ التراجع متاح لمنشئ الدفعة نفسه أو للمدير العام فقط.';
  end if;

  -- ج) شرط مهلة التراجع: تنتهي المهلة عند منتصف الليل بتوقيت مصر (Africa/Cairo) في يوم الترحيل نفسه
  if (v_batch.posted_at at time zone 'Africa/Cairo')::date <> (now() at time zone 'Africa/Cairo')::date then
    raise exception 'لا يُسمح بإلغاء دفعات رُحّلت في أيام سابقة؛ تنتهي مهلة التراجع عند منتصف الليل بتوقيت مصر في يوم الترحيل.';
  end if;

  -- 4. إعادة سجلات الدفعة حصراً إلى قائمة السحب اليومي بحالة pending مع تذكرة معاملة داخلية غير قابلة للتزوير
  insert into ops_internal.rpc_tx_guard (txid, op_kind, batch_id, actor)
  values (pg_current_xact_id(), 'rollback', v_batch.id, v_uid)
  on conflict (txid, op_kind, batch_id) do update set actor = excluded.actor;

  update public.operations_pulls
  set posting_status = 'pending',
      posting_batch_id = null,
      posted_at = null,
      posted_by = null,
      updated_at = now()
  where season = p_season and posting_batch_id = v_batch.id;

  get diagnostics v_rolled_count = row_count;

  delete from ops_internal.rpc_tx_guard
  where txid = pg_current_xact_id() and op_kind = 'rollback' and batch_id = v_batch.id;

  -- 5. تعليم الدفعة كملغاة وتوثيق هوية منفذ التراجع وتوقيته
  update public.operations_batches
  set is_rolled_back = true,
      rolled_back_at = now(),
      rolled_back_by = v_uid,
      rolled_back_by_name = coalesce(p_user_name, 'مستخدم سيليو')
  where id = v_batch.id;

  -- 6. تسجيل العملية ذرياً في سجل التدقيق
  insert into public.operations_audit_logs (
    id, season, event_type, batch_id, performed_by, performed_by_name, details
  ) values (
    'log_rb_' || v_batch.id, p_season, 'batch_rollback', v_batch.id, v_uid,
    coalesce(p_user_name, 'مستخدم سيليو'),
    jsonb_build_object(
      'batch_id', v_batch.id,
      'records_rolled_back', v_rolled_count,
      'original_posted_at', v_batch.posted_at,
      'original_posted_by', v_batch.posted_by,
      'rolled_back_by', v_uid,
      'timezone_used', 'Africa/Cairo'
    )
  );

  return jsonb_build_object(
    'ok', true,
    'batch_id', v_batch.id,
    'rolled_back_count', v_rolled_count
  );
end $function$;

CREATE OR REPLACE FUNCTION public.ops_rpc_sync_model_from_silio(p_season text, p_model_code text, p_model_json jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_code          text;
  v_model_rec     record;
  v_kind          text;
  v_type          text;
  v_rows_a        jsonb;
  v_rows_b        jsonb;
  v_tmpl          text;
  v_card_id       text;
  v_existing_card record;
begin
  if auth.uid() is null then
    raise exception 'permission_denied: غير مصرّح للمستخدم المجهول بمزامنة الموديلات.';
  end if;

  if not public.silio_can_ops('ops.packing.edit') then
    raise exception 'permission_denied: غير مصرّح لك بمزامنة الموديلات مع الباكينج.';
  end if;

  if p_season is null or p_season not in ('summer', 'winter', 'legacy') then
    raise exception 'invalid_season: الموسم غير صالح.';
  end if;

  v_code := trim(coalesce(p_model_code, ''));
  if v_code = '' then
    raise exception 'invalid_model_code: رقم الموديل مطلوب.';
  end if;

  if p_model_json is not null then
    v_kind   := coalesce(p_model_json->>'kind', p_model_json->'data'->>'kind', 'other');
    v_type   := coalesce(p_model_json->>'type', p_model_json->'data'->>'type', p_model_json->>'name', 'موديل ' || v_code);
    v_rows_a := coalesce(p_model_json->'A', p_model_json->'data'->'A', '[]'::jsonb);
    v_rows_b := coalesce(p_model_json->'B', p_model_json->'data'->'B', '[]'::jsonb);
  else
    select * into v_model_rec from public.models
    where season = p_season and (data->>'code' = v_code or id = v_code)
    limit 1;

    if v_model_rec.id is null then
      return jsonb_build_object('ok', false, 'reason', 'not_found_in_silio');
    end if;

    v_kind   := coalesce(v_model_rec.data->>'kind', 'other');
    v_type   := coalesce(v_model_rec.data->>'type', 'موديل ' || v_code);
    v_rows_a := coalesce(v_model_rec.data->'A', '[]'::jsonb);
    v_rows_b := coalesce(v_model_rec.data->'B', '[]'::jsonb);
  end if;

  if v_kind = 'set' or v_type like '%ترنج%' then
    v_tmpl := 'tranj';
  elsif v_kind = 'pants' or v_type like '%بنطلون%' or v_type like '%شروال%' then
    v_tmpl := 'pants';
  else
    v_tmpl := 'tshirt';
  end if;

  v_card_id := 'card_' || v_code || '_' || v_tmpl;

  select * into v_existing_card from public.operations_packing_cards
  where season = p_season and (id = v_card_id or (short_code = v_code and template_type = v_tmpl))
  limit 1;

  if v_existing_card.id is not null then
    -- تحديث الاسم وصفوف الألوان فقط مع الحفاظ التام على status (لا إغلاق تلقائي أبداً!) و manual_edits و images و committed_buckets
    update public.operations_packing_cards
    set model_name = coalesce(v_type, model_name),
        rows_a = case when jsonb_typeof(v_rows_a) = 'array' and jsonb_array_length(v_rows_a) > 0 then v_rows_a else rows_a end,
        rows_b = case when jsonb_typeof(v_rows_b) = 'array' and jsonb_array_length(v_rows_b) > 0 then v_rows_b else rows_b end,
        updated_at = now()
    where season = p_season and id = v_existing_card.id;

    return jsonb_build_object('ok', true, 'action', 'updated', 'card_id', v_existing_card.id);
  else
    -- كل بطاقة باكينج جديدة تبدأ بحالة 'open' دائماً حتى يغلقها المستخدم صراحةً في OPERATIONS
    insert into public.operations_packing_cards (
      id, season, short_code, model_name, template_type, run_number, ratio,
      status, rows_a, rows_b, source_sheet, is_standalone_kafaa, created_at, updated_at
    ) values (
      v_card_id, p_season, v_code, v_type,
      v_tmpl, v_code, case when v_tmpl = 'tranj' then 4 else 5 end,
      'open',
      coalesce(v_rows_a, '[]'::jsonb), coalesce(v_rows_b, '[]'::jsonb),
      'silio_shortage_models', false, now(), now()
    );

    insert into public.operations_sync_log (
      id, season, sync_type, model_code, status, details
    ) values (
      'sync_' || to_char(now(), 'YYYYMMDD_HH24MISS') || '_' || v_code || '_' || substr(md5(random()::text), 1, 4),
      p_season, 'auto_create_packing_card', v_code, 'success',
      jsonb_build_object('card_id', v_card_id, 'template_type', v_tmpl)
    );

    return jsonb_build_object('ok', true, 'action', 'created', 'card_id', v_card_id);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.silio_act_default(k text)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  select case k
    when 'dash.shot'            then 'v'
    when 'cut.shot'             then 'v'
    when 'types.shot'           then 'v'
    when 'types.img'            then 'e'
    when 'daily.add'            then 'e'
    when 'daily.edit'           then 'e'
    when 'daily.del'            then 'e'
    when 'daily.shift'          then 'e'
    when 'daily.import'         then 'e'
    when 'daily.xfer'           then 'e'
    when 'daily.undo'           then 'e'
    when 'sum.add'              then 'e'
    when 'sum.edit'             then 'e'
    when 'sum.del'              then 'a'
    when 'sum.save'             then 'v'
    when 'sum.csv'              then 'v'
    when 'sum.wipe'             then 'a'
    when 'short.add'            then 'e'
    when 'short.rows'           then 'e'
    when 'short.edit'           then 'e'
    when 'short.scan'           then 'e'
    when 'short.del'            then 'a'
    when 'short.undoai'         then 'a'
    when 'short.shot'           then 'v'
    when 'done.return'          then 'e'
    when 'done.shot'            then 'v'
    when 'acc.logins'           then 'a'
    when 'operations.access'    then 'v'
    when 'ops.pulls.add'        then 'e'
    when 'ops.pulls.edit'       then 'e'
    when 'ops.delete'           then 'a'
    when 'ops.pulls.post'       then 'e'
    when 'ops.rollback'         then 'e'
    when 'ops.packing.create'   then 'e'
    when 'ops.packing.edit'     then 'e'
    when 'ops.card.delete'      then 'a'
    when 'ops.wipe'             then 'a'
    else null
  end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_arch_view()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u public.users; lvl text;
begin
  select * into u from public.users where id = auth.uid() and not off;
  if not found then return false; end if;
  if u.role = 'a' then return true; end if;
  if jsonb_typeof(u.data->'perms') = 'object' and jsonb_exists(u.data->'perms', 'arch') then
    lvl := u.data->'perms'->>'arch';
  else
    select r.data->'perms'->>'arch' into lvl from public.roles r where r.id = u.data->>'tpl';
  end if;
  return coalesce(lvl in ('v', 'e'), false);   -- coalesce: لا صلاحية = false صريحة (وليس NULL)
end $function$;

CREATE OR REPLACE FUNCTION public.silio_archive_candidates()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare out jsonb;
begin
  if public.silio_role() is distinct from 'a' then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(x order by (x->>'year')::int desc), '[]'::jsonb) into out from (
    select jsonb_build_object(
             'year', y.yr,
             'summary', coalesce(sum((y.t = 'summary')::int), 0),
             'log',     coalesce(sum((y.t = 'log')::int), 0),
             'qty',     coalesce(sum(y.q), 0),
             'archived', exists (select 1 from public.archive_years a where a.year = y.yr),
             'drift',   case when exists (select 1 from public.archive_years a where a.year = y.yr)
                        then public.silio_hash_rows(y.yr, false) is distinct from (select a.content_hash from public.archive_years a where a.year = y.yr)
                        else null end) as x
    from (
      select left(s.data->>'d', 4)::int as yr, 'summary'::text as t, public.silio_row_qty(s.data) as q
        from public.summary s where s.season in ('summer', 'winter') and (s.data->>'d') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
      union all
      select left(l.data->>'d', 4)::int, 'log'::text, 0::numeric
        from public.log l where l.season in ('summer', 'winter') and (l.data->>'d') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
    ) y
    where y.yr between 2000 and 2200
    group by y.yr
  ) z;
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_archive_create(p_year integer, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare res jsonb; me_name text;
begin
  if public.silio_role() is distinct from 'a' then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_year is null or p_year < 2000 or p_year > 2200 then raise exception 'invalid_argument'; end if;
  perform pg_advisory_xact_lock(7770002, p_year);                     -- يمنع تشغيلين متزامنين لنفس السنة
  if exists (select 1 from public.archive_years where year = p_year) then raise exception 'already_archived'; end if;
  if not exists (select 1 from public.silio_year_rows(p_year)) then raise exception 'no_data'; end if;

  me_name := public.silio_me_name();
  insert into public.archive_years (year, created_by, created_by_name, content_hash, note)
  values (p_year, auth.uid(), me_name, 'pending', p_note);

  insert into public.archive_rows (year, tbl, season, id, data)
  select p_year, t.tbl, t.season, t.id, t.data from public.silio_year_rows(p_year) t;

  res := public.silio_archive_finalize(p_year);
  insert into public.archive_events (year, kind, user_id, user_name, detail)
  values (p_year, 'archive.create', auth.uid(), me_name, res);
  return res || jsonb_build_object('year', p_year);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_archive_delete(p_year integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n int;
begin
  if public.silio_role() is distinct from 'a' then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(7770002, p_year);
  select count(*) into n from public.archive_rows where year = p_year;
  if not exists (select 1 from public.archive_years where year = p_year) then raise exception 'not_found'; end if;
  delete from public.archive_years where year = p_year;               -- يحذف archive_rows بالتتالي (لقطة فقط)
  insert into public.archive_events (year, kind, user_id, user_name, detail)
  values (p_year, 'archive.delete', auth.uid(), public.silio_me_name(), jsonb_build_object('snapshotRows', n, 'liveDataTouched', false));
  return jsonb_build_object('year', p_year, 'deletedSnapshotRows', n);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_archive_finalize(p_year integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  n_sum int; n_mod int; n_log int; n_img int; qty numeric; wd int; first_d text; last_d text;
  by_month jsonb; by_type jsonb; h text;
begin
  select count(*) filter (where tbl = 'summary'), count(*) filter (where tbl = 'models'), count(*) filter (where tbl = 'log')
    into n_sum, n_mod, n_log from public.archive_rows where year = p_year;

  select coalesce(sum(public.silio_row_qty(data)), 0), min(data->>'d'), max(data->>'d'),
         count(distinct data->>'d') filter (where public.silio_row_qty(data) > 0)
    into qty, first_d, last_d, wd
    from public.archive_rows where year = p_year and tbl = 'summary';

  select coalesce(jsonb_object_agg(mo, q), '{}'::jsonb) into by_month from (
    select substr(data->>'d', 6, 2) as mo, sum(public.silio_row_qty(data)) as q
      from public.archive_rows where year = p_year and tbl = 'summary' group by 1) m;
  select coalesce(jsonb_object_agg(ty, q), '{}'::jsonb) into by_type from (
    select coalesce(nullif(btrim(data->>'t'), ''), 'غير محدد') as ty, sum(public.silio_row_qty(data)) as q
      from public.archive_rows where year = p_year and tbl = 'summary' group by 1) m;

  -- عدد الصور المرتبطة (الحالية فقط: img.full/top/bottom/main و permitImg.main دون احتساب الصورة نفسها مرتين)
  select count(distinct btrim(v.p))::int
    into n_img
    from public.archive_rows ar,
         lateral (values
           (ar.data#>>'{img,full}'),
           (ar.data#>>'{img,top}'),
           (ar.data#>>'{img,bottom}'),
           (ar.data#>>'{img,main}'),
           (case when jsonb_typeof(ar.data->'permitImg') = 'string' then ar.data->>'permitImg' else ar.data#>>'{permitImg,main}' end)
         ) v(p)
   where ar.year = p_year and ar.tbl = 'models' and coalesce(btrim(v.p), '') <> '';

  h := public.silio_hash_rows(p_year, true);
  update public.archive_years
     set counts = jsonb_build_object('summary', n_sum, 'models', n_mod, 'log', n_log, 'images', n_img),
         totals = jsonb_build_object('qty', qty, 'workDays', wd, 'first', first_d, 'last', last_d, 'byMonth', by_month, 'byType', by_type),
         content_hash = h
   where year = p_year;
  return jsonb_build_object('summary', n_sum, 'models', n_mod, 'log', n_log, 'images', n_img, 'qty', qty, 'hash', h);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_archive_restore_snapshot(p_year integer, p_rows jsonb, p_replace boolean, p_user uuid, p_user_name text, p_meta jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare res jsonb; existed boolean;
begin
  perform public.silio_require_service_role();
  if p_year is null or p_year < 2000 or p_year > 2200 then raise exception 'invalid_argument'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'invalid_argument'; end if;
  perform pg_advisory_xact_lock(7770002, p_year);
  existed := exists (select 1 from public.archive_years where year = p_year);
  if existed and not coalesce(p_replace, false) then raise exception 'already_archived'; end if;
  if existed then delete from public.archive_years where year = p_year; end if;   -- يحذف اللقطة القديمة فقط
  insert into public.archive_years (year, created_by, created_by_name, content_hash, note)
  values (p_year, p_user, p_user_name, 'pending', 'مستعاد من Google Drive');
  insert into public.archive_rows (year, tbl, season, id, data)
  select p_year, x->>'tbl', x->>'season', x->>'id', x->'data' from jsonb_array_elements(p_rows) x;
  res := public.silio_archive_finalize(p_year);
  insert into public.archive_events (year, kind, user_id, user_name, detail)
  values (p_year, 'archive.restore', p_user, p_user_name, res || coalesce(p_meta, '{}'::jsonb) || jsonb_build_object('replacedExisting', existed));
  return res || jsonb_build_object('year', p_year, 'replacedExisting', existed);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_archive_restore_snapshot_fenced(p_job_id uuid, p_lock_token text, p_expected_version bigint, p_year integer, p_rows jsonb, p_replace boolean, p_user uuid, p_user_name text, p_meta jsonb, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
begin
  perform public.silio_require_service_role();
  perform public.silio_assert_job_lock_fenced(p_job_id, p_lock_token, p_expected_version, v_now);
  return public.silio_archive_restore_snapshot(p_year, p_rows, p_replace, p_user, p_user_name, p_meta);
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_archive_storage_status()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'storage'
AS $function$
declare
  v_role text := public.silio_role();
  jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  );
  is_svc boolean := (current_user = 'service_role') or (jwt_role = 'service_role' and auth.uid() is null);
  v_b record;
begin
  if not is_svc and v_role is distinct from 'a' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select id, name, public, file_size_limit, allowed_mime_types
    into v_b
    from storage.buckets
   where id = 'archive-backups';

  if not found then
    return jsonb_build_object(
      'bucket', 'archive-backups',
      'exists', false,
      'private', false
    );
  end if;

  return jsonb_build_object(
    'bucket', v_b.id,
    'exists', true,
    'private', (not coalesce(v_b.public, true)),
    'file_size_limit', v_b.file_size_limit,
    'allowed_mime_types', to_jsonb(v_b.allowed_mime_types)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_archive_verify(p_year integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare stored text; now_h text;
begin
  if not public.silio_arch_view() then raise exception 'forbidden' using errcode = '42501'; end if;
  select content_hash into stored from public.archive_years where year = p_year;
  if stored is null then raise exception 'not_found'; end if;
  now_h := public.silio_hash_rows(p_year, true);
  return jsonb_build_object('year', p_year, 'ok', stored = now_h, 'stored', stored, 'current', now_h);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_assert_job_lock_fenced(p_job_id uuid, p_lock_token text, p_expected_version bigint DEFAULT NULL::bigint, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_lock record;
  v_ver bigint;
begin
  perform public.silio_require_service_role();
  if p_job_id is null or nullif(trim(coalesce(p_lock_token, '')), '') is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  -- ترتيب الأقفال الثابت (drive_job_locks ثم drive_zip_state) يمنع الانسداد والتداخل أثناء كتابة الخطوة
  select l.lock_token, l.expires_at
    into v_lock
    from public.drive_job_locks l
   where l.job_id = p_job_id
     for update;

  if not found or v_lock.lock_token is distinct from p_lock_token or v_lock.expires_at <= v_now then
    raise exception 'job_lock_lost' using errcode = 'P0001';
  end if;

  if p_expected_version is not null then
    select z.step_version
      into v_ver
      from public.drive_zip_state z
     where z.job_id = p_job_id
       for update;

    if not found or v_ver is distinct from p_expected_version then
      raise exception 'concurrent_step_conflict' using errcode = '40001';
    end if;
    return v_ver;
  end if;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_assign_legacy(target text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t text; n int; c int; moved jsonb := '{}'::jsonb;
        ls jsonb; ds jsonb; ms jsonb; im jsonb; ip jsonb;
begin
  if public.silio_role() is distinct from 'a' then raise exception 'forbidden'; end if;
  if target not in ('summer', 'winter') then raise exception 'invalid_argument'; end if;
  foreach t in array array['summary','daily','models','log'] loop
    execute format('select count(*) from public.%I l join public.%I d on d.id = l.id and d.season = %L where l.season = %L', t, t, target, 'legacy') into c;
    if c > 0 then raise exception 'conflict'; end if;
  end loop;
  foreach t in array array['summary','daily','models','log'] loop
    execute format('update public.%I set season = %L where season = %L', t, target, 'legacy');
    get diagnostics n = row_count;
    moved := moved || jsonb_build_object(t, n);
  end loop;
  select data into ls from public.settings where season = 'legacy' and id = 'main';
  if ls is not null then
    select data into ds from public.settings where season = target and id = 'main';
    ds := coalesce(ds, '{}'::jsonb);
    ms := ls || ds;
    ms := jsonb_set(ms, '{types}', public.silio_union(ds->'types', ls->'types'), true);
    ms := jsonb_set(ms, '{sel}',   public.silio_union(ds->'sel',   ls->'sel'),   true);
    im := coalesce(case when jsonb_typeof(ls->'imgs') = 'object' then ls->'imgs' end, '{}'::jsonb)
       || coalesce(case when jsonb_typeof(ds->'imgs') = 'object' then ds->'imgs' end, '{}'::jsonb);
    if im <> '{}'::jsonb then ms := jsonb_set(ms, '{imgs}', im, true); end if;
    ip := public.silio_union(ls->'imports', ds->'imports');
    if jsonb_array_length(ip) > 0 then ms := jsonb_set(ms, '{imports}', ip, true); end if;
    insert into public.settings (season, id, data) values (target, 'main', ms)
      on conflict (season, id) do update set data = excluded.data;
  end if;
  delete from public.settings where season = 'legacy';
  return jsonb_build_object('moved', moved);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_can(tbl text, op text, has_b boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; k text; v boolean;
begin
  r := public.silio_role();
  if r is null then return false; end if;
  if r = 'a' then return true; end if;

  -- every active account may record its own sign-in
  if tbl = 'logins' and op = 'write' then return true; end if;
  if tbl = 'logins' and op = 'delete' then
    v := public.silio_verdict('acc.logins');
    return coalesce(v, false);
  end if;

  k := case tbl || ':' || op
         when 'daily:write'    then 'daily.edit'  when 'daily:delete'   then 'daily.del'
         when 'summary:write'  then 'sum.edit'    when 'summary:delete' then 'sum.del'
         when 'models:write'   then 'short.edit'  when 'models:delete'  then 'short.del'
       end;

  -- log rows are written by the daily transfer/undo
  if tbl = 'log' and op = 'write' then
    return public.silio_can_act('daily.edit') or public.silio_can_act('daily.xfer') or public.silio_can_act('daily.undo');
  end if;
  -- settings rows are written by type images / model imports
  if tbl = 'settings' and op in ('write','delete') then
    return public.silio_can_act('types.img') or public.silio_can_act('short.scan') or public.silio_can_act('short.undoai');
  end if;

  if k is null then return false; end if;
  return public.silio_can_act(k);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_can_act(k text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare tab text; lvl text; v boolean; dflt text;
begin
  if public.silio_role() = 'a' then return true; end if;
  tab := case
    when k = 'operations.access' then 'operations'
    when k like 'daily.%' then 'daily'
    when k like 'sum.%'   then 'sum'
    when k like 'short.%' then 'short'
    when k like 'done.%'  then 'done'
    when k like 'types.%' then 'types'
    when k like 'dash.%'  then 'dash'
    when k like 'cut.%'   then 'cut'
    when k like 'acc.%'   then 'acc'
    when k like 'ops.%'   then 'operations'
    else null end;
  if tab is null then return false; end if;
  lvl := public.silio_tab_lvl(tab);
  if lvl = 'n' then return false; end if;
  v := public.silio_verdict(k);
  if v is not null then return v; end if;
  dflt := public.silio_act_default(k);
  if dflt = 'v' then return true; end if;
  if dflt = 'e' then return lvl = 'e'; end if;
  return false;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_can_ops(op text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  u_rec public.users%rowtype;
  r     text;
  lvl   text;
  v     boolean;
  dflt  text;
begin
  if auth.uid() is null then
    return false;
  end if;

  select * into u_rec from public.users where id = auth.uid();
  if not found or coalesce(u_rec.off, false) is true then
    return false;
  end if;

  r := u_rec.role;

  -- owner / admin: full access, same as the app
  if r = 'a' then
    return true;
  end if;

  -- explicit block on the whole operations tab
  v := public.silio_verdict('operations.access');
  if v is false then
    return false;
  end if;

  -- tab level for 'operations', mirroring lvlOf(perms, role, tab)
  if jsonb_typeof(u_rec.data->'perms') = 'object'
     and (u_rec.data->'perms'->>'operations') in ('n', 'v', 'e') then
    lvl := u_rec.data->'perms'->>'operations';
  elsif coalesce(u_rec.data->>'tpl', '') <> '' then
    select rr.data->'perms'->>'operations' into lvl
      from public.roles rr where rr.id = u_rec.data->>'tpl';
  end if;
  if lvl is null or lvl not in ('n', 'v', 'e') then
    lvl := case when r = 'e' then 'e' else 'v' end;
  end if;
  if lvl = 'n' then
    return false;
  end if;

  -- reading the operations data is shared for everyone who can see the tab
  if op is null or op = '' or op = 'read' or op = 'ops.view' then
    return true;
  end if;

  -- viewers never get anything beyond reading
  if r = 'v' then
    return false;
  end if;

  -- explicit act value (user first, then template role)
  v := public.silio_verdict(op);
  if v is not null then
    return v;
  end if;

  -- app default
  dflt := public.silio_act_default(op);
  if dflt = 'v' then
    return true;
  end if;
  if dflt = 'e' then
    return lvl = 'e';
  end if;
  return false;
end
$function$;

CREATE OR REPLACE FUNCTION public.silio_can_vision()
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_u public.users;
  v_tpl_id text;
  v_val jsonb := null;
begin
  if v_uid is null then
    return false;
  end if;

  select * into v_u
    from public.users
   where id = v_uid
     and not off;

  if not found then
    return false;
  end if;

  if v_u.role = 'a' then
    return true;
  end if;

  if jsonb_typeof(v_u.data -> 'acts') = 'object'
     and (v_u.data -> 'acts') ? 'vision.access'
     and jsonb_typeof(v_u.data -> 'acts' -> 'vision.access') = 'boolean' then
    v_val := v_u.data -> 'acts' -> 'vision.access';
  else
    v_tpl_id := nullif(btrim(coalesce(v_u.data ->> 'tpl', '')), '');
    if v_tpl_id is not null then
      select r.data -> 'acts' -> 'vision.access'
        into v_val
        from public.roles r
       where r.id = v_tpl_id
         and jsonb_typeof(r.data -> 'acts') = 'object'
         and (r.data -> 'acts') ? 'vision.access'
         and jsonb_typeof(r.data -> 'acts' -> 'vision.access') = 'boolean';
    end if;
  end if;

  return coalesce(v_val = 'true'::jsonb, false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_can_vision_user(p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_u public.users;
  v_tpl_id text;
  v_val jsonb := null;
begin
  perform public.silio_require_service_role();

  if p_user_id is null then
    return false;
  end if;

  select * into v_u
    from public.users
   where id = p_user_id
     and not off;

  if not found then
    return false;
  end if;

  if v_u.role = 'a' then
    return true;
  end if;

  -- الاستثناء الشخصي (boolean صريح) يغلب القالب
  if jsonb_typeof(v_u.data -> 'acts') = 'object'
     and (v_u.data -> 'acts') ? 'vision.access'
     and jsonb_typeof(v_u.data -> 'acts' -> 'vision.access') = 'boolean' then
    v_val := v_u.data -> 'acts' -> 'vision.access';
  else
    v_tpl_id := nullif(btrim(coalesce(v_u.data ->> 'tpl', '')), '');
    if v_tpl_id is not null then
      select r.data -> 'acts' -> 'vision.access'
        into v_val
        from public.roles r
       where r.id = v_tpl_id
         and jsonb_typeof(r.data -> 'acts') = 'object'
         and (r.data -> 'acts') ? 'vision.access'
         and jsonb_typeof(r.data -> 'acts' -> 'vision.access') = 'boolean';
    end if;
  end if;

  return coalesce(v_val = 'true'::jsonb, false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_claim_first_admin()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare uid uuid := auth.uid(); em text;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  perform pg_advisory_xact_lock(7770001);
  if exists (select 1 from public.users where role = 'a') then
    raise exception 'already_initialized';
  end if;
  select email into em from auth.users where id = uid;
  insert into public.users (id, role, off, data)
  values (uid, 'a', false,
          jsonb_build_object('u', lower(coalesce(em, '')),
                             'created', (extract(epoch from now()) * 1000)::bigint));
  return uid;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_commit_model_images(p_user_id uuid, p_season text, p_model_id text, p_batch_key text, p_kind text, p_slots jsonb, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_perm jsonb;
  v_cur_data jsonb;
  v_prev_op record;
  v_req_slots text[];
  v_slot text;
  v_path text;
  v_prefix text;
  v_up record;
  v_digest text;
  v_expected_op text;
  v_new_img jsonb;
  v_new_old jsonb;
  v_merged jsonb;
  v_ts_ms bigint;
  v_key_count int;
begin
  perform public.silio_require_service_role();

  v_perm := public.silio_model_image_permissions(p_user_id);
  if not coalesce((v_perm ->> 'active')::boolean, false) or not coalesce((v_perm ->> 'can_edit_short')::boolean, false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_season not in ('summer', 'winter')
     or nullif(btrim(coalesce(p_model_id, '')), '') is null
     or nullif(btrim(coalesce(p_batch_key, '')), '') is null
     or p_kind not in ('one', 'set', 'permit')
     or p_slots is null
     or jsonb_typeof(p_slots) <> 'object' then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  select count(*)::int into v_key_count from jsonb_object_keys(p_slots);
  if p_kind = 'set' then
    v_req_slots := array['full', 'top', 'bottom'];
    v_expected_op := 'set';
    if v_key_count <> 3 then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
  elsif p_kind = 'one' then
    v_req_slots := array['full', 'main'];
    v_expected_op := 'set';
    if v_key_count <> 2 then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
  else
    v_req_slots := array['permit'];
    v_expected_op := 'set_permit';
    if v_key_count <> 1 then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
  end if;

  select data into v_cur_data
    from public.models
   where season = p_season and id = p_model_id
     for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  v_digest := md5(
    p_kind || '|' ||
    coalesce(p_slots ->> 'full', '') || '|' ||
    coalesce(p_slots ->> 'top', '') || '|' ||
    coalesce(p_slots ->> 'bottom', '') || '|' ||
    coalesce(p_slots ->> 'main', '') || '|' ||
    coalesce(p_slots ->> 'permit', '')
  );

  select op_kind, paths_digest, result_img, result_img_old
    into v_prev_op
    from public.model_image_commit_ops
   where user_id = p_user_id
     and season = p_season
     and model_id = p_model_id
     and batch_key = p_batch_key
     for update;

  if found then
    if v_prev_op.op_kind <> v_expected_op or v_prev_op.paths_digest <> v_digest then
      raise exception 'idempotency_conflict' using errcode = '23505';
    end if;
    if p_kind = 'permit' then
      return jsonb_build_object(
        'ok', true,
        'replayed', true,
        'img', coalesce(v_cur_data -> 'img', 'null'::jsonb),
        'permitImg', v_prev_op.result_img,
        'imgOld', v_prev_op.result_img_old
      );
    end if;
    return jsonb_build_object(
      'ok', true,
      'replayed', true,
      'img', v_prev_op.result_img,
      'permitImg', coalesce(v_cur_data -> 'permitImg', 'null'::jsonb),
      'imgOld', v_prev_op.result_img_old
    );
  end if;

  v_prefix := p_season || '/' || p_model_id || '/';
  v_ts_ms := floor(extract(epoch from v_now) * 1000)::bigint;
  v_new_img := jsonb_build_object('v', 1, 'kind', p_kind, 'ts', v_ts_ms);

  foreach v_slot in array v_req_slots loop
    v_path := nullif(btrim(coalesce(p_slots ->> v_slot, '')), '');
    if v_path is null or left(v_path, length(v_prefix)) <> v_prefix or v_path like '%..%' then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;

    select id, payload_sha256, mime_type, size_bytes, status
      into v_up
      from public.model_image_uploads
     where user_id = p_user_id
       and season = p_season
       and model_id = p_model_id
       and slot = v_slot
       and storage_path = v_path
       and status in ('uploaded', 'committed')
       for update;

    if not found then
      raise exception 'upload_not_found' using errcode = 'P0002';
    end if;

    update public.model_image_uploads
       set status = 'committed',
           committed_at = coalesce(committed_at, v_now),
           updated_at = v_now
     where id = v_up.id;

    insert into public.model_image_links (
      logical_path, physical_path, season, model_id, slot, source,
      sha256, size_bytes, mime_type, created_by, created_at, updated_at
    ) values (
      v_path, v_path, p_season, p_model_id, v_slot, 'upload',
      v_up.payload_sha256, v_up.size_bytes, v_up.mime_type, p_user_id, v_now, v_now
    )
    on conflict (logical_path) do nothing;

    if p_kind = 'permit' then
      v_new_img := v_new_img || jsonb_build_object('main', v_path);
    else
      v_new_img := v_new_img || jsonb_build_object(v_slot, v_path);
    end if;
  end loop;

  if p_kind = 'permit' then
    v_new_old := public.silio_merge_img_old_12(
      jsonb_build_object(
        'img', jsonb_build_object('main', v_cur_data -> 'permitImg' ->> 'main'),
        'imgOld', coalesce(v_cur_data -> 'imgOld', '[]'::jsonb)
      )
    );
    v_merged := jsonb_set(
      jsonb_set(coalesce(v_cur_data, '{}'::jsonb), '{permitImg}', v_new_img, true),
      '{imgOld}',
      v_new_old,
      true
    );
  else
    v_new_old := public.silio_merge_img_old_12(coalesce(v_cur_data, '{}'::jsonb));
    v_merged := jsonb_set(
      jsonb_set(coalesce(v_cur_data, '{}'::jsonb), '{img}', v_new_img, true),
      '{imgOld}',
      v_new_old,
      true
    );
  end if;

  update public.models
     set data = v_merged
   where season = p_season and id = p_model_id;

  insert into public.model_image_commit_ops (
    user_id, season, model_id, batch_key, op_kind, paths_digest, result_img, result_img_old, created_at
  ) values (
    p_user_id, p_season, p_model_id, p_batch_key, v_expected_op, v_digest, v_new_img, v_new_old, v_now
  );

  if p_kind = 'permit' then
    return jsonb_build_object(
      'ok', true,
      'replayed', false,
      'img', coalesce(v_cur_data -> 'img', 'null'::jsonb),
      'permitImg', v_new_img,
      'imgOld', v_new_old
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'replayed', false,
    'img', v_new_img,
    'permitImg', coalesce(v_cur_data -> 'permitImg', 'null'::jsonb),
    'imgOld', v_new_old
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_date_in_scope(p_d text, p_mode text, p_year integer, p_from text, p_to text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when p_mode = 'season' and p_year is null then true
    when coalesce(p_d, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then false
    when p_mode in ('year', 'season') then left(p_d, 4) = p_year::text
    when p_mode = 'range' then left(p_d, 10) >= p_from and left(p_d, 10) <= p_to
    else false
  end
$function$;

CREATE OR REPLACE FUNCTION public.silio_download_token_consume(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare out_row jsonb;
begin
  perform public.silio_require_service_role();
  if coalesce(btrim(p_token_hash), '') = '' then return null; end if;
  update public.drive_download_tokens
     set used_at = now()
   where token_hash = p_token_hash
     and used_at is null
     and expires_at > now()
   returning jsonb_build_object(
     'driveFileId', drive_file_id,
     'fileName',    file_name,
     'mimeType',    mime_type,
     'fileSize',    file_size,
     'createdBy',   created_by,
     'expiresAt',   expires_at
   ) into out_row;
  return out_row;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_download_token_create(p_token_hash text, p_drive_file_id text, p_file_name text, p_mime_type text DEFAULT 'application/zip'::text, p_file_size bigint DEFAULT NULL::bigint, p_created_by uuid DEFAULT NULL::uuid, p_ttl_seconds integer DEFAULT 120)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ttl int := greatest(10, least(coalesce(p_ttl_seconds, 120), 900));
  v_exp timestamptz := now() + make_interval(secs => v_ttl);
begin
  perform public.silio_require_service_role();
  if coalesce(btrim(p_token_hash), '') = ''
     or coalesce(btrim(p_drive_file_id), '') = ''
     or coalesce(btrim(p_file_name), '') = '' then
    raise exception 'invalid_argument';
  end if;
  delete from public.drive_download_tokens
   where expires_at <= now() or used_at is not null;
  insert into public.drive_download_tokens (token_hash, drive_file_id, file_name, mime_type, file_size, created_by, expires_at)
  values (p_token_hash, p_drive_file_id, p_file_name, coalesce(nullif(btrim(p_mime_type), ''), 'application/zip'), p_file_size, p_created_by, v_exp)
  on conflict (token_hash) do update
    set drive_file_id = excluded.drive_file_id,
        file_name = excluded.file_name,
        mime_type = excluded.mime_type,
        file_size = excluded.file_size,
        created_by = excluded.created_by,
        expires_at = excluded.expires_at,
        used_at = null;
  return jsonb_build_object('fileName', p_file_name, 'expiresAt', v_exp);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_drive_job_patch_fenced(p_job_id uuid, p_lock_token text, p_expected_version bigint, p_patch jsonb, p_delete_state boolean DEFAULT false, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_patch jsonb := coalesce(p_patch, '{}'::jsonb);
  v_upd uuid;
begin
  perform public.silio_require_service_role();
  if jsonb_typeof(v_patch) <> 'object' then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  perform public.silio_assert_job_lock_fenced(p_job_id, p_lock_token, p_expected_version, v_now);

  update public.drive_jobs
     set status      = case when v_patch ? 'status'      and jsonb_typeof(v_patch -> 'status') = 'string' then v_patch ->> 'status' else status end,
         error       = case when v_patch ? 'error'       then v_patch ->> 'error' else error end,
         files_done  = case when v_patch ? 'files_done'  and jsonb_typeof(v_patch -> 'files_done') = 'number' then (v_patch ->> 'files_done')::int else files_done end,
         files_total = case when v_patch ? 'files_total' and jsonb_typeof(v_patch -> 'files_total') = 'number' then (v_patch ->> 'files_total')::int else files_total end,
         bytes_done  = case when v_patch ? 'bytes_done'  and jsonb_typeof(v_patch -> 'bytes_done') = 'number' then (v_patch ->> 'bytes_done')::bigint else bytes_done end,
         bytes_total = case when v_patch ? 'bytes_total' and jsonb_typeof(v_patch -> 'bytes_total') = 'number' then (v_patch ->> 'bytes_total')::bigint else bytes_total end,
         finished_at = case when v_patch ? 'finished_at' then (v_patch ->> 'finished_at')::timestamptz else finished_at end,
         meta        = case when v_patch ? 'meta'        and jsonb_typeof(v_patch -> 'meta') = 'object' then v_patch -> 'meta' else meta end
   where id = p_job_id
  returning id into v_upd;

  if v_upd is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  if coalesce(p_delete_state, false) then
    delete from public.drive_zip_state
     where job_id = p_job_id
       and (p_expected_version is null or step_version = p_expected_version);
  end if;

  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_drive_prune(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb := '{}'::jsonb; n bigint;
        ms_from bigint := (extract(epoch from p_from) * 1000)::bigint;
        ms_to   bigint := (extract(epoch from (p_to + 1)) * 1000 - 1)::bigint;
begin
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'bad_range: نطاق التاريخ غير صالح';
  end if;

  delete from public.log
   where data->>'d' ~ '^\d{4}-\d{2}-\d{2}$' and (data->>'d')::date between p_from and p_to;
  get diagnostics n = row_count; r := r || jsonb_build_object('log', n);

  delete from public.plog where ts between ms_from and ms_to;
  get diagnostics n = row_count; r := r || jsonb_build_object('plog', n);

  delete from public.logins where ts between ms_from and ms_to;
  get diagnostics n = row_count; r := r || jsonb_build_object('logins', n);

  delete from public.operations_pulls
   where doc_date ~ '^\d{4}/\d{2}/\d{2}$'
     and to_date(doc_date, 'YYYY/MM/DD') between p_from and p_to;
  get diagnostics n = row_count; r := r || jsonb_build_object('operations_pulls', n);

  delete from public.operations_batches
   where posted_at is not null and posted_at::date between p_from and p_to;
  get diagnostics n = row_count; r := r || jsonb_build_object('operations_batches', n);

  delete from public.operations_packing_cards
   where created_at::date between p_from and p_to;
  get diagnostics n = row_count; r := r || jsonb_build_object('operations_packing_cards', n);

  delete from public.vision_scan_logs
   where created_at::date between p_from and p_to;
  get diagnostics n = row_count; r := r || jsonb_build_object('vision_scan_logs', n);

  return r;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_drive_prune_plan(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb := '{}'::jsonb; n bigint;
        ms_from bigint := (extract(epoch from p_from) * 1000)::bigint;
        ms_to   bigint := (extract(epoch from (p_to + 1)) * 1000 - 1)::bigint;
begin
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'bad_range: نطاق التاريخ غير صالح';
  end if;

  select count(*) into n from public.log
   where data->>'d' ~ '^\d{4}-\d{2}-\d{2}$' and (data->>'d')::date between p_from and p_to;
  r := r || jsonb_build_object('log', n);

  select count(*) into n from public.plog where ts between ms_from and ms_to;
  r := r || jsonb_build_object('plog', n);

  select count(*) into n from public.logins where ts between ms_from and ms_to;
  r := r || jsonb_build_object('logins', n);

  select count(*) into n from public.operations_pulls
   where doc_date ~ '^\d{4}/\d{2}/\d{2}$'
     and to_date(doc_date, 'YYYY/MM/DD') between p_from and p_to;
  r := r || jsonb_build_object('operations_pulls', n);

  select count(*) into n from public.operations_batches
   where posted_at is not null and posted_at::date between p_from and p_to;
  r := r || jsonb_build_object('operations_batches', n);

  select count(*) into n from public.operations_packing_cards
   where created_at::date between p_from and p_to;
  r := r || jsonb_build_object('operations_packing_cards', n);

  select count(*) into n from public.vision_scan_logs
   where created_at::date between p_from and p_to;
  r := r || jsonb_build_object('vision_scan_logs', n);

  return r;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_drive_restore(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  allowed    text[] := public.silio_drive_tables();
  pending    text[];
  ordered    text[] := '{}';
  t          text;
  n          bigint;
  total      bigint;
  added      bigint;
  skipped    bigint;
  failed     bigint;
  first_err  text;
  tables_rep jsonb := '{}'::jsonb;
  bad_table  text;
  bad_reason text;
  guard      int := 0;
  i          int;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'bad_payload: المتوقع كائن JSON يحوي الجداول';
  end if;

  -- 1-أ) التحقق من الأسماء والأنواع
  for t in select jsonb_object_keys(p_payload) loop
    if not (t = any(allowed)) then
      raise exception 'table_not_allowed: %', t;
    end if;
    if jsonb_typeof(p_payload -> t) <> 'array' then
      raise exception 'bad_payload: % ليس مصفوفة', t;
    end if;
  end loop;

  -- 1-ب) ترتيب الجداول: الآباء قبل الأبناء حسب مفاتيح الربط الفعلية
  pending := array(select jsonb_object_keys(p_payload));
  while coalesce(array_length(pending, 1), 0) > 0 and guard < 100 loop
    guard := guard + 1;
    for t in select unnest(pending) loop
      select count(*) into n
        from pg_constraint c
        join pg_class cc on cc.oid = c.conrelid
        join pg_namespace cn on cn.oid = cc.relnamespace
        join pg_class rc on rc.oid = c.confrelid
        join pg_namespace rn on rn.oid = rc.relnamespace
       where c.contype = 'f'
         and cn.nspname = 'public' and rn.nspname = 'public'
         and cc.relname = t
         and rc.relname <> t
         and rc.relname = any(pending);
      if n = 0 and not (t = any(ordered)) then
        ordered := ordered || t;
      end if;
    end loop;
    pending := array(select x from unnest(pending) x where not (x = any(ordered)));
  end loop;
  if coalesce(array_length(pending, 1), 0) > 0 then
    ordered := ordered || pending;   -- حلقة مرجعية: تُجرَّب في الآخر
  end if;

  -- 1-ج) الدمج: إدراج الناقص فقط، وتخطّي الموجود (الصف الحالي يفوز)
  foreach t in array ordered loop
    total := jsonb_array_length(p_payload -> t);
    added := 0; skipped := 0; failed := 0; first_err := null;

    if total > 0 then
      begin
        -- تعطيل مشغّلات المستخدم فقط (تبقى مفاتيح الربط مفعّلة)
        execute format('alter table public.%I disable trigger user', t);
        execute format(
          'insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1) on conflict do nothing',
          t, t
        ) using (p_payload -> t);
        get diagnostics added = row_count;
        skipped := total - added;
        execute format('alter table public.%I enable trigger user', t);
      exception when others then
        -- فشل الدفعة: نعيدها صفاً صفاً لتحديد الفاشل بالضبط
        added := 0; skipped := 0; failed := 0; first_err := null;
        begin
          execute format('alter table public.%I disable trigger user', t);
        exception when others then null;
        end;
        for i in 0 .. total - 1 loop
          begin
            execute format(
              'insert into public.%I select * from jsonb_populate_record(null::public.%I, $1) on conflict do nothing',
              t, t
            ) using (p_payload -> t -> i);
            get diagnostics n = row_count;
            if n = 1 then added := added + 1; else skipped := skipped + 1; end if;
          exception when others then
            failed := failed + 1;
            if first_err is null then first_err := sqlerrm; end if;
          end;
        end loop;
        begin
          execute format('alter table public.%I enable trigger user', t);
        exception when others then null;
        end;
      end;
    end if;

    tables_rep := tables_rep || jsonb_build_object(t, jsonb_build_object(
      'added', added, 'skipped', skipped, 'failed', failed, 'total', total, 'error', first_err
    ));

    if failed > 0 and bad_table is null then
      bad_table := t;
      bad_reason := first_err;
    end if;
  end loop;

  -- 1-د) أي صف فشل ⇒ لا يُطبَّق شيء، ويُسمّى الجدول والسبب
  if bad_table is not null then
    raise exception '%', jsonb_build_object(
      'silio_error', 'merge_blocked',
      'table', bad_table,
      'reason', bad_reason,
      'report', tables_rep
    )::text;
  end if;

  return jsonb_build_object('mode', 'merge', 'tables', tables_rep);
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_drive_schema()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(string_agg(ddl, E'\n\n' order by tbl), '')
  from (
    select c.relname as tbl,
           format('create table public.%I (%s);', c.relname,
             (select string_agg(format('%I %s%s', a.attname,
                       format_type(a.atttypid, a.atttypmod),
                       case when a.attnotnull then ' not null' else '' end), ', ' order by a.attnum)
                from pg_attribute a
               where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)) as ddl
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
  ) s;
$function$;

CREATE OR REPLACE FUNCTION public.silio_drive_tables()
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(array_agg(c.relname::text order by c.relname::text), '{}'::text[])
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r'
    and c.relname not in (
      'drive_connection', 'drive_jobs', 'drive_job_files',
      'drive_job_locks', 'drive_zip_state', 'drive_download_tokens'
    );
$function$;

CREATE OR REPLACE FUNCTION public.silio_eff_perms()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce((
    select coalesce(r.data->'perms', '{}'::jsonb) || coalesce(u.data->'perms', '{}'::jsonb)
    from public.users u
    left join public.roles r on r.id = u.data->>'tpl'
    where u.id = auth.uid() and not coalesce(u.off, false)
  ), '{}'::jsonb);
$function$;

CREATE OR REPLACE FUNCTION public.silio_handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.users (id, role, off, data)
  values (
    new.id,
    'v',
    false,
    jsonb_build_object('email', new.email)
  )
  on conflict (id) do nothing;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_in_year(d jsonb, y integer)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select (d->>'d') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' and left(d->>'d', 4) = y::text
$function$;

CREATE OR REPLACE FUNCTION public.silio_initialized()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.users where role = 'a')
$function$;

CREATE OR REPLACE FUNCTION public.silio_is_service_role()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    coalesce(
      nullif(current_setting('request.jwt.claim.role', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
    ) = 'service_role' and auth.uid() is null,
    false
  )
$function$;

CREATE OR REPLACE FUNCTION public.silio_is_super_admin(p_uid uuid DEFAULT auth.uid())
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1
    from public.users u
    where u.id = p_uid
      and u.role = 'a'
      and u.is_super_admin = true
      and not coalesce(u.off, false)
  );
$function$;

CREATE OR REPLACE FUNCTION public.silio_job_lock_acquire(p_job_id uuid, p_token text, p_ttl_ms integer DEFAULT 120000, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_exp timestamptz := v_now + (greatest(1000, coalesce(p_ttl_ms, 120000)) * interval '1 millisecond');
  v_got text;
begin
  perform public.silio_require_service_role();
  if p_job_id is null or nullif(trim(coalesce(p_token, '')), '') is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  insert into public.drive_job_locks (job_id, lock_token, acquired_at, expires_at)
  values (p_job_id, p_token, v_now, v_exp)
  on conflict (job_id) do update
    set lock_token = excluded.lock_token,
        acquired_at = excluded.acquired_at,
        expires_at = excluded.expires_at
    where public.drive_job_locks.expires_at <= v_now
       or public.drive_job_locks.lock_token = excluded.lock_token
  returning lock_token into v_got;

  return v_got is not null and v_got = p_token;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_job_lock_release(p_job_id uuid, p_token text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_del uuid;
begin
  perform public.silio_require_service_role();
  if p_job_id is null or nullif(trim(coalesce(p_token, '')), '') is null then
    return false;
  end if;

  delete from public.drive_job_locks
   where job_id = p_job_id
     and lock_token = p_token
  returning job_id into v_del;

  return v_del is not null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_list_orphan_image_candidates(p_grace_seconds integer DEFAULT 86400, p_limit integer DEFAULT 200, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(id uuid, storage_path text, status text, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_cutoff timestamptz := v_now - make_interval(secs => greatest(60, coalesce(p_grace_seconds, 86400)));
begin
  perform public.silio_require_service_role();
  return query
    select u.id, u.storage_path, u.status, u.updated_at
    from public.model_image_uploads u
    where u.status in ('uploading', 'uploaded', 'failed')
      and u.updated_at <= v_cutoff
      and not exists (
        select 1 from public.silio_model_image_paths_in_use(array[u.storage_path], p_grace_seconds, v_now) iu
        where iu.storage_path = u.storage_path
      )
    order by u.updated_at asc
    limit greatest(1, least(coalesce(p_limit, 200), 1000));
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_me_name()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(nullif(u.data->>'u', ''), (select email from auth.users where id = u.id), u.id::text)
  from public.users u where u.id = auth.uid()
$function$;

CREATE OR REPLACE FUNCTION public.silio_merge_img_old_12(p_cur_data jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  with items as (
    select val, ord::bigint
    from (
      select e.val, e.ord
      from jsonb_array_elements_text(
        case when jsonb_typeof(p_cur_data -> 'imgOld') = 'array' then p_cur_data -> 'imgOld' else '[]'::jsonb end
      ) with ordinality as e(val, ord)
      union all
      select x.val, (1000000 + x.ord)::bigint
      from (
        values
          (1, p_cur_data -> 'img' ->> 'top'),
          (2, p_cur_data -> 'img' ->> 'bottom'),
          (3, p_cur_data -> 'img' ->> 'main'),
          (4, p_cur_data -> 'img' ->> 'full')
      ) as x(ord, val)
    ) raw_items
    where nullif(btrim(coalesce(val, '')), '') is not null
  ),
  dedup as (
    select val, min(ord) as first_ord
    from items
    group by val
  ),
  tail12 as (
    select val, first_ord
    from dedup
    order by first_ord desc
    limit 12
  )
  select coalesce(jsonb_agg(val order by first_ord asc), '[]'::jsonb)
  from tail12;
$function$;

CREATE OR REPLACE FUNCTION public.silio_merge_missing_settings(p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  ins int := 0; mrg int := 0; same int := 0;
  r record; cur jsonb; merged jsonb; kv record; tk record;
  v_types jsonb; v_imgs jsonb; v_prod jsonb; v_tgt jsonb;
begin
  perform public.silio_require_service_role();
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'invalid_argument'; end if;
  for r in select x->>'season' as season, x->>'id' as id, x->'data' as data from jsonb_array_elements(p_rows) x loop
    if r.season not in ('summer', 'winter') or r.id is null or r.data is null or jsonb_typeof(r.data) <> 'object' then
      raise exception 'invalid_row';
    end if;
    select data into cur from public.settings where season = r.season and id = r.id;
    if cur is null then
      insert into public.settings (season, id, data) values (r.season, r.id, r.data);
      ins := ins + 1;
    else
      merged := cur;
      for kv in select key, value from jsonb_each(r.data) loop
        if kv.key = 'types' and jsonb_typeof(kv.value) = 'array' then
          if jsonb_typeof(merged->'types') <> 'array' then
            merged := jsonb_set(merged, '{types}', kv.value, true);
          else
            -- الحفاظ على الترتيب: الموجود أولاً ثم العناصر الجديدة فقط دون تكرار
            select coalesce((
              select jsonb_agg(item order by grp, ord) from (
                select e.value as item, 0 as grp, e.ordinality as ord
                  from jsonb_array_elements(merged->'types') with ordinality e
                union all
                select b.value as item, 1 as grp, b.ordinality as ord
                  from jsonb_array_elements(kv.value) with ordinality b
                 where not exists (select 1 from jsonb_array_elements(merged->'types') e where e.value = b.value)
                   and not exists (select 1 from jsonb_array_elements(kv.value) with ordinality b2 where b2.ordinality < b.ordinality and b2.value = b.value)
              ) s
            ), '[]'::jsonb) into v_types;
            merged := jsonb_set(merged, '{types}', v_types, true);
          end if;
        elsif kv.key = 'imgs' and jsonb_typeof(kv.value) = 'object' then
          if jsonb_typeof(merged->'imgs') <> 'object' then
            merged := jsonb_set(merged, '{imgs}', kv.value, true);
          else
            v_imgs := merged->'imgs';
            for tk in select key, value from jsonb_each(kv.value) loop
              if coalesce(nullif(btrim(v_imgs->>tk.key), ''), '') = ''
                 and coalesce(nullif(btrim(tk.value #>> '{}'), ''), '') <> '' then
                v_imgs := jsonb_set(v_imgs, array[tk.key], tk.value, true);
              end if;
            end loop;
            merged := jsonb_set(merged, '{imgs}', v_imgs, true);
          end if;
        elsif kv.key = 'prod' and jsonb_typeof(kv.value) = 'object' then
          if jsonb_typeof(merged->'prod') <> 'object' then
            merged := jsonb_set(merged, '{prod}', kv.value, true);
          else
            v_prod := merged->'prod';
            for tk in select key, value from jsonb_each(kv.value) loop
              if tk.key = 'targets' and jsonb_typeof(tk.value) = 'object' and jsonb_typeof(v_prod->'targets') = 'object' then
                v_tgt := v_prod->'targets';
                v_tgt := tk.value || v_tgt;   -- الموجود في v_tgt يغلب أي قيمة قديمة، والمفقود يُضاف
                v_prod := jsonb_set(v_prod, '{targets}', v_tgt, true);
              elsif not jsonb_exists(v_prod, tk.key) or v_prod->tk.key is null then
                v_prod := jsonb_set(v_prod, array[tk.key], tk.value, true);
              end if;
            end loop;
            merged := jsonb_set(merged, '{prod}', v_prod, true);
          end if;
        elsif not jsonb_exists(merged, kv.key) or merged->kv.key is null then
          merged := jsonb_set(merged, array[kv.key], kv.value, true);
        end if;
      end loop;
      if merged is distinct from cur then
        update public.settings set data = merged where season = r.season and id = r.id;
        mrg := mrg + 1;
      else
        same := same + 1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('tbl', 'settings', 'inserted', ins, 'merged', mrg, 'unchanged', same);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_merge_missing_settings_fenced(p_job_id uuid, p_lock_token text, p_expected_version bigint, p_rows jsonb, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
begin
  perform public.silio_require_service_role();
  perform public.silio_assert_job_lock_fenced(p_job_id, p_lock_token, p_expected_version, v_now);
  return public.silio_merge_missing_settings(p_rows);
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_model_cycle_in_scope(d jsonb, p_mode text, p_year integer, p_from text, p_to text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when p_mode = 'season' and p_year is null then true
    else coalesce((
      select bool_or(
        case
          when p_mode in ('year', 'season') then
            left(coalesce(c->>'start', ''), 4) = p_year::text
            or left(coalesce(c->>'end', ''), 4) = p_year::text
            or (
              coalesce(c->>'start', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
              and coalesce(c->>'end', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
              and left(c->>'start', 10) <= p_year::text || '-12-31'
              and left(c->>'end', 10) >= p_year::text || '-01-01'
            )
          when p_mode = 'range' then
            (
              coalesce(c->>'start', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
              and coalesce(c->>'end', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
              and left(c->>'start', 10) <= p_to
              and left(c->>'end', 10) >= p_from
            )
            or (
              coalesce(c->>'start', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
              and coalesce(c->>'end', '') = ''
              and left(c->>'start', 10) >= p_from
              and left(c->>'start', 10) <= p_to
            )
            or (
              coalesce(c->>'start', '') = ''
              and coalesce(c->>'end', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
              and left(c->>'end', 10) >= p_from
              and left(c->>'end', 10) <= p_to
            )
          else false
        end
      )
      from jsonb_array_elements(case when jsonb_typeof(d->'cycles') = 'array' then d->'cycles' else '[]'::jsonb end) c
    ), false)
  end
$function$;

CREATE OR REPLACE FUNCTION public.silio_model_cycle_in_year(d jsonb, y integer)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select coalesce((
    select bool_or(left(coalesce(c->>'start', ''), 4) = y::text or left(coalesce(c->>'end', ''), 4) = y::text)
    from jsonb_array_elements(case when jsonb_typeof(d->'cycles') = 'array' then d->'cycles' else '[]'::jsonb end) c
  ), false)
$function$;

CREATE OR REPLACE FUNCTION public.silio_model_image_links_get(p_logical_paths text[])
 RETURNS TABLE(logical_path text, physical_path text, source text, sha256 text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.silio_require_service_role();
  return query
    select l.logical_path, l.physical_path, l.source, l.sha256
      from public.model_image_links l
     where l.logical_path = any(coalesce(p_logical_paths, '{}'::text[]));
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_model_image_paths_in_use(p_paths text[], p_grace_seconds integer DEFAULT 86400, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(storage_path text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_cutoff timestamptz := v_now - make_interval(secs => greatest(60, coalesce(p_grace_seconds, 86400)));
begin
  perform public.silio_require_service_role();
  return query
    with cand as (
      select distinct x as p
      from unnest(coalesce(p_paths, '{}'::text[])) x
      where nullif(btrim(coalesce(x, '')), '') is not null
    ),
    refs as (
      select m.data -> 'img' ->> k as p
      from public.models m
      cross join (values ('full'), ('top'), ('bottom'), ('main')) as s(k)
      where (m.data -> 'img' ->> k) is not null
      union
      select m.data -> 'permitImg' ->> 'main' as p
      from public.models m
      where (m.data -> 'permitImg' ->> 'main') is not null
      union
      select e.val as p
      from public.models m,
           jsonb_array_elements_text(
             case when jsonb_typeof(m.data -> 'imgOld') = 'array' then m.data -> 'imgOld' else '[]'::jsonb end
           ) e(val)
      union
      select ar.data -> 'img' ->> k as p
      from public.archive_rows ar
      cross join (values ('full'), ('top'), ('bottom'), ('main')) as s(k)
      where ar.tbl = 'models' and (ar.data -> 'img' ->> k) is not null
      union
      select ar.data -> 'permitImg' ->> 'main' as p
      from public.archive_rows ar
      where ar.tbl = 'models' and (ar.data -> 'permitImg' ->> 'main') is not null
      union
      select e.val as p
      from public.archive_rows ar,
           jsonb_array_elements_text(
             case when jsonb_typeof(ar.data -> 'imgOld') = 'array' then ar.data -> 'imgOld' else '[]'::jsonb end
           ) e(val)
      where ar.tbl = 'models'
      union
      select l.logical_path as p from public.model_image_links l
      union
      select l.physical_path as p from public.model_image_links l
      union
      select u.storage_path as p
      from public.model_image_uploads u
      where u.status = 'committed'
         or (u.status in ('uploading', 'uploaded') and u.updated_at > v_cutoff)
    )
    select c.p as storage_path
    from cand c
    where exists (select 1 from refs r where r.p = c.p)
       or (
         c.p like '\_restore\_blobs/%' escape '\'
         and (
           exists (
             select 1 from public.drive_job_locks dl
             where split_part(c.p, '/', 2) = dl.job_id::text
               and split_part(c.p, '/', 3) = dl.lock_token
               and dl.expires_at > v_now
           )
           or exists (
             select 1 from public.drive_jobs dj
             where split_part(c.p, '/', 2) = dj.id::text
               and dj.kind = 'restore'
               and dj.status in ('pending', 'running')
               and coalesce(dj.started_at, dj.created_at) > v_cutoff
           )
         )
       );
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_model_image_permissions(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_u public.users;
  v_r public.roles;
  v_tpl_id text;
  v_perms jsonb := '{}'::jsonb;
  v_acts jsonb := '{}'::jsonb;
  v_short_lvl text;
  v_done_lvl text;
  v_arch_lvl text;
  v_act_short_edit boolean := null;
  v_db_can_write boolean := false;
  v_ui_can_edit boolean := false;
begin
  perform public.silio_require_service_role();

  if p_user_id is null then
    return jsonb_build_object(
      'active', false, 'role', null,
      'can_short', false, 'can_done', false, 'can_arch', false, 'can_edit_short', false
    );
  end if;

  select * into v_u from public.users where id = p_user_id and not off;
  if not found then
    return jsonb_build_object(
      'active', false, 'role', null,
      'can_short', false, 'can_done', false, 'can_arch', false, 'can_edit_short', false
    );
  end if;

  if v_u.role = 'a' then
    return jsonb_build_object(
      'active', true, 'role', 'a',
      'can_short', true, 'can_done', true, 'can_arch', true, 'can_edit_short', true
    );
  end if;

  v_tpl_id := nullif(btrim(coalesce(v_u.data ->> 'tpl', '')), '');
  if v_tpl_id is not null then
    select * into v_r from public.roles where id = v_tpl_id;
    if found and jsonb_typeof(v_r.data) = 'object' then
      if jsonb_typeof(v_r.data -> 'perms') = 'object' then
        v_perms := v_r.data -> 'perms';
      end if;
      if jsonb_typeof(v_r.data -> 'acts') = 'object' then
        v_acts := v_r.data -> 'acts';
      end if;
    end if;
  end if;

  if jsonb_typeof(v_u.data -> 'perms') = 'object' then
    v_perms := v_perms || (v_u.data -> 'perms');
  end if;
  if jsonb_typeof(v_u.data -> 'acts') = 'object' then
    v_acts := v_acts || (v_u.data -> 'acts');
  end if;

  v_short_lvl := case
    when (v_perms ->> 'short') in ('n', 'v', 'e') then v_perms ->> 'short'
    when v_u.role = 'e' then 'e'
    else 'v'
  end;
  v_done_lvl := case
    when (v_perms ->> 'done') in ('n', 'v', 'e') then v_perms ->> 'done'
    when v_u.role = 'e' then 'e'
    else 'v'
  end;
  v_arch_lvl := case
    when (v_perms ->> 'arch') in ('v', 'e') then 'v'
    else 'n'
  end;

  if (v_acts ? 'short.edit') and jsonb_typeof(v_acts -> 'short.edit') = 'boolean' then
    v_act_short_edit := (v_acts ->> 'short.edit')::boolean;
  end if;

  v_db_can_write := coalesce(v_act_short_edit, v_u.role = 'e');
  v_ui_can_edit := (v_short_lvl <> 'n') and coalesce(v_act_short_edit, v_short_lvl = 'e');

  return jsonb_build_object(
    'active', true,
    'role', v_u.role,
    'can_short', v_short_lvl <> 'n',
    'can_done', v_done_lvl <> 'n',
    'can_arch', v_arch_lvl <> 'n',
    'can_edit_short', (v_db_can_write and v_ui_can_edit)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_nm(t text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select lower(btrim(regexp_replace(coalesce(t, ''), ' {2,}', ' ', 'g')))
$function$;

CREATE OR REPLACE FUNCTION public.silio_num(t text)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case when t ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then t::numeric else null end
$function$;

CREATE OR REPLACE FUNCTION public.silio_oauth_nonce_consume(p_n text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare out_data jsonb;
begin
  perform public.silio_require_service_role();
  if coalesce(btrim(p_n), '') = '' then return null; end if;
  delete from public.archive_kv
   where key = 'oauth.nonce.' || p_n
   returning data into out_data;
  return out_data;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_oauth_nonce_save(p_n text, p_data jsonb, p_now bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.silio_require_service_role();
  if coalesce(btrim(p_n), '') = '' or p_data is null or jsonb_typeof(p_data) <> 'object' then
    raise exception 'invalid_argument';
  end if;
  delete from public.archive_kv
   where key like 'oauth.nonce.%'
     and coalesce(public.silio_num(data->>'exp'), 0) <= coalesce(p_now, 0);
  insert into public.archive_kv (key, data)
  values ('oauth.nonce.' || p_n, p_data)
  on conflict (key) do update set data = excluded.data;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_protect_cycles()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o jsonb := old.data->'cycles'; n jsonb := new.data->'cycles'; i int;
begin
  if auth.uid() is null then return new; end if;                       -- تشغيل من لوحة SQL / صيانة: لا قيود
  if public.silio_role() = 'a' then return new; end if;                -- المدير يستطيع التصحيح عند الضرورة
  if jsonb_typeof(o) = 'array' and jsonb_array_length(o) > 0 then
    if jsonb_typeof(n) is distinct from 'array' or jsonb_array_length(n) < jsonb_array_length(o) then
      raise exception 'cycles_protected' using errcode = '42501';
    end if;
    for i in 0 .. jsonb_array_length(o) - 1 loop
      if (o->i->>'start') is not null and (n->i->>'start') is distinct from (o->i->>'start') then
        raise exception 'cycles_protected' using errcode = '42501';
      end if;
      if (o->i->>'end') is not null and (n->i->>'end') is distinct from (o->i->>'end') then
        raise exception 'cycles_protected' using errcode = '42501';
      end if;
    end loop;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_protect_model_images()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  );
  v_is_svc boolean := current_user not in ('anon', 'authenticated')
                   and auth.uid() is null
                   and (
                     current_user = 'service_role'
                     or v_jwt_role = 'service_role'
                   );
  v_is_maint boolean := current_user not in ('anon', 'authenticated')
                     and coalesce(v_jwt_role, '') = ''
                     and auth.uid() is null;
  v_old_img jsonb;
  v_new_img jsonb;
  v_old_permit jsonb;
  v_new_permit jsonb;
  v_old_old jsonb;
  v_new_old jsonb;
begin
  if v_is_svc or v_is_maint then
    return new;
  end if;

  v_new_img := coalesce(new.data -> 'img', 'null'::jsonb);
  v_new_permit := coalesce(new.data -> 'permitImg', 'null'::jsonb);
  v_new_old := coalesce(nullif(new.data -> 'imgOld', 'null'::jsonb), '[]'::jsonb);

  if tg_op = 'INSERT' then
    if v_new_img <> 'null'::jsonb or v_new_permit <> 'null'::jsonb or v_new_old <> '[]'::jsonb then
      raise exception 'model_images_protected' using errcode = '42501';
    end if;
    return new;
  end if;

  v_old_img := coalesce(old.data -> 'img', 'null'::jsonb);
  v_old_permit := coalesce(old.data -> 'permitImg', 'null'::jsonb);
  v_old_old := coalesce(nullif(old.data -> 'imgOld', 'null'::jsonb), '[]'::jsonb);

  if v_new_img is distinct from v_old_img
     or v_new_permit is distinct from v_old_permit
     or v_new_old is distinct from v_old_old then
    raise exception 'model_images_protected' using errcode = '42501';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_protect_super_admin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_actor    uuid := auth.uid();
  v_is_sa    boolean := false;
  v_other_sa integer := 0;
  v_before   jsonb;
  v_after    jsonb;
  v_event    text;
begin
  if v_actor is not null then
    v_is_sa := public.silio_is_super_admin(v_actor);
  end if;

  -- أ) حماية مطلقة لآخر مدير عام نشط (تنطبق حتى على المدير العام نفسه أو service_role)
  if coalesce(OLD.is_super_admin, false) = true
     and OLD.role = 'a'
     and not coalesce(OLD.off, false) then
    if TG_OP = 'DELETE'
       or coalesce(NEW.is_super_admin, false) = false
       or NEW.role <> 'a'
       or coalesce(NEW.off, false) = true then
      select count(*) into v_other_sa
      from public.users
      where id <> OLD.id
        and role = 'a'
        and is_super_admin = true
        and not coalesce(off, false);

      if v_other_sa = 0 then
        raise exception 'super_admin_last_protected: لا يمكن حذف أو تعطيل أو خفض صلاحية آخر مدير عام نشط في النظام.';
      end if;
    end if;
  end if;

  -- ب) قواعد الجلسات المصادَق عليها (authenticated)
  if v_actor is not null then
    -- منع المدير من حذف نفسه
    if TG_OP = 'DELETE' and OLD.id = v_actor then
      raise exception 'cannot_delete_self: لا يُسمح للمدير بحذف حسابه الشخصي.';
    end if;

    -- منع أي مستخدم أو مدير آخر من حذف المدير العام أو تعديل صلاحياته أو تعطيله
    if coalesce(OLD.is_super_admin, false) = true and v_actor <> OLD.id then
      if TG_OP = 'DELETE'
         or NEW.role is distinct from OLD.role
         or NEW.is_super_admin is distinct from OLD.is_super_admin
         or NEW.off is distinct from OLD.off
         or NEW.data is distinct from OLD.data then
        raise exception 'super_admin_protected: لا يمكن لأي مدير آخر حذف المدير العام أو سحب أو تعديل صلاحياته.';
      end if;
    end if;

    -- قصر إدارة صلاحيات المديرين (role = 'a') وحذف حساباتهم وتعيين is_super_admin على المدير العام فقط
    if not v_is_sa then
      if TG_OP = 'DELETE' and OLD.role = 'a' then
        raise exception 'super_admin_required: المدير العام وحده يملك صلاحية حذف حسابات المديرين.';
      end if;

      if TG_OP = 'UPDATE' and (
           OLD.role = 'a'
           or NEW.role = 'a'
           or NEW.is_super_admin is distinct from OLD.is_super_admin
         ) then
        raise exception 'super_admin_required: المدير العام وحده يملك صلاحية إدارة صلاحيات المديرين أو ترقية حساب لمدير.';
      end if;
    end if;
  end if;

  -- ج) تسجيل تلقائي في سجل التدقيق Append-Only عند الحذف أو تغيير الدور/الصلاحيات/التعطيل
  if TG_OP = 'DELETE' then
    v_before := jsonb_build_object(
      'role', OLD.role,
      'is_super_admin', OLD.is_super_admin,
      'off', OLD.off,
      'u', OLD.data->>'u',
      'perms', OLD.data->'perms',
      'acts', OLD.data->'acts',
      'tpl', OLD.data->>'tpl'
    );
    insert into public.admin_audit_logs (event_type, actor_uid, target_uid, before_state, after_state, details)
    values ('user_deleted', v_actor, OLD.id, v_before, null, jsonb_build_object('source', 'trg_silio_protect_super_admin'));
    return OLD;
  end if;

  if TG_OP = 'UPDATE' and (
       NEW.role is distinct from OLD.role
       or NEW.is_super_admin is distinct from OLD.is_super_admin
       or NEW.off is distinct from OLD.off
       or (NEW.data->'perms') is distinct from (OLD.data->'perms')
       or (NEW.data->'acts') is distinct from (OLD.data->'acts')
       or (NEW.data->>'tpl') is distinct from (OLD.data->>'tpl')
     ) then
    v_event := case
      when NEW.is_super_admin is distinct from OLD.is_super_admin then 'super_admin_changed'
      when NEW.role is distinct from OLD.role then 'role_changed'
      when NEW.off is distinct from OLD.off then 'account_status_changed'
      else 'permissions_changed'
    end;
    v_before := jsonb_build_object(
      'role', OLD.role, 'is_super_admin', OLD.is_super_admin, 'off', OLD.off,
      'perms', OLD.data->'perms', 'acts', OLD.data->'acts', 'tpl', OLD.data->>'tpl'
    );
    v_after := jsonb_build_object(
      'role', NEW.role, 'is_super_admin', NEW.is_super_admin, 'off', NEW.off,
      'perms', NEW.data->'perms', 'acts', NEW.data->'acts', 'tpl', NEW.data->>'tpl'
    );
    insert into public.admin_audit_logs (event_type, actor_uid, target_uid, before_state, after_state, details)
    values (v_event, v_actor, NEW.id, v_before, v_after, jsonb_build_object('source', 'trg_silio_protect_super_admin'));
  end if;

  return NEW;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_remove_model_images(p_user_id uuid, p_season text, p_model_id text, p_batch_key text, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone, p_target text DEFAULT 'img'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_target text := coalesce(nullif(btrim(p_target), ''), 'img');
  v_expected_op text;
  v_perm jsonb;
  v_cur_data jsonb;
  v_prev_op record;
  v_new_old jsonb;
  v_merged jsonb;
begin
  perform public.silio_require_service_role();

  v_perm := public.silio_model_image_permissions(p_user_id);
  if not coalesce((v_perm ->> 'active')::boolean, false) or not coalesce((v_perm ->> 'can_edit_short')::boolean, false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_season not in ('summer', 'winter')
     or nullif(btrim(coalesce(p_model_id, '')), '') is null
     or nullif(btrim(coalesce(p_batch_key, '')), '') is null
     or v_target not in ('img', 'permit') then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  v_expected_op := case when v_target = 'permit' then 'remove_permit' else 'remove' end;

  select data into v_cur_data
    from public.models
   where season = p_season and id = p_model_id
     for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select op_kind, paths_digest, result_img, result_img_old
    into v_prev_op
    from public.model_image_commit_ops
   where user_id = p_user_id
     and season = p_season
     and model_id = p_model_id
     and batch_key = p_batch_key
     for update;

  if found then
    if v_prev_op.op_kind <> v_expected_op then
      raise exception 'idempotency_conflict' using errcode = '23505';
    end if;
    if v_target = 'permit' then
      return jsonb_build_object(
        'ok', true,
        'replayed', true,
        'img', coalesce(v_cur_data -> 'img', 'null'::jsonb),
        'permitImg', v_prev_op.result_img,
        'imgOld', v_prev_op.result_img_old
      );
    end if;
    return jsonb_build_object(
      'ok', true,
      'replayed', true,
      'img', v_prev_op.result_img,
      'permitImg', coalesce(v_cur_data -> 'permitImg', 'null'::jsonb),
      'imgOld', v_prev_op.result_img_old
    );
  end if;

  if v_target = 'permit' then
    v_new_old := public.silio_merge_img_old_12(
      jsonb_build_object(
        'img', jsonb_build_object('main', v_cur_data -> 'permitImg' ->> 'main'),
        'imgOld', coalesce(v_cur_data -> 'imgOld', '[]'::jsonb)
      )
    );
    v_merged := jsonb_set(
      jsonb_set(coalesce(v_cur_data, '{}'::jsonb), '{permitImg}', 'null'::jsonb, true),
      '{imgOld}',
      v_new_old,
      true
    );
  else
    v_new_old := public.silio_merge_img_old_12(coalesce(v_cur_data, '{}'::jsonb));
    v_merged := jsonb_set(
      jsonb_set(coalesce(v_cur_data, '{}'::jsonb), '{img}', 'null'::jsonb, true),
      '{imgOld}',
      v_new_old,
      true
    );
  end if;

  update public.models
     set data = v_merged
   where season = p_season and id = p_model_id;

  insert into public.model_image_commit_ops (
    user_id, season, model_id, batch_key, op_kind, paths_digest, result_img, result_img_old, created_at
  ) values (
    p_user_id, p_season, p_model_id, p_batch_key, v_expected_op, v_expected_op, 'null'::jsonb, v_new_old, v_now
  );

  if v_target = 'permit' then
    return jsonb_build_object(
      'ok', true,
      'replayed', false,
      'img', coalesce(v_cur_data -> 'img', 'null'::jsonb),
      'permitImg', null,
      'imgOld', v_new_old
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'replayed', false,
    'img', null,
    'permitImg', coalesce(v_cur_data -> 'permitImg', 'null'::jsonb),
    'imgOld', v_new_old
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_require_service_role()
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare jwt_role text;
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  );
  if jwt_role is distinct from 'service_role' or auth.uid() is not null then
    raise exception 'forbidden: service_role required' using errcode = '42501';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_resolve_authorized_image_paths(p_user_id uuid, p_paths text[], p_season text DEFAULT NULL::text, p_context text DEFAULT 'auto'::text)
 RETURNS TABLE(logical_path text, authorized boolean, reason text, physical_path text, linked boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_perm jsonb;
  v_can_short boolean;
  v_can_done boolean;
  v_can_arch boolean;
  v_can_edit_short boolean;
  v_ctx text := coalesce(nullif(btrim(p_context), ''), 'auto');
  v_p text;
  v_live_disp boolean;
  v_live_full boolean;
  v_arch_ok boolean;
  v_auth boolean;
  v_link_phys text;
begin
  perform public.silio_require_service_role();

  if v_ctx not in ('auto', 'live', 'arch') then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  if p_season is not null and p_season not in ('summer', 'winter') then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  v_perm := public.silio_model_image_permissions(p_user_id);
  if not coalesce((v_perm ->> 'active')::boolean, false) then
    for v_p in select distinct x from unnest(coalesce(p_paths, '{}'::text[])) x loop
      logical_path := v_p; authorized := false; reason := 'forbidden'; physical_path := null; linked := false;
      return next;
    end loop;
    return;
  end if;

  v_can_short := coalesce((v_perm ->> 'can_short')::boolean, false);
  v_can_done := coalesce((v_perm ->> 'can_done')::boolean, false);
  v_can_arch := coalesce((v_perm ->> 'can_arch')::boolean, false);
  v_can_edit_short := coalesce((v_perm ->> 'can_edit_short')::boolean, false);

  for v_p in select distinct x from unnest(coalesce(p_paths, '{}'::text[])) x loop
    logical_path := v_p;
    physical_path := null;
    linked := false;

    if v_p is null or btrim(v_p) = '' or length(v_p) > 300
       or left(v_p, 1) = '/' or right(v_p, 1) = '/'
       or position('..' in v_p) > 0 or position('//' in v_p) > 0 or position('\' in v_p) > 0
       or position('?' in v_p) > 0 or position('#' in v_p) > 0
       or v_p !~ '^[A-Za-z0-9_.\-/]+$' then
      authorized := false; reason := 'invalid_path';
      return next;
      continue;
    end if;

    if v_p like '\_staging/%' escape '\' or v_p like '\_restore\_blobs/%' escape '\' then
      authorized := false; reason := 'forbidden_prefix';
      return next;
      continue;
    end if;

    v_live_disp := false;
    v_live_full := false;
    v_arch_ok := false;

    if v_ctx in ('auto', 'live') and (v_can_short or v_can_done) then
      select exists (
        select 1 from public.models m
        where (p_season is null or m.season = p_season)
          and (
            m.data -> 'img' ->> 'top' = v_p
            or m.data -> 'img' ->> 'bottom' = v_p
            or m.data -> 'img' ->> 'main' = v_p
            or m.data -> 'permitImg' ->> 'main' = v_p
          )
          and (
            (not coalesce((m.data ->> 'done')::boolean, false) and v_can_short)
            or (coalesce((m.data ->> 'done')::boolean, false) and v_can_done)
          )
      ) into v_live_disp;

      if not v_live_disp and v_can_edit_short then
        select exists (
          select 1 from public.models m
          where (p_season is null or m.season = p_season)
            and (m.data -> 'img' ->> 'full' = v_p)
            and (
              (not coalesce((m.data ->> 'done')::boolean, false) and v_can_short)
              or (coalesce((m.data ->> 'done')::boolean, false) and v_can_done)
            )
        ) into v_live_full;
      end if;
    end if;

    if v_ctx in ('auto', 'arch') and v_can_arch then
      select exists (
        select 1 from public.archive_rows ar
        where ar.tbl = 'models'
          and (p_season is null or ar.season = p_season)
          and (
            ar.data -> 'img' ->> 'top' = v_p
            or ar.data -> 'img' ->> 'bottom' = v_p
            or ar.data -> 'img' ->> 'main' = v_p
            or ar.data -> 'permitImg' ->> 'main' = v_p
            or (
              ar.data -> 'img' ->> 'full' = v_p
              and coalesce(
                nullif(btrim(ar.data -> 'img' ->> 'top'), ''),
                nullif(btrim(ar.data -> 'img' ->> 'bottom'), ''),
                nullif(btrim(ar.data -> 'img' ->> 'main'), '')
              ) is null
            )
          )
      ) into v_arch_ok;
    end if;

    v_auth := v_live_disp or v_live_full or v_arch_ok;
    if not v_auth then
      authorized := false; reason := 'forbidden';
      return next;
      continue;
    end if;

    select l.physical_path into v_link_phys
      from public.model_image_links l
     where l.logical_path = v_p;

    authorized := true;
    reason := null;
    linked := found;
    physical_path := coalesce(v_link_phys, v_p);
    return next;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_restore_image_link_commit_fenced(p_job_id uuid, p_lock_token text, p_expected_version bigint, p_logical_path text, p_physical_path text, p_season text, p_model_id text DEFAULT NULL::text, p_slot text DEFAULT NULL::text, p_sha256 text DEFAULT NULL::text, p_size_bytes bigint DEFAULT NULL::bigint, p_mime_type text DEFAULT NULL::text, p_user_id uuid DEFAULT NULL::uuid, p_replace_dangling boolean DEFAULT false, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_existing text;
  v_slot text := nullif(btrim(coalesce(p_slot, '')), '');
begin
  perform public.silio_require_service_role();
  perform public.silio_assert_job_lock_fenced(p_job_id, p_lock_token, p_expected_version, v_now);

  if nullif(btrim(coalesce(p_logical_path, '')), '') is null
     or nullif(btrim(coalesce(p_physical_path, '')), '') is null
     or p_logical_path like '\_staging/%' escape '\'
     or p_logical_path like '\_restore\_blobs/%' escape '\'
     or left(p_physical_path, length('_restore_blobs/')) <> '_restore_blobs/'
     or p_season not in ('summer', 'winter') then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  if v_slot is not null and v_slot not in ('full', 'top', 'bottom', 'main', 'permit') then
    v_slot := null;
  end if;

  select physical_path into v_existing
    from public.model_image_links
   where logical_path = p_logical_path
     for update;

  if found and not coalesce(p_replace_dangling, false) then
    return jsonb_build_object(
      'committed', false,
      'reason', 'already_linked',
      'physical_path', v_existing
    );
  end if;

  insert into public.model_image_links (
    logical_path, physical_path, season, model_id, slot, source, job_id,
    sha256, size_bytes, mime_type, created_by, created_at, updated_at
  ) values (
    p_logical_path, p_physical_path, p_season, p_model_id, v_slot, 'restore', p_job_id,
    p_sha256, p_size_bytes, p_mime_type, p_user_id, v_now, v_now
  )
  on conflict (logical_path) do update set
    physical_path = excluded.physical_path,
    season        = excluded.season,
    model_id      = coalesce(excluded.model_id, public.model_image_links.model_id),
    slot          = coalesce(excluded.slot, public.model_image_links.slot),
    source        = 'restore',
    job_id        = excluded.job_id,
    sha256        = excluded.sha256,
    size_bytes    = excluded.size_bytes,
    mime_type     = excluded.mime_type,
    updated_at    = v_now;

  return jsonb_build_object(
    'committed', true,
    'physical_path', p_physical_path,
    'replaced_dangling', (v_existing is not null)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_restore_rows(p_tbl text, p_rows jsonb, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ins int := 0; same int := 0; diff int := 0; rep_arr jsonb[] := '{}'; r record; cur jsonb;
begin
  perform public.silio_require_service_role();
  if p_tbl not in ('summary', 'models', 'log', 'daily', 'settings') then raise exception 'invalid_argument'; end if;
  if p_mode not in ('missing', 'overwrite') then raise exception 'invalid_argument'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'invalid_argument'; end if;
  for r in select x->>'season' as season, x->>'id' as id, x->'data' as data from jsonb_array_elements(p_rows) x loop
    if r.season not in ('summer', 'winter') or r.id is null or r.data is null then raise exception 'invalid_row'; end if;
    execute format('select data from public.%I where season = $1 and id = $2', p_tbl) into cur using r.season, r.id;
    if cur is null then
      execute format('insert into public.%I (season, id, data) values ($1, $2, $3)', p_tbl) using r.season, r.id, r.data;
      ins := ins + 1;
    elsif cur = r.data then
      same := same + 1;
    else
      diff := diff + 1;
      if p_mode = 'overwrite' then
        rep_arr := array_append(rep_arr, jsonb_build_object('tbl', p_tbl, 'season', r.season, 'id', r.id, 'old', cur));
        execute format('update public.%I set data = $3 where season = $1 and id = $2', p_tbl) using r.season, r.id, r.data;
      end if;
    end if;
  end loop;
  return jsonb_build_object('tbl', p_tbl, 'inserted', ins, 'same', same, 'differ', diff, 'replaced', to_jsonb(rep_arr));
end $function$;

CREATE OR REPLACE FUNCTION public.silio_restore_rows_fenced(p_job_id uuid, p_lock_token text, p_expected_version bigint, p_tbl text, p_rows jsonb, p_mode text, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
begin
  perform public.silio_require_service_role();
  perform public.silio_assert_job_lock_fenced(p_job_id, p_lock_token, p_expected_version, v_now);
  return public.silio_restore_rows(p_tbl, p_rows, p_mode);
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select u.role from public.users u where u.id = auth.uid() and not u.off
$function$;

CREATE OR REPLACE FUNCTION public.silio_row_qty(d jsonb)
 RETURNS numeric
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case
    when jsonb_typeof(d->'days') = 'object'
      then coalesce((select sum(coalesce(public.silio_num(v.value #>> '{}'), 0)) from jsonb_each(d->'days') v), 0)
    else coalesce(public.silio_num(d->>'q'), 0)
  end
$function$;

CREATE OR REPLACE FUNCTION public.silio_scope_rows(p_mode text, p_year integer DEFAULT NULL::integer, p_season text DEFAULT NULL::text, p_from text DEFAULT NULL::text, p_to text DEFAULT NULL::text, p_source text DEFAULT 'live'::text, p_tables text[] DEFAULT NULL::text[], p_inc_undated_daily boolean DEFAULT false)
 RETURNS TABLE(tbl text, season text, id text, data jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_tables text[] := public.silio_scope_validate(p_mode, p_year, p_season, p_from, p_to, p_source, p_tables);
begin
  if p_source = 'archive' then
    return query
      select a.tbl, a.season, a.id, a.data
        from public.archive_rows a
       where a.year = p_year
         and (p_season is null or a.season = p_season)
         and a.tbl = any(v_tables)
         and (p_mode <> 'range' or (
           (a.tbl in ('summary', 'log') and public.silio_date_in_scope(a.data->>'d', 'range', null, p_from, p_to))
           or (a.tbl = 'models' and (
             public.silio_model_cycle_in_scope(a.data, 'range', null, p_from, p_to)
             or exists (
               select 1 from public.archive_rows s
                where s.year = p_year and s.tbl = 'summary' and s.season = a.season
                  and public.silio_date_in_scope(s.data->>'d', 'range', null, p_from, p_to)
                  and public.silio_nm(s.data->>'m') = public.silio_nm(a.data->>'code')
                  and public.silio_nm(a.data->>'code') <> ''
             )
           ))
         ))
       order by a.tbl, a.season, a.id;
  else
    return query
      select r.tbl, r.season, r.id, r.data from (
        select 'daily'::text as tbl, d.season, d.id, d.data from public.daily d
         where 'daily' = any(v_tables) and d.season in ('summer', 'winter')
           and (p_season is null or d.season = p_season)
           and public.silio_daily_in_scope(d.data, p_mode, p_year, p_from, p_to, p_inc_undated_daily)
        union all
        select 'log'::text as tbl, l.season, l.id, l.data from public.log l
         where 'log' = any(v_tables) and l.season in ('summer', 'winter')
           and (p_season is null or l.season = p_season)
           and public.silio_date_in_scope(l.data->>'d', p_mode, p_year, p_from, p_to)
        union all
        select 'models'::text as tbl, m.season, m.id, m.data from public.models m
         where 'models' = any(v_tables) and m.season in ('summer', 'winter')
           and (p_season is null or m.season = p_season)
           and (
             (p_mode = 'season' and p_year is null)
             or public.silio_model_cycle_in_scope(m.data, p_mode, p_year, p_from, p_to)
             or exists (
               select 1 from public.summary s
                where s.season = m.season
                  and public.silio_date_in_scope(s.data->>'d', p_mode, p_year, p_from, p_to)
                  and public.silio_nm(s.data->>'m') = public.silio_nm(m.data->>'code')
                  and public.silio_nm(m.data->>'code') <> ''
             )
           )
        union all
        select 'settings'::text as tbl, st.season, st.id, st.data from public.settings st
         where 'settings' = any(v_tables) and st.season in ('summer', 'winter')
           and (p_season is null or st.season = p_season)
        union all
        select 'summary'::text as tbl, s.season, s.id, s.data from public.summary s
         where 'summary' = any(v_tables) and s.season in ('summer', 'winter')
           and (p_season is null or s.season = p_season)
           and public.silio_date_in_scope(s.data->>'d', p_mode, p_year, p_from, p_to)
      ) r
      order by r.tbl, r.season, r.id;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_scope_rows_page(p_mode text, p_year integer DEFAULT NULL::integer, p_season text DEFAULT NULL::text, p_from text DEFAULT NULL::text, p_to text DEFAULT NULL::text, p_source text DEFAULT 'live'::text, p_tables text[] DEFAULT NULL::text[], p_inc_undated_daily boolean DEFAULT false, p_after_tbl text DEFAULT NULL::text, p_after_season text DEFAULT NULL::text, p_after_id text DEFAULT NULL::text, p_limit integer DEFAULT 1000)
 RETURNS TABLE(tbl text, season text, id text, data jsonb, row_md5 text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_tables text[] := public.silio_scope_validate(p_mode, p_year, p_season, p_from, p_to, p_source, p_tables);
  v_lim int  := greatest(1, least(coalesce(p_limit, 1000), 5000));
  v_at  text := nullif(p_after_tbl, '');
  v_as  text := coalesce(p_after_season, '');
  v_ai  text := coalesce(p_after_id, '');
begin
  if p_source = 'archive' then
    return query
      select a.tbl, a.season, a.id, a.data,
             md5(a.tbl || '|' || a.season || '|' || a.id || '|' || a.data::text) as row_md5
        from public.archive_rows a
       where a.year = p_year
         and (p_season is null or a.season = p_season)
         and a.tbl = any(v_tables)
         and (p_mode <> 'range' or (
           (a.tbl in ('summary', 'log') and public.silio_date_in_scope(a.data->>'d', 'range', null, p_from, p_to))
           or (a.tbl = 'models' and (
             public.silio_model_cycle_in_scope(a.data, 'range', null, p_from, p_to)
             or exists (
               select 1 from public.archive_rows s
                where s.year = p_year and s.tbl = 'summary' and s.season = a.season
                  and public.silio_date_in_scope(s.data->>'d', 'range', null, p_from, p_to)
                  and public.silio_nm(s.data->>'m') = public.silio_nm(a.data->>'code')
                  and public.silio_nm(a.data->>'code') <> ''
             )
           ))
         ))
         and (v_at is null or (a.tbl, a.season, a.id) > (v_at, v_as, v_ai))
       order by a.tbl, a.season, a.id
       limit v_lim;
  else
    return query
      select r.tbl, r.season, r.id, r.data,
             md5(r.tbl || '|' || r.season || '|' || r.id || '|' || r.data::text) as row_md5
      from (
        (select 'daily'::text as tbl, d.season, d.id, d.data
           from public.daily d
          where 'daily' = any(v_tables)
            and (v_at is null or v_at <= 'daily')
            and d.season in ('summer', 'winter')
            and (p_season is null or d.season = p_season)
            and (v_at is null or v_at < 'daily' or (d.season, d.id) > (v_as, v_ai))
            and public.silio_daily_in_scope(d.data, p_mode, p_year, p_from, p_to, p_inc_undated_daily)
          order by d.season, d.id
          limit v_lim)
        union all
        (select 'log'::text as tbl, l.season, l.id, l.data
           from public.log l
          where 'log' = any(v_tables)
            and (v_at is null or v_at <= 'log')
            and l.season in ('summer', 'winter')
            and (p_season is null or l.season = p_season)
            and (v_at is null or v_at < 'log' or (l.season, l.id) > (v_as, v_ai))
            and public.silio_date_in_scope(l.data->>'d', p_mode, p_year, p_from, p_to)
          order by l.season, l.id
          limit v_lim)
        union all
        (select 'models'::text as tbl, m.season, m.id, m.data
           from public.models m
          where 'models' = any(v_tables)
            and (v_at is null or v_at <= 'models')
            and m.season in ('summer', 'winter')
            and (p_season is null or m.season = p_season)
            and (v_at is null or v_at < 'models' or (m.season, m.id) > (v_as, v_ai))
            and (
              (p_mode = 'season' and p_year is null)
              or public.silio_model_cycle_in_scope(m.data, p_mode, p_year, p_from, p_to)
              or exists (
                select 1 from public.summary s
                 where s.season = m.season
                   and public.silio_date_in_scope(s.data->>'d', p_mode, p_year, p_from, p_to)
                   and public.silio_nm(s.data->>'m') = public.silio_nm(m.data->>'code')
                   and public.silio_nm(m.data->>'code') <> ''
              )
            )
          order by m.season, m.id
          limit v_lim)
        union all
        (select 'settings'::text as tbl, st.season, st.id, st.data
           from public.settings st
          where 'settings' = any(v_tables)
            and (v_at is null or v_at <= 'settings')
            and st.season in ('summer', 'winter')
            and (p_season is null or st.season = p_season)
            and (v_at is null or v_at < 'settings' or (st.season, st.id) > (v_as, v_ai))
          order by st.season, st.id
          limit v_lim)
        union all
        (select 'summary'::text as tbl, s.season, s.id, s.data
           from public.summary s
          where 'summary' = any(v_tables)
            and (v_at is null or v_at <= 'summary')
            and s.season in ('summer', 'winter')
            and (p_season is null or s.season = p_season)
            and (v_at is null or v_at < 'summary' or (s.season, s.id) > (v_as, v_ai))
            and public.silio_date_in_scope(s.data->>'d', p_mode, p_year, p_from, p_to)
          order by s.season, s.id
          limit v_lim)
      ) r
      order by r.tbl, r.season, r.id
      limit v_lim;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_scope_stream_hash(p_mode text, p_year integer DEFAULT NULL::integer, p_season text DEFAULT NULL::text, p_from text DEFAULT NULL::text, p_to text DEFAULT NULL::text, p_source text DEFAULT 'live'::text, p_tables text[] DEFAULT NULL::text[], p_inc_undated_daily boolean DEFAULT false)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select md5(coalesce(string_agg(md5(r.tbl || '|' || r.season || '|' || r.id || '|' || r.data::text), E'\n'
             order by r.tbl, r.season, r.id), ''))
  from public.silio_scope_rows(p_mode, p_year, p_season, p_from, p_to, p_source, p_tables, p_inc_undated_daily) r
$function$;

CREATE OR REPLACE FUNCTION public.silio_scope_summary(p_mode text, p_year integer DEFAULT NULL::integer, p_season text DEFAULT NULL::text, p_from text DEFAULT NULL::text, p_to text DEFAULT NULL::text, p_source text DEFAULT 'live'::text, p_tables text[] DEFAULT NULL::text[], p_inc_undated_daily boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_tables text[];
  v_res jsonb;
begin
  if public.silio_role() is distinct from 'a' and not coalesce(public.silio_is_service_role(), false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_tables := public.silio_scope_validate(p_mode, p_year, p_season, p_from, p_to, p_source, p_tables);
  with scoped as materialized (
    select r.tbl, r.season, r.id, r.data
      from public.silio_scope_rows(p_mode, p_year, p_season, p_from, p_to, p_source, v_tables, p_inc_undated_daily) r
  ),
  cur_img as (
    select distinct btrim(v.p) as path
      from scoped r,
           lateral (values
             (r.data#>>'{img,full}'),
             (r.data#>>'{img,top}'),
             (r.data#>>'{img,bottom}'),
             (r.data#>>'{img,main}'),
             (case when jsonb_typeof(r.data->'permitImg') = 'string' then r.data->>'permitImg' else r.data#>>'{permitImg,main}' end)
           ) v(p)
     where r.tbl = 'models' and coalesce(btrim(v.p), '') <> ''
  ),
  old_img as (
    select distinct btrim(p.val) as path
      from scoped r,
           lateral jsonb_array_elements_text(case when jsonb_typeof(r.data->'imgOld') = 'array' then r.data->'imgOld' else '[]'::jsonb end) p(val)
     where r.tbl = 'models' and coalesce(btrim(p.val), '') <> ''
       and not exists (select 1 from cur_img c where c.path = btrim(p.val))
  ),
  type_img as (
    select count(distinct r.season || '|' || kv.key)::int as cnt
      from scoped r,
           lateral jsonb_each_text(case when jsonb_typeof(r.data->'imgs') = 'object' then r.data->'imgs' else '{}'::jsonb end) kv
     where r.tbl = 'settings' and coalesce(btrim(kv.value), '') <> ''
  ),
  by_mo as (
    select substr(r.data->>'d', 6, 2) as mo, sum(public.silio_row_qty(r.data)) as q
      from scoped r
     where r.tbl = 'summary' and (r.data->>'d') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
     group by 1
  ),
  by_ty as (
    select coalesce(nullif(btrim(r.data->>'t'), ''), 'غير محدد') as ty, sum(public.silio_row_qty(r.data)) as q
      from scoped r
     where r.tbl = 'summary'
     group by 1
  ),
  by_se as (
    select r.season, sum(public.silio_row_qty(r.data)) as q
      from scoped r
     where r.tbl = 'summary'
     group by 1
  )
  select jsonb_build_object(
    'mode', p_mode,
    'year', p_year,
    'season', p_season,
    'dateFrom', p_from,
    'dateTo', p_to,
    'source', p_source,
    'tables', to_jsonb(v_tables),
    'counts', jsonb_build_object(
      'summary',       (select count(*)::int from scoped where tbl = 'summary'),
      'models',        (select count(*)::int from scoped where tbl = 'models'),
      'log',           (select count(*)::int from scoped where tbl = 'log'),
      'daily',         (select count(*)::int from scoped where tbl = 'daily'),
      'settings',      (select count(*)::int from scoped where tbl = 'settings'),
      'imagesCurrent', (select count(*)::int from cur_img),
      'imagesOld',     (select count(*)::int from old_img),
      'typeImages',    (select cnt from type_img)
    ),
    'totals', jsonb_build_object(
      'qty',      coalesce((select sum(public.silio_row_qty(data)) from scoped where tbl = 'summary'), 0),
      'workDays', coalesce((select count(distinct data->>'d') filter (where (data->>'d') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' and public.silio_row_qty(data) > 0) from scoped where tbl = 'summary'), 0),
      'first',    (select min(left(data->>'d', 10)) filter (where (data->>'d') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}') from scoped where tbl = 'summary'),
      'last',     (select max(left(data->>'d', 10)) filter (where (data->>'d') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}') from scoped where tbl = 'summary'),
      'byMonth',  coalesce((select jsonb_object_agg(mo, q) from by_mo), '{}'::jsonb),
      'byType',   coalesce((select jsonb_object_agg(ty, q) from by_ty), '{}'::jsonb),
      'bySeason', coalesce((select jsonb_object_agg(season, q) from by_se), '{}'::jsonb)
    ),
    'streamHash', (
      select md5(coalesce(string_agg(md5(tbl || '|' || season || '|' || id || '|' || data::text), E'\n'
                 order by tbl, season, id), ''))
        from scoped
    )
  ) into v_res;
  return v_res;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_scope_validate(p_mode text, p_year integer, p_season text, p_from text, p_to text, p_source text, p_tables text[])
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
declare
  v_tables text[] := coalesce(p_tables, array['summary', 'log', 'models', 'daily', 'settings']);
  v_t text;
  v_d1 date;
  v_d2 date;
begin
  if p_mode not in ('year', 'season', 'range') then raise exception 'invalid_argument'; end if;
  if p_source not in ('live', 'archive') then raise exception 'invalid_argument'; end if;
  if p_season is not null and p_season not in ('summer', 'winter') then raise exception 'invalid_argument'; end if;
  if p_mode = 'year' and (p_year is null or p_year < 2000 or p_year > 2200) then raise exception 'invalid_argument'; end if;
  if p_mode = 'season' then
    if p_season is null then raise exception 'invalid_argument'; end if;
    if p_year is not null and (p_year < 2000 or p_year > 2200) then raise exception 'invalid_argument'; end if;
  end if;
  if p_mode = 'range' then
    v_d1 := public.silio_valid_iso_date(p_from);
    v_d2 := public.silio_valid_iso_date(p_to);
    if v_d1 is null or v_d2 is null or v_d1 > v_d2 then raise exception 'invalid_argument'; end if;
  end if;
  if p_source = 'archive' and (p_year is null or p_year < 2000 or p_year > 2200) then
    raise exception 'invalid_argument';
  end if;
  if array_length(v_tables, 1) is null then raise exception 'invalid_argument'; end if;
  foreach v_t in array v_tables loop
    if v_t not in ('summary', 'log', 'models', 'daily', 'settings') then
      raise exception 'invalid_argument';
    end if;
  end loop;
  return v_tables;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_tab_lvl(t text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r text; p jsonb; lvl text;
begin
  r := public.silio_role();
  if r is null then return 'n'; end if;
  if r = 'a' then return 'e'; end if;
  if t in ('users','perm') then return 'n'; end if;
  p := public.silio_eff_perms();
  if t = 'arch' then
    lvl := p->>'arch';
    return case when lvl in ('v','e') then 'v' else 'n' end;
  end if;
  lvl := p->>t;
  if lvl in ('n','v','e') then return lvl; end if;
  return case when r = 'e' then 'e' else 'v' end;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_tab_visible(tab text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select public.silio_tab_lvl(tab) <> 'n';
$function$;

CREATE OR REPLACE FUNCTION public.silio_union(a jsonb, b jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select coalesce(jsonb_agg(v order by o), '[]'::jsonb) from (
    select distinct on (v) v, o from jsonb_array_elements(
      (case when jsonb_typeof(a) = 'array' then a else '[]'::jsonb end) ||
      (case when jsonb_typeof(b) = 'array' then b else '[]'::jsonb end)
    ) with ordinality as t(v, o) order by v, o
  ) s
$function$;

CREATE OR REPLACE FUNCTION public.silio_valid_iso_date(p_d text)
 RETURNS date
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
begin
  if coalesce(p_d, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return null; end if;
  return p_d::date;
exception when others then
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_verdict(k text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare u public.users; v jsonb;
begin
  select * into u from public.users where id = auth.uid() and not off;
  if not found then return null; end if;
  if jsonb_typeof(u.data->'acts') = 'object' and jsonb_exists(u.data->'acts', k) then
    v := u.data->'acts'->k;
  else
    select r.data->'acts'->k into v from public.roles r where r.id = u.data->>'tpl';
  end if;
  if v = 'true'::jsonb then return true; end if;
  if v = 'false'::jsonb then return false; end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_vision_catalog_candidates(p_user_id uuid, p_season text DEFAULT NULL::text, p_model_version text DEFAULT NULL::text, p_schema_version integer DEFAULT 1, p_limit integer DEFAULT NULL::integer, p_after_season text DEFAULT NULL::text, p_after_model_id text DEFAULT NULL::text, p_after_slot text DEFAULT NULL::text)
 RETURNS TABLE(season text, model_id text, model_code text, model_type text, model_kind text, fabric text, done boolean, image_slot text, logical_path text, physical_path text, link_sha256 text, sig_sha256 text, sig_provider text, sig_model_version text, sig_schema_version integer, visual_profile jsonb, search_text text, indexed_at timestamp with time zone, needs_index boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_schema_ver int := greatest(1, coalesce(p_schema_version, 1));
  v_want_ver text := nullif(btrim(coalesce(p_model_version, '')), '');
  v_lim int := case when p_limit is null then null else greatest(1, least(p_limit, 1000)) end;
  v_has_cur boolean := (p_after_season is not null or p_after_model_id is not null or p_after_slot is not null);
begin
  perform public.silio_require_service_role();

  if not public.silio_can_vision_user(p_user_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_season is not null and p_season not in ('summer', 'winter') then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  if v_has_cur then
    if p_after_season is null or p_after_season not in ('summer', 'winter')
       or p_after_model_id is null
       or p_after_slot is null or p_after_slot not in ('main', 'top', 'bottom', 'permit') then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
  end if;

  return query
    with active_slots as (
      select
        m.season,
        m.id as model_id,
        coalesce(m.data ->> 'code', '') as model_code,
        coalesce(m.data ->> 'type', '') as model_type,
        coalesce(m.data ->> 'kind', '') as model_kind,
        coalesce(m.data ->> 'fabric', '') as fabric,
        coalesce((m.data ->> 'done')::boolean, false) as done,
        s.slot as image_slot,
        nullif(btrim(coalesce(s.path, '')), '') as logical_path
      from public.models m
      cross join lateral (
        values
          ('main',   m.data -> 'img' ->> 'main'),
          ('top',    m.data -> 'img' ->> 'top'),
          ('bottom', m.data -> 'img' ->> 'bottom'),
          ('permit', case
                       when jsonb_typeof(m.data -> 'permitImg') = 'object' then m.data -> 'permitImg' ->> 'main'
                       when jsonb_typeof(m.data -> 'permitImg') = 'string' then m.data ->> 'permitImg'
                       else null
                     end)
      ) as s(slot, path)
      where m.season in ('summer', 'winter')
        and (p_season is null or m.season = p_season)
        and nullif(btrim(coalesce(s.path, '')), '') is not null
    )
    select
      a.season,
      a.model_id,
      a.model_code,
      a.model_type,
      a.model_kind,
      a.fabric,
      a.done,
      a.image_slot,
      a.logical_path,
      coalesce(l.physical_path, a.logical_path) as physical_path,
      l.sha256 as link_sha256,
      sig.image_sha256 as sig_sha256,
      sig.provider as sig_provider,
      sig.model_version as sig_model_version,
      sig.schema_version as sig_schema_version,
      sig.visual_profile,
      sig.search_text,
      sig.indexed_at,
      (
        sig.image_sha256 is null
        or sig.logical_path is distinct from a.logical_path
        or sig.physical_path is distinct from coalesce(l.physical_path, a.logical_path)
        or (l.sha256 is not null and sig.image_sha256 is distinct from l.sha256)
        or (v_want_ver is not null and sig.model_version is distinct from v_want_ver)
        or sig.schema_version is distinct from v_schema_ver
      ) as needs_index
    from active_slots a
    left join public.model_image_links l
      on l.logical_path = a.logical_path
    left join public.vision_model_signatures sig
      on sig.season = a.season
     and sig.model_id = a.model_id
     and sig.image_slot = a.image_slot
    where (
      not v_has_cur
      or (a.season, a.model_id, a.image_slot) > (p_after_season, p_after_model_id, p_after_slot)
    )
    order by a.season asc, a.model_id asc, a.image_slot asc
    limit v_lim;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_vision_models_search(p_user_id uuid, p_query text DEFAULT NULL::text, p_season text DEFAULT NULL::text, p_limit integer DEFAULT 200, p_after_season text DEFAULT NULL::text, p_after_id text DEFAULT NULL::text)
 RETURNS TABLE(season text, model_id text, model_code text, model_type text, model_kind text, fabric text, done boolean, img_main text, img_top text, img_bottom text, permit_main text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_q text := lower(btrim(regexp_replace(coalesce(p_query, ''), ' {2,}', ' ', 'g')));
  v_q_like text := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  v_lim int := case when p_limit is null then null else greatest(1, least(p_limit, 1000)) end;
  v_has_cur boolean := (p_after_season is not null or p_after_id is not null);
begin
  perform public.silio_require_service_role();

  if not public.silio_can_vision_user(p_user_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_season is not null and p_season not in ('summer', 'winter') then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  if v_has_cur then
    if p_after_season is null or p_after_season not in ('summer', 'winter') or p_after_id is null then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
  end if;

  return query
    select
      m.season,
      m.id as model_id,
      coalesce(m.data ->> 'code', '') as model_code,
      coalesce(m.data ->> 'type', '') as model_type,
      coalesce(m.data ->> 'kind', '') as model_kind,
      coalesce(m.data ->> 'fabric', '') as fabric,
      coalesce((m.data ->> 'done')::boolean, false) as done,
      nullif(btrim(coalesce(m.data -> 'img' ->> 'main', '')), '') as img_main,
      nullif(btrim(coalesce(m.data -> 'img' ->> 'top', '')), '') as img_top,
      nullif(btrim(coalesce(m.data -> 'img' ->> 'bottom', '')), '') as img_bottom,
      nullif(btrim(coalesce(
        case
          when jsonb_typeof(m.data -> 'permitImg') = 'object' then m.data -> 'permitImg' ->> 'main'
          when jsonb_typeof(m.data -> 'permitImg') = 'string' then m.data ->> 'permitImg'
          else null
        end, '')), '') as permit_main
    from public.models m
    where m.season in ('summer', 'winter')
      and (p_season is null or m.season = p_season)
      and (
        v_q = ''
        or lower(btrim(regexp_replace(coalesce(m.data ->> 'code', ''), ' {2,}', ' ', 'g'))) like '%' || v_q_like || '%' escape '\'
        or lower(coalesce(m.data ->> 'type', '')) like '%' || v_q_like || '%' escape '\'
        or lower(coalesce(m.data ->> 'fabric', '')) like '%' || v_q_like || '%' escape '\'
      )
      and (
        not v_has_cur
        or (m.season, m.id) > (p_after_season, p_after_id)
      )
    order by m.season asc, m.id asc
    limit v_lim;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_vision_prune_stale_signatures()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_del int := 0;
begin
  perform public.silio_require_service_role();

  delete from public.vision_model_signatures s
   where not exists (
     select 1
       from public.models m
      where m.season = s.season
        and m.id = s.model_id
        and (
          (s.image_slot = 'main'   and nullif(btrim(coalesce(m.data -> 'img' ->> 'main', '')), '') = s.logical_path)
          or (s.image_slot = 'top'    and nullif(btrim(coalesce(m.data -> 'img' ->> 'top', '')), '') = s.logical_path)
          or (s.image_slot = 'bottom' and nullif(btrim(coalesce(m.data -> 'img' ->> 'bottom', '')), '') = s.logical_path)
          or (s.image_slot = 'permit' and nullif(btrim(coalesce(
                case
                  when jsonb_typeof(m.data -> 'permitImg') = 'object' then m.data -> 'permitImg' ->> 'main'
                  when jsonb_typeof(m.data -> 'permitImg') = 'string' then m.data ->> 'permitImg'
                  else null
                end, '')), '') = s.logical_path)
        )
   );

  get diagnostics v_del = row_count;
  return v_del;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_vision_resolve_image_paths(p_user_id uuid, p_paths text[], p_season text DEFAULT NULL::text)
 RETURNS TABLE(logical_path text, authorized boolean, reason text, physical_path text, linked boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_can boolean;
  v_p text;
  v_ok boolean;
  v_link_phys text;
begin
  perform public.silio_require_service_role();

  if p_season is not null and p_season not in ('summer', 'winter') then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  v_can := public.silio_can_vision_user(p_user_id);
  if not v_can then
    for v_p in select distinct x from unnest(coalesce(p_paths, '{}'::text[])) x loop
      logical_path := v_p;
      authorized := false;
      reason := 'forbidden';
      physical_path := null;
      linked := false;
      return next;
    end loop;
    return;
  end if;

  for v_p in select distinct x from unnest(coalesce(p_paths, '{}'::text[])) x loop
    logical_path := v_p;
    physical_path := null;
    linked := false;

    if v_p is null or btrim(v_p) = '' or length(v_p) > 300
       or left(v_p, 1) = '/' or right(v_p, 1) = '/'
       or position('..' in v_p) > 0 or position('//' in v_p) > 0 or position('\' in v_p) > 0
       or position('?' in v_p) > 0 or position('#' in v_p) > 0
       or v_p !~ '^[A-Za-z0-9_.\-/]+$' then
      authorized := false;
      reason := 'invalid_path';
      return next;
      continue;
    end if;

    if v_p like '\_staging/%' escape '\' or v_p like '\_restore\_blobs/%' escape '\' then
      authorized := false;
      reason := 'forbidden_prefix';
      return next;
      continue;
    end if;

    select exists (
      select 1
        from public.models m
       where m.season in ('summer', 'winter')
         and (p_season is null or m.season = p_season)
         and (
           m.data -> 'img' ->> 'top' = v_p
           or m.data -> 'img' ->> 'bottom' = v_p
           or m.data -> 'img' ->> 'main' = v_p
           or (
             case
               when jsonb_typeof(m.data -> 'permitImg') = 'object' then m.data -> 'permitImg' ->> 'main'
               when jsonb_typeof(m.data -> 'permitImg') = 'string' then m.data ->> 'permitImg'
               else null
             end
           ) = v_p
         )
    ) into v_ok;

    if not v_ok then
      authorized := false;
      reason := 'forbidden';
      return next;
      continue;
    end if;

    select l.physical_path
      into v_link_phys
      from public.model_image_links l
     where l.logical_path = v_p;

    authorized := true;
    reason := null;
    linked := found;
    physical_path := coalesce(v_link_phys, v_p);
    return next;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_vision_scan_log_insert(p_user_id uuid, p_user_name text, p_scan_mode text, p_season_scope text, p_query_sha256 text, p_status text, p_top_season text DEFAULT NULL::text, p_top_model_id text DEFAULT NULL::text, p_top_model_code text DEFAULT NULL::text, p_top_confidence numeric DEFAULT NULL::numeric, p_candidates jsonb DEFAULT '[]'::jsonb, p_extracted jsonb DEFAULT '{}'::jsonb, p_provider text DEFAULT 'gemini'::text, p_model_version text DEFAULT NULL::text, p_latency_ms integer DEFAULT NULL::integer, p_error_code text DEFAULT NULL::text, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_qsha text := nullif(lower(btrim(coalesce(p_query_sha256, ''))), '');
  v_cands jsonb := coalesce(p_candidates, '[]'::jsonb);
  v_ext jsonb := coalesce(p_extracted, '{}'::jsonb);
  v_id uuid;
begin
  perform public.silio_require_service_role();

  if not public.silio_can_vision_user(p_user_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_scan_mode not in ('auto', 'garment', 'permit')
     or p_season_scope not in ('all', 'summer', 'winter')
     or p_status not in ('matched', 'no_match', 'uncertain', 'error')
     or (v_qsha is not null and v_qsha !~ '^[0-9a-f]{64}$')
     or (p_top_season is not null and p_top_season not in ('summer', 'winter'))
     or (p_top_confidence is not null and (p_top_confidence < 0 or p_top_confidence > 1))
     or jsonb_typeof(v_cands) <> 'array'
     or position('data:image' in lower(v_cands::text)) > 0
     or octet_length(v_cands::text) > 16384
     or jsonb_typeof(v_ext) <> 'object'
     or position('data:image' in lower(v_ext::text)) > 0
     or octet_length(v_ext::text) > 16384 then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  insert into public.vision_scan_logs (
    created_at, user_id, user_name, scan_mode, season_scope, query_sha256,
    status, top_season, top_model_id, top_model_code, top_confidence,
    candidates, extracted, provider, model_version, latency_ms, error_code
  ) values (
    v_now, p_user_id, coalesce(p_user_name, ''), p_scan_mode, p_season_scope, v_qsha,
    p_status, p_top_season, p_top_model_id, p_top_model_code, p_top_confidence,
    v_cands, v_ext, coalesce(nullif(btrim(coalesce(p_provider, '')), ''), 'gemini'),
    p_model_version, p_latency_ms, p_error_code
  )
  returning id into v_id;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_vision_signature_upsert(p_season text, p_model_id text, p_image_slot text, p_logical_path text, p_physical_path text, p_image_sha256 text, p_provider text, p_model_version text, p_schema_version integer DEFAULT 1, p_visual_profile jsonb DEFAULT '{}'::jsonb, p_search_text text DEFAULT ''::text, p_force boolean DEFAULT false, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_sha text := lower(btrim(coalesce(p_image_sha256, '')));
  v_lp text := btrim(coalesce(p_logical_path, ''));
  v_pp text := btrim(coalesce(p_physical_path, ''));
  v_prov text := coalesce(nullif(btrim(coalesce(p_provider, '')), ''), 'gemini');
  v_mver text := btrim(coalesce(p_model_version, ''));
  v_sver int := greatest(1, coalesce(p_schema_version, 1));
  v_prof jsonb := coalesce(p_visual_profile, '{}'::jsonb);
  v_stxt text := coalesce(p_search_text, '');
  v_model_data jsonb;
  v_expected_path text;
  v_cur public.vision_model_signatures;
begin
  perform public.silio_require_service_role();

  if p_season not in ('summer', 'winter')
     or nullif(btrim(coalesce(p_model_id, '')), '') is null
     or p_image_slot not in ('main', 'top', 'bottom', 'permit')
     or v_lp = '' or length(v_lp) > 300
     or position('..' in v_lp) > 0
     or v_lp like '\_staging/%' escape '\'
     or v_lp like '\_restore\_blobs/%' escape '\'
     or v_pp = '' or length(v_pp) > 300
     or position('..' in v_pp) > 0
     or v_sha !~ '^[0-9a-f]{64}$'
     or v_mver = '' or length(v_mver) > 80
     or jsonb_typeof(v_prof) <> 'object'
     or position('data:image' in lower(v_prof::text)) > 0
     or octet_length(v_prof::text) > 32768
     or position('data:image' in lower(v_stxt)) > 0
     or octet_length(v_stxt) > 8192 then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  select m.data
    into v_model_data
    from public.models m
   where m.season = p_season
     and m.id = p_model_id
     for share;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  v_expected_path := case p_image_slot
    when 'main'   then nullif(btrim(coalesce(v_model_data -> 'img' ->> 'main', '')), '')
    when 'top'    then nullif(btrim(coalesce(v_model_data -> 'img' ->> 'top', '')), '')
    when 'bottom' then nullif(btrim(coalesce(v_model_data -> 'img' ->> 'bottom', '')), '')
    when 'permit' then nullif(btrim(coalesce(
      case
        when jsonb_typeof(v_model_data -> 'permitImg') = 'object' then v_model_data -> 'permitImg' ->> 'main'
        when jsonb_typeof(v_model_data -> 'permitImg') = 'string' then v_model_data ->> 'permitImg'
        else null
      end, '')), '')
  end;

  if v_expected_path is distinct from v_lp then
    raise exception 'stale_image_path' using errcode = '22023';
  end if;

  select * into v_cur
    from public.vision_model_signatures
   where season = p_season
     and model_id = p_model_id
     and image_slot = p_image_slot
     for update;

  if found then
    if not coalesce(p_force, false)
       and v_cur.image_sha256 = v_sha
       and v_cur.logical_path = v_lp
       and v_cur.physical_path = v_pp
       and v_cur.provider = v_prov
       and v_cur.model_version = v_mver
       and v_cur.schema_version = v_sver then
      return jsonb_build_object(
        'ok', true,
        'status', 'unchanged',
        'skipped', true,
        'indexed_at', v_cur.indexed_at
      );
    end if;

    update public.vision_model_signatures
       set logical_path   = v_lp,
           physical_path  = v_pp,
           image_sha256   = v_sha,
           provider       = v_prov,
           model_version  = v_mver,
           schema_version = v_sver,
           visual_profile = v_prof,
           search_text    = v_stxt,
           indexed_at     = case when image_sha256 is distinct from v_sha then v_now else indexed_at end,
           updated_at     = v_now
     where season = p_season
       and model_id = p_model_id
       and image_slot = p_image_slot;

    return jsonb_build_object(
      'ok', true,
      'status', 'updated',
      'skipped', false,
      'updated_at', v_now
    );
  end if;

  insert into public.vision_model_signatures (
    season, model_id, image_slot, logical_path, physical_path, image_sha256,
    provider, model_version, schema_version, visual_profile, search_text, indexed_at, updated_at
  ) values (
    p_season, p_model_id, p_image_slot, v_lp, v_pp, v_sha,
    v_prov, v_mver, v_sver, v_prof, v_stxt, v_now, v_now
  );

  return jsonb_build_object(
    'ok', true,
    'status', 'inserted',
    'skipped', false,
    'indexed_at', v_now
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_year_rows(y integer)
 RETURNS TABLE(tbl text, season text, id text, data jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select 'summary'::text as tbl, s.season, s.id, s.data from public.summary s
   where s.season in ('summer', 'winter') and public.silio_in_year(s.data, y)
  union all
  select 'log'::text as tbl, l.season, l.id, l.data from public.log l
   where l.season in ('summer', 'winter') and public.silio_in_year(l.data, y)
  union all
  select 'models'::text as tbl, m.season, m.id, m.data from public.models m
   where m.season in ('summer', 'winter')
     and ( public.silio_model_cycle_in_year(m.data, y)
        or exists (select 1 from public.summary s
                    where s.season = m.season and public.silio_in_year(s.data, y)
                      and public.silio_nm(s.data->>'m') = public.silio_nm(m.data->>'code')
                      and public.silio_nm(m.data->>'code') <> '') )
  order by 1, 2, 3
$function$;

CREATE OR REPLACE FUNCTION public.silio_year_rows_page(p_year integer, p_source text, p_after_tbl text DEFAULT NULL::text, p_after_season text DEFAULT NULL::text, p_after_id text DEFAULT NULL::text, p_limit integer DEFAULT 1000)
 RETURNS TABLE(tbl text, season text, id text, data jsonb, row_md5 text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_lim int  := greatest(1, least(coalesce(p_limit, 1000), 5000));
  v_as  text := coalesce(p_after_season, '');
  v_ai  text := coalesce(p_after_id, '');
begin
  if p_source = 'archive' then
    return query
      select a.tbl, a.season, a.id, a.data,
             md5(a.tbl || '|' || a.season || '|' || a.id || '|' || a.data::text) as row_md5
        from public.archive_rows a
       where a.year = p_year
         and (p_after_tbl is null or (a.tbl, a.season, a.id) > (p_after_tbl, v_as, v_ai))
       order by a.tbl, a.season, a.id
       limit v_lim;
  elsif p_source = 'live' then
    return query
      select r.tbl, r.season, r.id, r.data,
             md5(r.tbl || '|' || r.season || '|' || r.id || '|' || r.data::text) as row_md5
      from (
        (select 'log'::text as tbl, l.season, l.id, l.data
           from public.log l
          where (p_after_tbl is null or p_after_tbl <= 'log')
            and l.season in ('summer', 'winter')
            and (p_after_tbl is null or p_after_tbl < 'log' or (l.season, l.id) > (v_as, v_ai))
            and public.silio_in_year(l.data, p_year)
          order by l.season, l.id
          limit v_lim)
        union all
        (select 'models'::text as tbl, m.season, m.id, m.data
           from public.models m
          where (p_after_tbl is null or p_after_tbl <= 'models')
            and m.season in ('summer', 'winter')
            and (p_after_tbl is null or p_after_tbl < 'models' or (m.season, m.id) > (v_as, v_ai))
            and (public.silio_model_cycle_in_year(m.data, p_year)
                 or exists (select 1 from public.summary s
                             where s.season = m.season and public.silio_in_year(s.data, p_year)
                               and public.silio_nm(s.data->>'m') = public.silio_nm(m.data->>'code')
                               and public.silio_nm(m.data->>'code') <> ''))
          order by m.season, m.id
          limit v_lim)
        union all
        (select 'summary'::text as tbl, s.season, s.id, s.data
           from public.summary s
          where (p_after_tbl is null or p_after_tbl <= 'summary')
            and s.season in ('summer', 'winter')
            and (p_after_tbl is null or p_after_tbl < 'summary' or (s.season, s.id) > (v_as, v_ai))
            and public.silio_in_year(s.data, p_year)
          order by s.season, s.id
          limit v_lim)
      ) r
      order by r.tbl, r.season, r.id
      limit v_lim;
  else
    raise exception 'invalid_argument';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.silio_zip_state_delete_fenced(p_job_id uuid, p_lock_token text, p_expected_version bigint DEFAULT NULL::bigint, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_del uuid;
begin
  perform public.silio_require_service_role();
  perform public.silio_assert_job_lock_fenced(p_job_id, p_lock_token, p_expected_version, v_now);

  delete from public.drive_zip_state
   where job_id = p_job_id
     and (p_expected_version is null or step_version = p_expected_version)
  returning job_id into v_del;

  return v_del is not null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.silio_zip_state_upsert_fenced(p_job_id uuid, p_lock_token text, p_expected_version bigint, p_format text, p_scope jsonb, p_resumable_uri text, p_drive_file_id text, p_zip_offset bigint, p_drive_acked_offset bigint, p_tail_b64 text, p_cd_entries jsonb, p_manifest_items jsonb, p_cursor jsonb, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_new_ver bigint;
begin
  perform public.silio_require_service_role();
  perform public.silio_assert_job_lock_fenced(p_job_id, p_lock_token, p_expected_version, v_now);

  if p_expected_version is null then
    insert into public.drive_zip_state (
      job_id, format, scope, resumable_uri, drive_file_id,
      zip_offset, drive_acked_offset, tail_b64, cd_entries, manifest_items, cursor,
      step_version, active_lock_token, updated_at
    ) values (
      p_job_id, coalesce(p_format, 'zip'), coalesce(p_scope, '{}'::jsonb), p_resumable_uri, p_drive_file_id,
      coalesce(p_zip_offset, 0), coalesce(p_drive_acked_offset, 0), coalesce(p_tail_b64, ''),
      coalesce(p_cd_entries, '[]'::jsonb), coalesce(p_manifest_items, '[]'::jsonb), coalesce(p_cursor, '{}'::jsonb),
      1, p_lock_token, v_now
    )
    on conflict (job_id) do update set
      format = excluded.format,
      scope = excluded.scope,
      resumable_uri = excluded.resumable_uri,
      drive_file_id = excluded.drive_file_id,
      zip_offset = excluded.zip_offset,
      drive_acked_offset = excluded.drive_acked_offset,
      tail_b64 = excluded.tail_b64,
      cd_entries = excluded.cd_entries,
      manifest_items = excluded.manifest_items,
      cursor = excluded.cursor,
      step_version = public.drive_zip_state.step_version + 1,
      active_lock_token = p_lock_token,
      updated_at = v_now
    returning step_version into v_new_ver;
    return v_new_ver;
  end if;

  update public.drive_zip_state
     set format = coalesce(p_format, 'zip'),
         scope = coalesce(p_scope, '{}'::jsonb),
         resumable_uri = p_resumable_uri,
         drive_file_id = p_drive_file_id,
         zip_offset = coalesce(p_zip_offset, 0),
         drive_acked_offset = coalesce(p_drive_acked_offset, 0),
         tail_b64 = coalesce(p_tail_b64, ''),
         cd_entries = coalesce(p_cd_entries, '[]'::jsonb),
         manifest_items = coalesce(p_manifest_items, '[]'::jsonb),
         cursor = coalesce(p_cursor, '{}'::jsonb),
         step_version = step_version + 1,
         active_lock_token = p_lock_token,
         updated_at = v_now
   where job_id = p_job_id
     and step_version = p_expected_version
  returning step_version into v_new_ver;

  if v_new_ver is null then
    raise exception 'concurrent_step_conflict' using errcode = '40001';
  end if;
  return v_new_ver;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_can_read(p_room uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when p_room is null then false
    when not public.chat_is_member(auth.uid()) then false
    when exists (select 1 from public.chat_rooms r where r.id = p_room and r.kind = 'public') then true
    else exists (
      select 1 from public.chat_room_members m
      where m.room_id = p_room and m.user_id = auth.uid()
    )
  end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_search(p_q text, p_limit integer DEFAULT 50)
 RETURNS TABLE(message_id uuid, room_id uuid, room_kind text, room_title text, sender_id uuid, body text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select m.id, m.room_id, r.kind, r.title, m.sender_id, m.body, m.created_at
  from public.chat_messages m
  join public.chat_rooms r on r.id = m.room_id
  where m.deleted_at is null
    and length(coalesce(btrim(p_q), '')) > 0
    and public.chat_can_read(m.room_id)
    and (
      m.body ilike '%' || p_q || '%'
      or to_tsvector('simple', coalesce(m.body,'')) @@ plainto_tsquery('simple', p_q)
    )
  order by m.created_at desc
  limit greatest(1, least(coalesce(p_limit, 50), 100));
$function$;

CREATE OR REPLACE FUNCTION public.chat_unread()
 RETURNS TABLE(room_id uuid, unread bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select msg.room_id, count(*) as unread
  from public.chat_messages msg
  where msg.deleted_at is null
    and msg.sender_id <> auth.uid()
    and public.chat_can_read(msg.room_id)
    and msg.created_at > coalesce(
      (select r.last_read_at from public.chat_reads r
        where r.user_id = auth.uid() and r.room_id = msg.room_id),
      'epoch'::timestamptz)
  group by msg.room_id;
$function$;

CREATE OR REPLACE FUNCTION public.silio_daily_date(d jsonb)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  select case
    when coalesce(d->>'d', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then left(d->>'d', 10)
    when public.silio_num(d->>'o') >= 946684800000 and public.silio_num(d->>'o') <= 4102444800000
      then to_char(timezone('Africa/Cairo', to_timestamp((d->>'o')::double precision / 1000.0)), 'YYYY-MM-DD')
    else null
  end
$function$;

CREATE OR REPLACE FUNCTION public.silio_daily_in_scope(d jsonb, p_mode text, p_year integer, p_from text, p_to text, p_inc_undated boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  select case
    when p_mode = 'season' and p_year is null then true
    else coalesce(
      case
        when public.silio_daily_date(d) is not null
          then public.silio_date_in_scope(public.silio_daily_date(d), p_mode, p_year, p_from, p_to)
        else p_inc_undated
      end,
      false
    )
  end
$function$;

CREATE OR REPLACE FUNCTION public.silio_hash_rows(y integer, from_archive boolean)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select md5(coalesce(string_agg(r.tbl || '|' || r.season || '|' || r.id || '|' || r.data::text, E'\n'
             order by r.tbl, r.season, r.id), ''))
  from (
    select a.tbl, a.season, a.id, a.data from public.archive_rows a where from_archive and a.year = y
    union all
    select t.tbl, t.season, t.id, t.data from public.silio_year_rows(y) t where not from_archive
  ) r
$function$;

CREATE OR REPLACE FUNCTION public.silio_year_stream_hash(y integer, from_archive boolean)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select md5(coalesce(string_agg(md5(r.tbl || '|' || r.season || '|' || r.id || '|' || r.data::text), E'\n'
             order by r.tbl, r.season, r.id), ''))
  from (
    select a.tbl, a.season, a.id, a.data from public.archive_rows a where from_archive and a.year = y
    union all
    select t.tbl, t.season, t.id, t.data from public.silio_year_rows(y) t where not from_archive
  ) r
$function$;

