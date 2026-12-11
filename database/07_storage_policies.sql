-- CUT SILIO — policies on storage.objects (chat files + archive backups)
-- Run after 02_functions.sql (they call public.chat_can_read, public.chat_path_room, public.silio_role).

-- --- storage.objects
CREATE POLICY chat_files_insert ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'chat-files'::text) AND (owner = auth.uid()) AND chat_can_read(chat_path_room(name))));

CREATE POLICY chat_files_read ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'chat-files'::text) AND chat_can_read(chat_path_room(name))));

CREATE POLICY silio_arch_obj_select ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'archive-backups'::text) AND (silio_role() = 'a'::text) AND (COALESCE((storage.foldername(name))[1], ''::text) <> '_staging'::text)));
