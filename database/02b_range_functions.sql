-- CUT SILIO — the two range functions used by the Drive range export/delete
-- silio_drive_range_tables(): which tables the range export covers
-- silio_drive_range_rows(p_table, p_from, p_to): the rows of one table inside the range
-- The same definitions are also inside 02_functions.sql. Create them once, not twice:
-- either run 02_functions.sql alone, or run this file and the rest of 02_functions.sql without them.

CREATE OR REPLACE FUNCTION public.silio_drive_range_rows(p_table text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ms_from bigint := (extract(epoch from p_from) * 1000)::bigint; ms_to bigint := (extract(epoch from (p_to + 1)) * 1000 - 1)::bigint; r jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'bad_range'; end if;
  if not (p_table = any(public.silio_drive_range_tables())) then raise exception 'table_not_allowed: %', p_table; end if;
  if p_table = 'log' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.log x where x.data->>'d' ~ '^\d{4}-\d{2}-\d{2}$' and (x.data->>'d')::date between p_from and p_to;
  elsif p_table = 'plog' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.plog x where x.ts between ms_from and ms_to;
  elsif p_table = 'logins' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.logins x where x.ts between ms_from and ms_to;
  elsif p_table = 'operations_pulls' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.operations_pulls x where x.doc_date ~ '^\d{4}/\d{2}/\d{2}$' and to_date(x.doc_date,'YYYY/MM/DD') between p_from and p_to;
  elsif p_table = 'operations_batches' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.operations_batches x where x.posted_at is not null and x.posted_at::date between p_from and p_to;
  elsif p_table = 'operations_packing_cards' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.operations_packing_cards x where x.created_at::date between p_from and p_to;
  elsif p_table = 'vision_scan_logs' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.vision_scan_logs x where x.created_at::date between p_from and p_to;
  elsif p_table = 'operations_audit_logs' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.operations_audit_logs x where x.created_at::date between p_from and p_to;
  elsif p_table = 'daily' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.daily x where (x.data->>'o') ~ '^\d+$' and (x.data->>'o')::bigint between ms_from and ms_to;
  elsif p_table = 'summary' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.summary x where x.data->>'d' ~ '^\d{4}-\d{2}-\d{2}$' and (x.data->>'d')::date between p_from and p_to;
  elsif p_table = 'models' then select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into r from public.models x;
  end if;
  return coalesce(r,'[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.silio_drive_range_tables()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$ select array['log','plog','logins','operations_pulls','operations_batches','operations_packing_cards','vision_scan_logs','operations_audit_logs','daily','summary','models']::text[]; $function$;

