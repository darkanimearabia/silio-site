// Supabase Edge Function: read-model-image  (يقرأ صورة موديل بالذكاء الاصطناعي على مرحلتين)
// النشر:  supabase secrets set ANTHROPIC_API_KEY=sk-ant-...   ثم   supabase functions deploy read-model-image
// المفتاح يبقى سراً على الخادم فقط. الدالة تقبل المستخدمين المسجلين فقط (وليس مفتاح anon العام).
const MODEL = Deno.env.get('CLAUDE_MODEL') || 'claude-sonnet-5-5';
const CORS = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
const json = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {...CORS, 'Content-Type': 'application/json'}});
const S = (d) => ({type: ['string', 'null'], description: d});
const ROW = {type: 'object', additionalProperties: false,
  required: ['model_code','product_type','piece','shirt_color','pants_color','size','qty','qty_scope','source_text','uncertain','note'],
  properties: {
    model_code: S('رقم الموديل كما هو مكتوب حرفياً، وليس رقم الطلب أو أمر التشغيل'),
    product_type: S('نوع المنتج المذكور صراحة (تيشيرت/بنطلون/ترينج/...)'),
    piece: {enum: ['تيشرت','بنطلون','مجموعة','أخرى'], description: 'القطعة التي يخصها هذا السطر'},
    shirt_color: S('لون التيشيرت فقط، وإلا null'), pants_color: S('لون البنطلون فقط، وإلا null'),
    size: S('المقاس إن كان لازماً للتمييز، وإلا null'),
    qty: {type: ['integer','null'], description: 'كمية هذا السطر فقط، وليس الإجمالي. null إن لم تُقرأ بوضوح'},
    qty_scope: {enum: ['component','group','unknown'], description: 'component=كمية قطعة، group=كمية الترينج كاملاً'},
    source_text: {type: 'string', description: 'نص السطر الأصلي كما يظهر في الصورة'},
    uncertain: {type: 'boolean'}, note: S('سبب عدم التأكد إن وُجد')}};
const TOOL = {name: 'submit_extraction', description: 'سلّم نتيجة الاستخراج المنظمة',
  input_schema: {type: 'object', additionalProperties: false, required: ['readable','issues','rows'],
    properties: {readable: {type: 'boolean', description: 'false إذا كانت الصورة غير واضحة أو ناقصة بحيث لا يمكن الاعتماد عليها'},
      issues: {type: 'array', items: {type: 'string'}}, rows: {type: 'array', items: ROW}}}};
const RULES = `أنت مدقق بيانات إنتاج ملابس. استخرج من الصورة فقط: رقم الموديل، نوع المنتج، القطعة، لون التيشيرت، لون البنطلون، الكمية المطلوبة لكل سطر، والمقاس إن لزم. لا تستخرج أسعاراً أو أسماء أشخاص أو ملاحظات عامة.
قواعد صارمة: لا تخترع رقماً أو لوناً أو كمية غير مكتوبة. لا تخمّن ما نقص: ضع null وuncertain=true مع سبب. لا تخلط رقم الموديل برقم الطلب/أمر التشغيل. لا تخلط الإجمالي بكمية اللون الواحد، ولا تجمع ألواناً مختلفة في سطر. لا تكرر أي سطر. حافظ على الأرقام كما تظهر.
تيشيرت: لون التيشيرت فقط وpants_color=null. بنطلون: العكس. ترينج: سطر مستقل لكل مكوّن؛ وإذا كانت الكمية للترينج كاملاً فاجعل piece='مجموعة' وqty_scope='group' ولا تكررها على المكونين.
إن كانت الصورة غير واضحة أو مقطوعة أو فيها كميات غير مقروءة فاجعل readable=false أو uncertain=true بدل التخمين. إن وُجد أكثر من تفسير فاعتبره غير مؤكد. صورة تحتوي عدة موديلات: لكل موديل سطوره. إن لم يوجد شيء قابل للاستخراج فأعد rows فارغة.`;
async function claude(content) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {method: 'POST',
    headers: {'x-api-key': Deno.env.get('ANTHROPIC_API_KEY') || '', 'anthropic-version': '2023-06-01', 'content-type': 'application/json'},
    body: JSON.stringify({model: MODEL, max_tokens: 8000, system: RULES, tools: [TOOL], tool_choice: {type: 'tool', name: 'submit_extraction'}, messages: [{role: 'user', content}]})});
  if (!r.ok) throw new Error('claude_' + r.status);
  const b = ((await r.json()).content || []).find((x) => x.type === 'tool_use');
  if (!b || !b.input || !Array.isArray(b.input.rows)) throw new Error('bad_output');
  return b.input;
}
const clean = (o) => ({readable: !!o.readable, issues: (o.issues || []).slice(0, 10).map(String),
  rows: o.rows.slice(0, 300).map((r) => ({...r, qty: Number.isInteger(r.qty) && r.qty >= 0 ? r.qty : null}))});
export async function handler(req) {
  if (req.method === 'OPTIONS') return new Response('ok', {headers: CORS});
  if (req.method !== 'POST') return json({error: 'method'}, 405);
  try { // يجب أن يكون المستخدم مسجلاً (التوقيع يتحقق منه Supabase، ونتحقق هنا من الدور)
    const t = (req.headers.get('authorization') || '').replace(/^Bearer /i, '').split('.')[1];
    const role = JSON.parse(atob(t.replace(/-/g, '+').replace(/_/g, '/'))).role;
    if (role !== 'authenticated') return json({error: 'سجّل الدخول أولاً'}, 401);
  } catch (_) { return json({error: 'سجّل الدخول أولاً'}, 401); }
  let body; try { body = await req.json(); } catch (_) { return json({error: 'طلب غير صالح'}, 400); }
  const im = body && body.image;
  if (!im || !['image/jpeg','image/png','image/webp'].includes(im.media_type) || typeof im.data !== 'string' || im.data.length > 7e6) return json({error: 'صورة غير صالحة أو كبيرة جداً'}, 400);
  const img = {type: 'image', source: {type: 'base64', media_type: im.media_type, data: im.data}};
  try {
    const draft = clean(await claude([img, {type: 'text', text: 'المرحلة 1: اقرأ الصورة واستخرج كل الصفوف المطلوبة.'}]));
    if (!draft.readable || !draft.rows.length) return json({...draft, passes: 1});
    const fin = clean(await claude([img, {type: 'text', text: 'المرحلة 2 (مراجعة): هذه مسودة مستخرجة:\n' + JSON.stringify(draft.rows) +
      '\nقارنها سطراً بسطر مع الصورة الأصلية: تحقق من كل صف ورقم الموديل والقطعة واللون والكمية، وأضف أي صف سقط، واحذف أي صف مكرر أو غير موجود في الصورة، وصحّح الأخطاء. ضع uncertain=true لكل ما لا يمكنك تأكيده من الصورة نفسها. أعد القائمة النهائية الكاملة.'}]));
    return json({readable: draft.readable && fin.readable, issues: [...draft.issues, ...fin.issues], rows: fin.rows, passes: 2, draft_count: draft.rows.length});
  } catch (e) { return json({error: 'تعذّرت القراءة بالذكاء الاصطناعي (' + e.message + ')'}, 502); }
}
if (typeof Deno !== 'undefined' && Deno.serve) Deno.serve(handler);
