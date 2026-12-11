-- CUT SILIO — triggers

CREATE TRIGGER silio_protect_cycles BEFORE UPDATE OF data ON public.models FOR EACH ROW EXECUTE FUNCTION silio_protect_cycles();

CREATE TRIGGER trg_silio_protect_model_images BEFORE INSERT OR UPDATE ON public.models FOR EACH ROW EXECUTE FUNCTION silio_protect_model_images();

CREATE TRIGGER ops_protect_pulls_trg BEFORE UPDATE ON public.operations_pulls FOR EACH ROW EXECUTE FUNCTION ops_protect_posted_records();

CREATE TRIGGER ops_pulls_block_deleted BEFORE INSERT ON public.operations_pulls FOR EACH ROW EXECUTE FUNCTION ops_block_deleted_pull_insert();

CREATE TRIGGER trg_silio_protect_super_admin BEFORE DELETE OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION silio_protect_super_admin();

-- ===== trigger on auth.users: creates the matching public.users row for every new account =====
-- (function public.silio_handle_new_user() is created in 02_functions.sql)
CREATE TRIGGER silio_new_user_trigger AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.silio_handle_new_user();
