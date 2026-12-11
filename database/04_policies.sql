-- CUT SILIO — row level security: enable + policies (table named on every line)

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive_kv ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.archive_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drive_connection ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drive_download_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drive_job_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drive_job_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drive_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drive_prune_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.drive_zip_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.logins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_image_commit_ops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_image_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_image_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations_deleted_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations_packing_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations_pulls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operations_sync_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vision_model_signatures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vision_scan_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.youtube_connection ENABLE ROW LEVEL SECURITY;

-- --- table: public.admin_audit_logs
CREATE POLICY admin_audit_logs_delete_deny ON public.admin_audit_logs AS PERMISSIVE FOR DELETE TO authenticated USING (false);
CREATE POLICY admin_audit_logs_insert_deny ON public.admin_audit_logs AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY admin_audit_logs_select ON public.admin_audit_logs AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() = 'a'::text));
CREATE POLICY admin_audit_logs_update_deny ON public.admin_audit_logs AS PERMISSIVE FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
-- --- table: public.archive_events
CREATE POLICY silio_arch_events_select ON public.archive_events AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() = 'a'::text));
-- --- table: public.archive_kv
CREATE POLICY silio_arch_kv_all ON public.archive_kv AS PERMISSIVE FOR ALL TO authenticated USING ((silio_role() = 'a'::text)) WITH CHECK ((silio_role() = 'a'::text));
-- --- table: public.archive_notifications
CREATE POLICY silio_arch_notif_select ON public.archive_notifications AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() = 'a'::text));
CREATE POLICY silio_arch_notif_update ON public.archive_notifications AS PERMISSIVE FOR UPDATE TO authenticated USING ((silio_role() = 'a'::text)) WITH CHECK ((silio_role() = 'a'::text));
-- --- table: public.archive_rows
CREATE POLICY silio_arch_rows_select ON public.archive_rows AS PERMISSIVE FOR SELECT TO authenticated USING (silio_arch_view());
-- --- table: public.archive_years
CREATE POLICY silio_arch_years_select ON public.archive_years AS PERMISSIVE FOR SELECT TO authenticated USING (silio_arch_view());
-- --- table: public.chat_attachments
CREATE POLICY chat_attachments_insert ON public.chat_attachments AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((uploaded_by = auth.uid()) AND chat_can_read(room_id)));
CREATE POLICY chat_attachments_read ON public.chat_attachments AS PERMISSIVE FOR SELECT TO authenticated USING (chat_can_read(room_id));
-- --- table: public.chat_messages
CREATE POLICY chat_messages_insert ON public.chat_messages AS PERMISSIVE FOR INSERT TO public WITH CHECK (((sender_id = auth.uid()) AND chat_can_read(room_id) AND chat_can_post(auth.uid())));
CREATE POLICY chat_messages_read ON public.chat_messages AS PERMISSIVE FOR SELECT TO authenticated USING (chat_can_read(room_id));
-- --- table: public.chat_reads
CREATE POLICY chat_reads_own ON public.chat_reads AS PERMISSIVE FOR ALL TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));
-- --- table: public.chat_room_members
CREATE POLICY chat_members_read ON public.chat_room_members AS PERMISSIVE FOR SELECT TO authenticated USING (chat_can_read(room_id));
-- --- table: public.chat_rooms
CREATE POLICY chat_rooms_read ON public.chat_rooms AS PERMISSIVE FOR SELECT TO authenticated USING (chat_can_read(id));
-- --- table: public.daily
CREATE POLICY silio_delete ON public.daily AS PERMISSIVE FOR DELETE TO authenticated USING (silio_can('daily'::text, 'delete'::text, (((data -> 'b'::text) IS NOT NULL) AND (jsonb_typeof((data -> 'b'::text)) <> 'null'::text))));
CREATE POLICY silio_insert ON public.daily AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can('daily'::text, 'write'::text));
CREATE POLICY silio_select ON public.daily AS PERMISSIVE FOR SELECT TO authenticated USING (silio_tab_visible('daily'::text));
CREATE POLICY silio_update ON public.daily AS PERMISSIVE FOR UPDATE TO authenticated USING (silio_can('daily'::text, 'write'::text)) WITH CHECK (silio_can('daily'::text, 'write'::text));
-- --- table: public.drive_job_files
CREATE POLICY silio_drive_files_select ON public.drive_job_files AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() = 'a'::text));
-- --- table: public.drive_jobs
CREATE POLICY silio_drive_jobs_select ON public.drive_jobs AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() = 'a'::text));
-- --- table: public.drive_prune_log
CREATE POLICY silio_prune_log_select ON public.drive_prune_log AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() = 'a'::text));
-- --- table: public.log
CREATE POLICY silio_delete ON public.log AS PERMISSIVE FOR DELETE TO authenticated USING (silio_can('log'::text, 'delete'::text, (((data -> 'b'::text) IS NOT NULL) AND (jsonb_typeof((data -> 'b'::text)) <> 'null'::text))));
CREATE POLICY silio_insert ON public.log AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can('log'::text, 'write'::text));
CREATE POLICY silio_select ON public.log AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() IS NOT NULL));
CREATE POLICY silio_update ON public.log AS PERMISSIVE FOR UPDATE TO authenticated USING (silio_can('log'::text, 'write'::text)) WITH CHECK (silio_can('log'::text, 'write'::text));
-- --- table: public.logins
CREATE POLICY silio_logins_delete ON public.logins AS PERMISSIVE FOR DELETE TO authenticated USING (silio_can('logins'::text, 'delete'::text));
CREATE POLICY silio_logins_insert ON public.logins AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can('logins'::text, 'write'::text));
CREATE POLICY silio_logins_select ON public.logins AS PERMISSIVE FOR SELECT TO authenticated USING (((silio_role() = 'a'::text) OR COALESCE(silio_verdict('acc.logins'::text), false)));
-- --- table: public.models
CREATE POLICY silio_delete ON public.models AS PERMISSIVE FOR DELETE TO authenticated USING (silio_can('models'::text, 'delete'::text, (((data -> 'b'::text) IS NOT NULL) AND (jsonb_typeof((data -> 'b'::text)) <> 'null'::text))));
CREATE POLICY silio_insert ON public.models AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can('models'::text, 'write'::text));
CREATE POLICY silio_select ON public.models AS PERMISSIVE FOR SELECT TO authenticated USING (silio_tab_visible('short'::text));
CREATE POLICY silio_update ON public.models AS PERMISSIVE FOR UPDATE TO authenticated USING (silio_can('models'::text, 'write'::text)) WITH CHECK (silio_can('models'::text, 'write'::text));
-- --- table: public.operations_audit_logs
CREATE POLICY ops_logs_delete ON public.operations_audit_logs AS PERMISSIVE FOR DELETE TO authenticated USING (((silio_role() = 'a'::text) OR silio_can_ops('ops.delete'::text)));
CREATE POLICY ops_logs_insert ON public.operations_audit_logs AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can_ops('read'::text));
CREATE POLICY ops_logs_select ON public.operations_audit_logs AS PERMISSIVE FOR SELECT TO authenticated USING (silio_can_ops('read'::text));
CREATE POLICY ops_logs_update_deny ON public.operations_audit_logs AS PERMISSIVE FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
-- --- table: public.operations_batches
CREATE POLICY ops_batches_delete ON public.operations_batches AS PERMISSIVE FOR DELETE TO authenticated USING (((silio_role() = 'a'::text) OR silio_can_ops('ops.delete'::text)));
CREATE POLICY ops_batches_insert ON public.operations_batches AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can_ops('ops.pulls.post'::text));
CREATE POLICY ops_batches_select ON public.operations_batches AS PERMISSIVE FOR SELECT TO authenticated USING (silio_can_ops('read'::text));
CREATE POLICY ops_batches_update ON public.operations_batches AS PERMISSIVE FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
-- --- table: public.operations_deleted_records
CREATE POLICY ops_deleted_delete ON public.operations_deleted_records AS PERMISSIVE FOR DELETE TO authenticated USING ((silio_can_ops('ops.pulls.add'::text) OR silio_can_ops('ops.delete'::text)));
CREATE POLICY ops_deleted_insert ON public.operations_deleted_records AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((silio_can_ops('ops.pulls.add'::text) OR silio_can_ops('ops.delete'::text)));
CREATE POLICY ops_deleted_select ON public.operations_deleted_records AS PERMISSIVE FOR SELECT TO authenticated USING (silio_can_ops('read'::text));
CREATE POLICY ops_deleted_update ON public.operations_deleted_records AS PERMISSIVE FOR UPDATE TO authenticated USING ((silio_can_ops('ops.pulls.add'::text) OR silio_can_ops('ops.delete'::text))) WITH CHECK ((silio_can_ops('ops.pulls.add'::text) OR silio_can_ops('ops.delete'::text)));
-- --- table: public.operations_packing_cards
CREATE POLICY ops_cards_delete ON public.operations_packing_cards AS PERMISSIVE FOR DELETE TO authenticated USING (silio_can_ops('ops.card.delete'::text));
CREATE POLICY ops_cards_insert ON public.operations_packing_cards AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can_ops('ops.packing.create'::text));
CREATE POLICY ops_cards_select ON public.operations_packing_cards AS PERMISSIVE FOR SELECT TO authenticated USING (silio_can_ops('read'::text));
CREATE POLICY ops_cards_update ON public.operations_packing_cards AS PERMISSIVE FOR UPDATE TO authenticated USING (silio_can_ops('ops.packing.edit'::text)) WITH CHECK (silio_can_ops('ops.packing.edit'::text));
-- --- table: public.operations_pulls
CREATE POLICY ops_pulls_delete ON public.operations_pulls AS PERMISSIVE FOR DELETE TO authenticated USING ((((posting_status <> 'posted'::text) AND silio_can_ops('ops.delete'::text)) OR (silio_role() = 'a'::text)));
CREATE POLICY ops_pulls_insert ON public.operations_pulls AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can_ops('ops.pulls.add'::text));
CREATE POLICY ops_pulls_select ON public.operations_pulls AS PERMISSIVE FOR SELECT TO authenticated USING (silio_can_ops('read'::text));
CREATE POLICY ops_pulls_update ON public.operations_pulls AS PERMISSIVE FOR UPDATE TO authenticated USING (((posting_status <> 'posted'::text) AND silio_can_ops('ops.pulls.edit'::text))) WITH CHECK (((posting_status <> 'posted'::text) AND silio_can_ops('ops.pulls.edit'::text)));
-- --- table: public.operations_sync_log
CREATE POLICY ops_sync_delete_deny ON public.operations_sync_log AS PERMISSIVE FOR DELETE TO authenticated USING (false);
CREATE POLICY ops_sync_insert ON public.operations_sync_log AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can_ops('read'::text));
CREATE POLICY ops_sync_select ON public.operations_sync_log AS PERMISSIVE FOR SELECT TO authenticated USING (silio_can_ops('read'::text));
CREATE POLICY ops_sync_update_deny ON public.operations_sync_log AS PERMISSIVE FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
-- --- table: public.plog
CREATE POLICY silio_plog_all ON public.plog AS PERMISSIVE FOR ALL TO authenticated USING ((silio_role() = 'a'::text)) WITH CHECK ((silio_role() = 'a'::text));
-- --- table: public.roles
CREATE POLICY silio_roles_select ON public.roles AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() IS NOT NULL));
CREATE POLICY silio_roles_write ON public.roles AS PERMISSIVE FOR ALL TO authenticated USING ((silio_role() = 'a'::text)) WITH CHECK ((silio_role() = 'a'::text));
-- --- table: public.settings
CREATE POLICY silio_delete ON public.settings AS PERMISSIVE FOR DELETE TO authenticated USING (silio_can('settings'::text, 'delete'::text, (((data -> 'b'::text) IS NOT NULL) AND (jsonb_typeof((data -> 'b'::text)) <> 'null'::text))));
CREATE POLICY silio_insert ON public.settings AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can('settings'::text, 'write'::text));
CREATE POLICY silio_select ON public.settings AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_role() IS NOT NULL));
CREATE POLICY silio_update ON public.settings AS PERMISSIVE FOR UPDATE TO authenticated USING (silio_can('settings'::text, 'write'::text)) WITH CHECK (silio_can('settings'::text, 'write'::text));
-- --- table: public.summary
CREATE POLICY silio_delete ON public.summary AS PERMISSIVE FOR DELETE TO authenticated USING (silio_can('summary'::text, 'delete'::text, (((data -> 'b'::text) IS NOT NULL) AND (jsonb_typeof((data -> 'b'::text)) <> 'null'::text))));
CREATE POLICY silio_insert ON public.summary AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (silio_can('summary'::text, 'write'::text));
CREATE POLICY silio_select ON public.summary AS PERMISSIVE FOR SELECT TO authenticated USING (silio_tab_visible('sum'::text));
CREATE POLICY silio_update ON public.summary AS PERMISSIVE FOR UPDATE TO authenticated USING (silio_can('summary'::text, 'write'::text)) WITH CHECK (silio_can('summary'::text, 'write'::text));
-- --- table: public.users
CREATE POLICY silio_users_delete ON public.users AS PERMISSIVE FOR DELETE TO authenticated USING ((silio_role() = 'a'::text));
CREATE POLICY silio_users_insert ON public.users AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((silio_is_super_admin() OR ((silio_role() = 'a'::text) AND (role <> 'a'::text) AND (NOT COALESCE(is_super_admin, false)))));
CREATE POLICY silio_users_select ON public.users AS PERMISSIVE FOR SELECT TO authenticated USING (((id = auth.uid()) OR (silio_role() = 'a'::text)));
CREATE POLICY silio_users_update ON public.users AS PERMISSIVE FOR UPDATE TO authenticated USING ((silio_role() = 'a'::text)) WITH CHECK ((silio_role() = 'a'::text));
-- --- table: public.vision_scan_logs
CREATE POLICY ops_vision_delete ON public.vision_scan_logs AS PERMISSIVE FOR DELETE TO authenticated USING (((silio_role() = 'a'::text) OR silio_can_ops('ops.delete'::text)));
CREATE POLICY silio_vision_logs_select ON public.vision_scan_logs AS PERMISSIVE FOR SELECT TO authenticated USING ((silio_can_vision() AND ((silio_role() = 'a'::text) OR (user_id = auth.uid()))));
