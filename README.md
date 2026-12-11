# CUT SILIO — الحزمة الكاملة / Complete package

آخر تحديث: 2026-12-06 · مشروع Supabase: `fahcvqybjtgeyrgtcvrp` · الموقع: https://silio-v7.pages.dev
Last update: 2026-12-06 · Supabase project: `fahcvqybjtgeyrgtcvrp` · Live site: https://silio-v7.pages.dev

هذه الحزمة تحتوي البرنامج كاملًا: كل ملفات الواجهة، مخطط قاعدة البيانات، الدوال، الصلاحيات (RLS وGRANT)، دوال الخادم (Edge Functions)، وبيانات التهيئة. لا تحتوي أي مفتاح سري أو كلمة مرور.
This package contains the whole program: every front-end file, the database schema, functions, RLS policies and grants, the server (Edge) functions, and the seed data. It contains no secret key, token or password.

---

## المستودع والنشر التلقائي / Repository and auto-deploy

- المستودع / Repository: https://github.com/darkanimearabia/silio-site
- الموقع الحي / Live site: https://silio-v7.pages.dev

المستودع يحتوي المشروع كاملًا: الواجهة كما تُقدَّم، قاعدة البيانات، ودوال الخادم.
The repository holds the whole project: the front-end exactly as served, the database and the server functions.

**النشر:** أي تعديل يُرفع على فرع `main` يُنشر على مشروع Cloudflare Pages الحالي `silio-v7` عبر GitHub Actions (`.github/workflows/deploy.yml`)، ويرفع ملفات الواجهة فقط.
**Deploy:** every push to `main` deploys to the existing Cloudflare Pages project `silio-v7` through GitHub Actions (`.github/workflows/deploy.yml`); it uploads the front-end files only.

**الأسرار / Secrets:** تُضبط في Settings → Secrets and variables → Actions باسم `CLOUDFLARE_API_TOKEN` و`CLOUDFLARE_ACCOUNT_ID`. لا تُكتب أي مفاتيح داخل الملفات، و`.env` مستثنى في `.gitignore`. إلى أن يُضاف المفتاح، خطوة النشر تُتخطّى بهدوء.
**Secrets:** set in Settings → Secrets and variables → Actions as `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. No key ever lives in a file; `.env` is ignored. Until the token is added, the deploy step skips quietly.

---

## ١) خريطة الملفات / File map

### الواجهة (تُقدَّم كما هي — لا بناء ولا تجميع) / Front-end (served as-is, no build step)
| ملف / File | الوصف / What it is |
|---|---|
| `index.html` | نقطة الدخول الوحيدة. كل الشاشات داخلها. / The single entry point; all screens live here. |
| `supabase-config.js` | إعدادات الاتصال: `SUPABASE_URL` + المفتاح العام (publishable/anon). ليس مفتاح خدمة. غيّره لو نشرت على مشروع آخر. / Connection config: URL + publishable (anon) key. Not a service key. Change it for another project. |
| `supabase-backend.js` | طبقة الاتصال بـ Supabase (قراءة/كتابة/مصادقة). / Supabase data layer. |
| `silio-hub.js` / `silio-hub.css` | بوابة الدخول الموحدة (اختيار النظام). / Unified entry hub. |
| `silio-operations.js` / `silio-operations.css` | نظام إنتاج القص: الإنتاج اليومي، الملخص، النواقص، الصور، الأذون. / CUT SILIO production system. |
| `operations-engine.js` | محرك حسابات التشغيل (السحب، الترحيل، الباكينج، الكفاءة). / Operations engine. |
| `silio-drive.js` | نافذة النسخ الاحتياطي على جوجل درايف: نسخة كاملة، تصدير نطاق، تصدير نطاق ثم حذفه، حذف موديلات محددة، استعادة. / Drive backup window: full backup, range export, range export+delete, delete selected models, restore. |
| `silio-vision.js` / `silio-vision.css` | الفحص البصري. / Vision scan UI. |
| `silio-archive.js` | الأرشيف. / Archive. |
| `silio-chat.js` / `silio-chat.css` | الشات الداخلي. / Internal chat. |
| `silio-space.js` | مؤشر المساحة. / Space usage. |
| `silio-keys.js`, `silio-prod.js`, `silio-print.js`, `silio-print.css`, `silio-polish.css`, `silio-xlsx.js`, `silio-ext.js` | أدوات مساعدة: اختصارات، إنتاج، طباعة، تنسيق، تصدير Excel، إضافات. / Helpers: shortcuts, production, print, styling, Excel export, extensions. |
| `pwa.js`, `sw.js`, `manifest.json`, `icons/` | تثبيت التطبيق (PWA) وService Worker والأيقونات. / PWA install, service worker, icons. |
| `operations-data/demo-scenarios.js` | بيانات تجريبية للعرض. / Demo scenarios. |
| `operations-assets/` | شعارات وصور أمثلة تستخدمها الشاشات. / Logos and sample images used by the screens. |
| `CHANGELOG.md` | سجل التحديثات بالعربية. / Arabic changelog. |

**للنشر:** ارفع كل ملفات الجذر (وما عدا `database/` و`supabase/` و`README.md`) إلى أي استضافة ثابتة كما هي. حاليًا على Cloudflare Pages بمشروع `silio-v7`.
**To deploy:** upload every root file (everything except `database/`, `supabase/`, `README.md`) to any static host, unchanged. Currently Cloudflare Pages, project `silio-v7`.

### قاعدة البيانات / Database — `database/`
نفّذها بهذا الترتيب في مشروع Supabase فارغ (SQL Editor أو psql). / Run them in this order in an empty Supabase project (SQL Editor or psql).

| ملف / File | المحتوى / Contents |
|---|---|
| `database/01_schema.sql` | الإضافات (extensions)، المتسلسلات، **39 جدولًا** في `public` + جدول `ops_internal.rpc_tx_guard`، بأعمدتها وأنواعها وقيمها الافتراضية، **131 قيدًا** (مفاتيح أساسية وأجنبية وunique وcheck)، و**42 فهرسًا صريحًا** (المجموع 84 مع فهارس القيود). / Extensions, sequences, 39 tables with columns/types/defaults, 131 constraints, 42 explicit indexes (84 total with constraint indexes). |
| `database/02_functions.sql` | **104 دوال** SQL/PLpgSQL بترتيب تبعية صحيح (كل دالة SQL تأتي بعد الدوال التي تناديها). / 104 functions in dependency order. |
| `database/02b_range_functions.sql` | الدالتان المستخدمتان في تصدير/حذف النطاق: `silio_drive_range_tables()` و`silio_drive_range_rows(p_table, p_from, p_to)`. نفس التعريف موجود داخل `02_functions.sql` — أنشئها مرة واحدة فقط. / The two range functions; also present in 02_functions.sql — create once. |
| `database/03_triggers.sql` | **6 Triggers**: خمسة على جداول `public` (حماية دورات الموديل، حماية صور الموديل، حماية السحب، منع المحذوف، حماية المدير الأعلى) وواحد على `auth.users` ينشئ صف `public.users` لكل حساب جديد. / 6 triggers: five on public tables plus one on `auth.users` that creates the matching `public.users` row. |
| `database/04_policies.sql` | تفعيل RLS على كل جدول + **76 سياسة**، واسم الجدول مكتوب في كل سطر. / RLS enable + 76 policies, table named on every line. |
| `database/05_grants.sql` | **432 سطر GRANT**: لكل جدول حسب الدور (anon / authenticated / service_role / postgres)، ثم صلاحيات الدوال (EXECUTE). / 432 GRANT lines: table grants per role, then function EXECUTE grants. |
| `database/06_seed.sql` | بيانات لازمة للتشغيل: صف `roles` (مصفوفة الصلاحيات)، صفّا `settings` (قوائم الصيفي والشتوي)، وإنشاء Buckets التخزين الثلاثة. / Required config rows: one `roles` row, two `settings` rows, the three storage buckets. |
| `database/07_storage_policies.sql` | سياسات `storage.objects` الثلاث (ملفات الشات قراءة/كتابة، وقراءة نسخ الأرشيف للمدير). / The three `storage.objects` policies (chat file read/write, archive read for the owner). |

**تم التحقق:** نُفِّذت ملفات SQL كاملة على schema فارغ داخل نفس المشروع فأنشأت 39 جدولًا و106 دوال و76 سياسة و5 triggers و84 فهرسًا (زائد جدول `ops_internal.rpc_tx_guard` وسياسات التخزين) بلا أخطاء، ثم حُذفت الـ schema التجريبية.
**Verified:** the SQL files were applied in full to an empty schema in the same project and created 39 tables, 106 functions, 76 policies, 5 triggers and 84 indexes (plus `ops_internal.rpc_tx_guard` and the storage policies) with no error; the scratch schemas were then dropped.

### دوال الخادم / Edge Functions — `supabase/functions/<name>/index.ts`
| الدالة / Function | الإصدار / Version | `verify_jwt` | تُستدعى من / Called by | متغيّرات البيئة / Env vars |
|---|---|---|---|---|
| `drive-backup` | 13 | `false` | الواجهة (`silio-drive.js`): نسخ/تصدير/استعادة، حذف الموديلات المحددة | `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, `DRIVE_TOKEN_KEY`, `DRIVE_ROOT_NAME`, `CRON_SECRET` |
| `vision-scan` | 13 | `true` | الواجهة (`silio-vision.js`) | `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `APP_ORIGINS`, `SILIO_TEST` |
| `model-images` | 8 | `true` | رفع/ربط صور الموديلات | `APP_ORIGINS`, `SILIO_TEST` |
| `read-model-image` | 18 | `true` | قراءة صورة موديل (تمرير لموديل الرؤية) | `ANTHROPIC_API_KEY`, `CLAUDE_MODEL` |
| `drive-archive` | 8 | `false` | أرشيف النسخ على درايف | `ARCHIVE_BUCKET`, `PUBLIC_FUNCTION_URL`, `APP_ORIGINS`, `CRON_SECRET`, `SILIO_TEST` |
| `youtube-token` | 4 | `false` | ربط يوتيوب (نفس مفاتيح جوجل) | `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, `DRIVE_TOKEN_KEY` |
| `admin-users` | 20 | `true` | إدارة المستخدمين (يستخدم مفتاح الخدمة) | (يُحقن تلقائيًا: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) |

كل الدوال تحصل تلقائيًا على `SUPABASE_URL` و`SUPABASE_SERVICE_ROLE_KEY` (و`SUPABASE_ANON_KEY` حيث يلزم) من منصة Supabase. الأسرار الأخرى تُضاف يدويًا بأسمائها كما في الجدول — القيم غير موجودة في الحزمة.
All functions receive `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (plus `SUPABASE_ANON_KEY` where needed) from the platform. Every other secret is set by hand under the name in the table; values are not in this package.

---

## ٢) ترتيب التركيب من مشروع فارغ / Stand-up order from an empty project

1. أنشئ مشروع Supabase جديدًا. / Create a new Supabase project.
2. شغّل ملفات `database/` بالترتيب الرقمي: `01_schema.sql` ← `02_functions.sql` ← `02b_range_functions.sql` ← `03_triggers.sql` ← `04_policies.sql` ← `05_grants.sql` ← `06_seed.sql` ← `07_storage_policies.sql`. / Run the `database/` files in numeric order.
3. أنشئ مستخدم المدير: Authentication → Users → Add user (بريد + كلمة مرور)، ثم أدخل صفًا في `public.users` بنفس `id` مع `role = 'a'` و`off = false` (و`is_super_admin = true` لو أردت حماية المدير الأعلى). بدونه ستظهر شاشة «للمالك فقط». / Create the admin user in Auth, then insert a matching `public.users` row with `role='a'`, `off=false`.
4. اضبط الأسرار المذكورة في الجدول أعلاه. / Set the secrets listed above.
5. انشر الدوال السبع: `supabase functions deploy <name> --project-ref <ref>`، واضبط `verify_jwt` كما في الجدول (في `config.toml` أو من لوحة Supabase). / Deploy the seven functions and set `verify_jwt` as listed.
6. اربط جوجل درايف من داخل البرنامج (نافذة النسخ الاحتياطي → «ربط جوجل درايف»)، ويحتاج ذلك OAuth Client من Google Cloud مع Redirect URI: `https://<ref>.supabase.co/functions/v1/drive-backup/oauth`. / Connect Google Drive from inside the app; needs a Google Cloud OAuth client with that redirect URI.
7. عدّل `supabase-config.js` بعنوان المشروع الجديد ومفتاحه العام، ثم ارفع الواجهة. / Point `supabase-config.js` at the new project and upload the front-end.

---

## ٣) ما لا يمكن استخراجه من الحزمة / What cannot be reconstructed from this package

1. **حسابات الدخول وكلمات المرور** — مستخدمو Supabase Auth (البريد/كلمة المرور) لا تُصدَّر هنا. لا بد من إنشائهم، ثم صف مقابل في `public.users`. / Auth users and passwords: not included; must be created.
2. **بيانات الإنتاج الفعلية** — الحزمة مخطط + بيانات تهيئة فقط، وليست نسخة من بياناتك (الموديلات، السحب، الدفعات، السجلات). نسخ البيانات موجودة في فولدرات Google Drive. / Real production rows: not included (schema + seed only). Data backups live in Google Drive folders.
3. **قيم الأسرار** — `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, `DRIVE_TOKEN_KEY`, `CRON_SECRET`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `CLAUDE_MODEL`, `APP_ORIGINS`, `ARCHIVE_BUCKET`, `PUBLIC_FUNCTION_URL`, `SILIO_TEST`, `DRIVE_ROOT_NAME`: الأسماء فقط. / Secret values: names only.
4. **ربط جوجل درايف نفسه** — رمز التحديث مشفَّر في جدول `drive_connection`؛ يُعاد الربط من داخل البرنامج بزر «ربط جوجل درايف». / The Drive connection (encrypted refresh token in `drive_connection`) must be re-established in-app.
5. **محتويات التخزين** — Buckets `model-images` و`archive-backups` و`chat-files` تُنشأ فارغة؛ الصور والملفات نفسها ليست في الحزمة. / Storage objects: buckets are created empty; the images and files themselves are not included.
6. **بيانات الجداول غير التهيئة** — `users`, `logins`, `roles` (صف واحد فقط)، `settings` (صفّا الموسمين)، `models`, `daily`, `summary`, `operations_*`, `vision_*`, `archive_*`, `chat_*`, `drive_*`: فارغة. / All other tables start empty.
7. **جدولة دورية (pg_cron)** — لا توجد أي مهمة مجدولة في المشروع وقت التصدير (`cron.job` فارغ)؛ النسخ التلقائي كل ٦ أشهر يُشغَّل من الخارج أو يدويًا. / No pg_cron jobs existed at export time; the six-month automatic backup is triggered externally or by hand.
8. **مفتاح الخدمة (service_role)** — غير موجود ولن يكون؛ Supabase يولّده لمشروعك. / Service-role key: never included; Supabase issues your own.
9. **مفتاح المشروع العام** — `supabase-config.js` يحتوي المفتاح العام (publishable) للمشروع الحالي، وهو مفتاح يُرسَل للمتصفح أصلًا؛ استبدله بمفتاح مشروعك. / `supabase-config.js` carries the current project's publishable key (it is browser-facing by design); replace it with yours.

---

## ٤) ملاحظات تشغيلية / Operational notes
- كل عمليات الحذف في نافذة الدرايف تبدأ بتصدير إلى درايف ثم التحقق من البصمة (sha256) ثم مطابقة العدد، ثم تأكيد بالكتابة. لو فشل أي شرط لا يُحذف شيء. / Every delete in the Drive window exports first, verifies by sha256, matches row counts, then asks for a typed confirmation. If any check fails, nothing is deleted.
- المستخدمون وسجل الدخول لا تُمس أبدًا من أي مسار حذف. / Users and login records are never touched by any delete path.
- `models` لا تُحذف بحذف النطاق (لا تاريخ لها)، وتُحذف فقط من قسم «حذف موديلات محددة» بتحديد صريح. / `models` is never deleted by range delete; only by the explicit per-model section.
