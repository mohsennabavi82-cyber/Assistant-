const encoder = new TextEncoder();
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const BOT_USERNAME = "MassistantNbot";
const FUNCTION_URL = `${SUPABASE_URL}/functions/v1/telegram-bot`;
const DASHBOARD_URL = "https://mohsennabavi82-cyber.github.io/Assistant-/LIFEOS-dark2.html";
let webhookReady = false;

const allowedOrigins = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://mohsennabavi82-cyber.github.io",
]);

function corsHeaders(origin: string | null) {
  const headers = new Headers({
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  });
  if (origin && allowedOrigins.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

function json(data: unknown, status = 200, origin: string | null = null) {
  const headers = corsHeaders(origin);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { status, headers });
}

async function hash(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function webhookSecret() {
  return await hash(`lifeos-telegram-webhook:${BOT_TOKEN}`);
}

function dbHeaders(extra: Record<string, string> = {}) {
  return {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function db(path: string, init: RequestInit = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: dbHeaders(init.headers as Record<string, string> | undefined),
  });
  const body = await response.text();
  if (!response.ok && body.includes("lifeos_conflict"))throw new Error("lifeos_conflict");
  if (!response.ok) throw new Error(`Database request failed (${response.status})`);
  return body ? JSON.parse(body) : null;
}

async function telegram(method: string, body: Record<string, unknown>) {
  if (!BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`Telegram ${method} failed`);
  return result.result;
}

async function authenticate(req: Request) {
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? (() => {
    try { return JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}").default; }
    catch { return ""; }
  })();
  if (!anonKey) return null;
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: authorization },
  });
  if (!response.ok) return null;
  const user = await response.json();
  return typeof user.id === "string" ? user.id as string : null;
}

async function registerWebhook() {
  const result = await telegram("setWebhook", {
    url: FUNCTION_URL,
    secret_token: await webhookSecret(),
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
  });
  webhookReady = true;
  return result;
}

async function ensureWebhookRegistered() {
  if (!webhookReady) await registerWebhook();
}

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function createLink(userId: string) {
  if (!BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured in Supabase Secrets");
  await registerWebhook();
  const code = newCode();
  const codeHash = await hash(code);
  const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await db("lifeos_telegram_links?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      user_id: userId,
      link_code_hash: codeHash,
      link_code_expires_at: expires,
      updated_at: new Date().toISOString(),
    }),
  });
  return `https://t.me/${BOT_USERNAME}?start=${code}`;
}

const MAIN_KEYBOARD = {
  keyboard: [
    [{ text: "📋 کارهای باز" }, { text: "➕ کار جدید" }, { text: "✅ تکمیل کار" }],
    [{ text: "⏰ یادآور" }, { text: "📝 یادداشت" }, { text: "🧠 یادداشت‌ها" }],
    [{ text: "🗓 تقویم" }, { text: "📌 رویداد" }, { text: "🔎 تحقیق" }],
    [{ text: "📊 گزارش" }, { text: "🏠 داشبورد من" }, { text: "ℹ️ راهنما" }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  input_field_placeholder: "پیام یا سؤال بنویس…",
};
const PRIVATE_CHAT_IDS = new Set<number>();
const PRIVATE_KEYBOARD = {
  ...MAIN_KEYBOARD,
  keyboard: [
    ...MAIN_KEYBOARD.keyboard,
    [{ text: "📲 ورود مستقیم به LIFEOS", web_app: { url: DASHBOARD_URL } }],
  ],
};

const ADD_TASK_PROMPT = "✍️ عنوان کار جدید را بفرست:";
const ADD_REMINDER_PROMPT = "⏰ یادآور را طبیعی بنویس: «فردا ساعت ۵ عصر یادم بنداز کتابم رو ببرم» یا «۱۱ آذر ساعت ۳ یادم بنداز برم بانک».\nیا این قالب را بفرست: عنوان | YYYY-MM-DD | HH:MM\nساعت بر اساس زمان تهران است؛ ساعت ۱ تا ۶ بدون صبح/عصر، عصر در نظر گرفته می‌شود.";
const ADD_EVENT_PROMPT = "📌 رویداد را طبیعی بنویس؛ مثلاً «فردا ساعت ۵ جلسه با علی دارم» یا «۱۱ آذر ساعت ۱۵:۳۰ وقت دکتر دارم». برای ثبت دقیق هم می‌توانی بفرستی: عنوان | YYYY-MM-DD | HH:MM. اعلان رویداد سر ساعت به همین چت تلگرام می‌آید.";
const ADD_NOTE_PROMPT = "📝 یادداشت را این‌طور بفرست: عنوان | متن یادداشت";
const RESEARCH_PROMPT = "🔎 پرسشت را برای جست‌وجوی زنده بفرست؛ برای هر درخواست حداکثر یک جست‌وجو انجام می‌شود. هزینهٔ Exa در OpenRouter حدود ۰٫۰۰۷ دلار برای هر جست‌وجوی انجام‌شده است و از اعتبار OpenRouter کم می‌شود:";

async function sendMessage(chatId: number, text: string, extra: Record<string, unknown> = {}) {
  await telegram("sendMessage", {
    chat_id: chatId,
    text,
    ...extra,
    reply_markup: extra.reply_markup ?? (PRIVATE_CHAT_IDS.has(chatId) ? PRIVATE_KEYBOARD : MAIN_KEYBOARD),
  });
}

async function sendWelcomeMessage(chatId: number, linked: boolean) {
  const text = linked
    ? "<b>سلام، خوش برگشتی به LIFEOS 👋</b>\n<blockquote>دستیار شخصی تو برای مرتب‌کردن کارها و برنامه‌های روزانه 🌱</blockquote>\n✅ حسابت به داشبورد متصل است.\n🎙 ویس خصوصی با Groq به متن تبدیل می‌شود و فرمان روشن را خودکار ثبت می‌کنم.\n\n<b>از منوی پایین استفاده کن:</b>\n📋 کارهای باز و کار جدید\n⏰ یادآورها و 📝 یادداشت‌ها\n🗓 تقویم، رویداد و گزارش\n\nهر سؤال یا درخواستی داشتی، همین‌جا برام بنویس."
    : "<b>سلام! به LIFEOS خوش اومدی 👋</b>\n<blockquote>یک همراه ساده برای برنامه‌ریزی، یادآوری و ثبت ایده‌ها 🌱</blockquote>\n\nبرای شروع، از داشبورد LIFEOS گزینهٔ <b>اتصال حساب به تلگرام</b> را بزن و بعد لینک را باز کن و Start را انتخاب کن.\n\nبعد از اتصال، دکمه‌های مدیریت کارها و یادداشت‌ها همین‌جا در دسترست هستند.\n\n🏠 با دکمهٔ «داشبورد من» هم هر وقت خواستی به برنامه برگرد.";
  await sendMessage(chatId, text, { parse_mode: "HTML" });
}

async function sendDashboardButton(chatId: number) {
  const directButton = PRIVATE_CHAT_IDS.has(chatId)
    ? { text: "📲 ورود مستقیم به LIFEOS", web_app: { url: DASHBOARD_URL } }
    : { text: "🏠 بازکردن داشبورد LIFEOS", url: DASHBOARD_URL };
  await telegram("sendMessage", {
    chat_id: chatId,
    text: "برای ورود به LIFEOS روی دکمه بزن. می‌توانی با حساب ایمیل خودت وارد شوی.",
    reply_markup: {
      inline_keyboard: [[directButton], [{ text: "🌐 نسخهٔ وب داشبورد", url: DASHBOARD_URL }]],
    },
  });
}

async function measuredFetch(service:"groq_text"|"groq_voice"|"openrouter",target:string,options:RequestInit){
  const res=await fetch(target,options);
  const write=async()=>{
    const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const read=(name:string)=>{
      const value=res.headers.get("x-ratelimit-"+name+"-requests");
      return value&&/^\d+$/.test(value)&&Number.isSafeInteger(+value)?+value:null;
    };
    const result=await fetch(Deno.env.get("SUPABASE_URL")+"/rest/v1/rpc/lifeos_record_provider",{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(4000),
      headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},
      body:JSON.stringify({p_service:service,p_ok:res.ok,p_limit:service==="openrouter"?null:read("limit"),p_remaining:service==="openrouter"?null:read("remaining")})
    });
    if(!result.ok)console.warn("provider meter status",result.status);
    await result.body?.cancel();
  };
  const task=write().catch(()=>console.warn("provider meter unavailable"));
  const runtime=(globalThis as any).EdgeRuntime;
  if(runtime?.waitUntil)runtime.waitUntil(task);
  else await task;
  return res;
}
async function answerWithOpenRouter(userId:string, prompt: string, forceWebSearch = false) {
  if(!await db("rpc/lifeos_ai_allow",{method:"POST",body:JSON.stringify({p_user:userId})}))return "سقف استفاده از هوش مصنوعی ۵ درخواست در دقیقه و ۳۰ درخواست در روز است. بعداً دوباره امتحان کن.";
  const apiKey = Deno.env.get("OPENROUTER_API_KEY");
  const backupKey=Deno.env.get("GROQ_API_KEY")?.trim();
  const webSearch = forceWebSearch || /امروز|الان|فعلی|جدیدترین|آخرین|اخبار|قیمت|آب.?و.?هوا|وضعیت|جست.?وجو|سرچ|تحقیق|هفته.?ی جاری|current|latest|today|news|price|weather|search|research/i.test(prompt);
  const requestBody: Record<string, unknown> = {
    model: "openrouter/free",
    max_tokens: 500,
    temperature: 0.4,
    messages: [
      {
        role: "system",
        content: webSearch
          ? "تو دستیار LIFEOS هستی. پاسخ را به فارسی روان، مفید و متناسب با سن نوجوان بده. از محتوای بزرگسالانه و راهنمایی خطرناک پرهیز کن. برای اطلاعات روز یا درخواست تحقیق حتماً از openrouter:web_search استفاده کن و منابع را با نشانی لینک‌شان ذکر کن. اطلاعات داشبورد یا اطلاعات شخصی کاربر را درخواست نکن."
          : "تو دستیار LIFEOS هستی. پاسخ را به فارسی روان، مفید و متناسب با سن نوجوان بده. از محتوای بزرگسالانه و راهنمایی خطرناک پرهیز کن. اطلاعات داشبورد یا اطلاعات شخصی کاربر را درخواست نکن. اگر پرسش به اطلاعات روز نیاز دارد، بگو از دکمه /research برای جست‌وجوی وب استفاده کند.",
      },
      { role: "user", content: prompt.slice(0, 1200) },
    ],
  };
  if (webSearch) {
    requestBody.tools = [{
      type: "openrouter:web_search",
      parameters: {
        engine: "exa", mode: "fast", max_results: 3,
        max_total_results: 3, max_uses: 1, search_context_size: "low",
      },
    }];
    requestBody.max_tool_calls = 1;
  }
  let limited=false;
  for(const backup of [false,true]){
    const key=backup?backupKey:apiKey;
    if(!key)continue;
    const url=backup?"https://api.groq.com/openai/v1/chat/completions":"https://openrouter.ai/api/v1/chat/completions";
    const body=backup?{
      model:"openai/gpt-oss-120b",max_completion_tokens:webSearch?2700:1600,reasoning_effort:"low",temperature:0.35,
      messages:(requestBody.messages as {role:string,content:string}[]).map(m=>m.role==="system"&&webSearch?
        {...m,content:m.content.replace("openrouter:web_search","browser_search")+" فقط از یافته‌های واقعی وب استفاده کن. نشانی کامل https منابع را بنویس."}:m),
      ...(webSearch?{tools:[{type:"browser_search"}]}:{})
    }:requestBody;
    try{
      const upstream=await measuredFetch(backup?"groq_text":"openrouter",url,{
        method:"POST",redirect:"error",signal:AbortSignal.timeout(backup?(webSearch?20000:13000):12000),
        headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","X-Title":"LIFEOS Telegram"},
        body:JSON.stringify(body)
      });
      if(!upstream.ok){
        limited=limited||upstream.status===429;
        console.warn("telegram ai status",backup,upstream.status);
        await upstream.body?.cancel();continue;
      }
      const result=await upstream.json(),choice=result?.choices?.[0],message=choice?.message;
      const raw=typeof message?.content==="string"?message.content.trim():"";
      const answer=backup?raw.replace(/【\d+†[^】]*】/gu,"").replace(/\*\*([^*\n]+)\*\*/g,"$1").trim():raw;
      if(!answer||choice?.finish_reason!=="stop"||/<think>|<analysis>/i.test(answer))continue;
      const links=new Set<string>();
      const add=(url:unknown)=>{
        if(typeof url==="string"&&/^https?:\/\/[^\s<>]+$/i.test(url)&&url.length<500&&links.size<3)links.add(url);
      };
      for(const item of [message.annotations,message.citations,result.citations].flat()){
        add(typeof item==="string"?item:item?.url_citation?.url??item?.url);
      }
      const tools=Array.isArray(message.executed_tools)?message.executed_tools:[];
      for(const tool of tools)for(const r of Array.isArray(tool?.search_results?.results)?tool.search_results.results:[])add(r?.url);
      if(webSearch&&!links.size){
        if(!backup||tools.length)for(const url of answer.match(/https?:\/\/[^\s<>)\]]+/g)||[])add(url);
        if(!links.size)continue;
      }
      const extra=[...links].filter(url=>!answer.includes(url));
      const suffix=extra.length?"\n\nمنابع:\n"+extra.join("\n"):"";
      if(answer.length+suffix.length>3900)continue;
      console.info("telegram ai answered",backup?"groq":"openrouter",webSearch);
      return answer+suffix;
    }catch{console.warn("telegram ai unavailable",backup)}
  }
  if(webSearch)return "نتونستم نتیجهٔ جست‌وجوی زنده رو با منبع معتبر تأیید کنم. کمی بعد دوباره امتحان کن.";
  return limited?"سهمیهٔ پاسخ‌گویی فعلاً پر شده؛ کمی بعد دوباره امتحان کن.":"فعلاً نتونستم پاسخ بگیرم؛ دوباره امتحان کن.";
}

function cleanCommand(text: string) {
  return text.trim().replace(/@[A-Za-z0-9_]+(?=\s|$)/, "");
}

async function linkChat(chatId: number, code: string) {
  const codeHash = await hash(code);
  const rows = await db(
    `lifeos_telegram_links?select=user_id&link_code_hash=eq.${encodeURIComponent(codeHash)}&link_code_expires_at=gt.${encodeURIComponent(new Date().toISOString())}`,
  );
  if (!rows?.length) {
    await sendMessage(chatId, "این لینک معتبر نیست یا زمانش تمام شده. از داخل LIFEOS دوباره اتصال تلگرام را بزن.");
    return;
  }
  const userId = rows[0].user_id as string;
  await db(`lifeos_telegram_links?link_code_hash=eq.${encodeURIComponent(codeHash)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      chat_id: chatId,
      link_code_hash: null,
      link_code_expires_at: null,
      linked_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }),
  });
  await sendWelcomeMessage(chatId, true);
}

async function userForChat(chatId: number) {
  const rows = await db(`lifeos_telegram_links?select=user_id&chat_id=eq.${chatId}`);
  return rows?.[0]?.user_id as string | undefined;
}

const baselines=new WeakMap<object,{versions:Record<string,string>,data:Record<string,unknown>}>();
async function readDashboard(userId:string){
  const res=await db("rpc/lifeos_sync",{method:"POST",body:JSON.stringify({p_user:userId,p_known:{},p_patch:{}})});
  const data=res.changes;
  baselines.set(data,{versions:res.versions,data:structuredClone(data)});
  return data;
}
async function saveDashboard(userId:string,data:Record<string,unknown>){
  const base=baselines.get(data);
  if(!base)throw new Error("Missing dashboard snapshot");
  const patch=Object.fromEntries(Object.entries(data).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(base.data[k])));
  await db("rpc/lifeos_sync",{method:"POST",body:JSON.stringify({p_user:userId,p_known:base.versions,p_patch:patch})});
}

async function addTask(userId: string, data: Record<string, unknown>, tasks: Array<Record<string, unknown>>, title: string, chatId: number) {
  const cleanTitle = title.trim().slice(0, 180);
  const id = Date.now();
  tasks.unshift({ id, title: cleanTitle, date: new Date().toISOString().slice(0, 10), priority: "mid", done: false });
  data.tasks = tasks;
  const activity = Array.isArray(data.activity) ? data.activity as unknown[] : [];
  data.activity = [{ id, type: "task", text: `کار جدید: ${cleanTitle}`, ts: Date.now() }, ...activity].slice(0, 30);
  await saveDashboard(userId, data);
  await sendMessage(chatId, `کار به LIFEOS اضافه شد ✅\n${cleanTitle}`);
}

function todayISO() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function normalizeReminderText(value: string) {
  return value
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[\u200c\u200f]/g, " ").replace(/\s+/g, " ").trim();
}

function addTehranDays(iso: string, days: number) {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function tehranWeekday(iso: string) {
  return (new Date(`${iso}T12:00:00Z`).getUTCDay() + 1) % 7; // Saturday = 0
}

function tehranMinutesNow() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

function persianCalendarParts(iso: string) {
  const parts = new Intl.DateTimeFormat("en-US-u-ca-persian-nu-latn", {
    timeZone: "Asia/Tehran", year: "numeric", month: "numeric", day: "numeric",
  }).formatToParts(new Date(iso + "T12:00:00Z"));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
}

function persianToGregorian(year: number, month: number, day: number) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const approximate = Date.UTC(year + 621, 2, 20 + Math.round((month - 1) * 30.44) + day - 1);
  for (let offset = -20; offset <= 20; offset++) {
    const candidate = new Date(approximate + offset * 86_400_000).toISOString().slice(0, 10);
    const parts = persianCalendarParts(candidate);
    if (parts.year === year && parts.month === month && parts.day === day) return candidate;
  }
  return null;
}

// Convert spoken clock arithmetic before the shared event/reminder parser.
function spokenClocks(input:string) {
  const values:Record<string,number>={
    صفر:0,یک:1,یه:1,دو:2,سه:3,چهار:4,چار:4,پنج:5,شش:6,شیش:6,هفت:7,هشت:8,نه:9,
    ده:10,یازده:11,دوازده:12,سیزده:13,چهارده:14,چارده:14,
    پانزده:15,پونزده:15,شانزده:16,شونزده:16,هفده:17,هیفده:17,هجده:18,هیجده:18,
    نوزده:19,بیست:20,سی:30,چهل:40,پنجاه:50
  };
  const names=Object.keys(values).sort((a,b)=>b.length-a.length);
  const units=names.filter(k=>values[k]>0&&values[k]<10).join("|");
  const hour="(?:بیست\\s*و\\s*(?:یک|یه|دو|سه)|"+names.filter(k=>values[k]<=20).join("|")+"|\\d{1,2})";
  const amount="(?:(?:یه|یک|1)?\\s*ربع|نیم(?:\\s*ساعت)?|(?:بیست|سی|چهل|پنجاه)\\s*و\\s*(?:"+units+")|"+names.join("|")+"|\\d{1,2})";
  const number=(s:string):number=>{
    const v=s.trim();
    if(v.endsWith("ربع"))return 15;
    if(v.startsWith("نیم"))return 30;
    const pair=v.match(/^(بیست|سی|چهل|پنجاه)\s*و\s*(.+)$/);
    return pair?values[pair[1]]+values[pair[2]]:values[v]??Number(v);
  };
  const before="("+amount+")\\s*(?:دقیقه|دیقه)?\\s+(?:مونده\\s+|مانده\\s+)?به\\s*(?:ساعت\\s*)?("+hour+")";
  const after="("+hour+")\\s*و\\s*("+amount+")(?:\\s*(?:دقیقه|دیقه))?";
  const pattern=new RegExp("(?<![\\p{L}\\d:])(?:"+before+"|"+after+")(?=$|[^\\p{L}\\d]|صبح|عصر|شب)","gu");
  return input.replace(/ساعت(?=چار|شیش|شش|یه|یک|دو|سه|پنج|هفت|هشت|نه|ده|ربع|\d)/g,"ساعت ")
    .replace(/نصف\s*شب|نیمه\s*شب/g,"شب")
    .replace(pattern,(full,m1,h1,h2,m2)=>{
      const h=number(h1??h2),m=number(m1??m2);
      if(h>23 || m>59 || (h===0 && h1))return " 99:99 ";
      const clockHour=h1 && m ? (h===1?12:h-1):h;
      const minute=h1 && m?60-m:m;
      return " "+clockHour+":"+String(minute).padStart(2,"0")+" ";
    })
    .replace(/(?<!\p{L})(چار|شیش)(?!\p{L})/gu,(_,v)=>v==="چار"?"چهار":"شش")
    .replace(/ساعت\s+(بیست\s*و\s*(?:یک|یه|دو|سه)|سیزده|چهارده|چارده|پانزده|پونزده|شانزده|شونزده|هفده|هیفده|هجده|هیجده|نوزده|بیست)(?!\p{L})/gu,(_,v)=>"ساعت "+number(v))
    .replace(/\s+/g," ").trim();
}

function repeatDates(first:string,days:number[],count:number){
  const dates:string[]=[];
  if(!days.length || !Number.isInteger(count) || count<1 || count>60)return dates;
  for(let i=0;i<420 && dates.length<count;i++){
    const d=new Date(Date.parse(first+"T12:00:00Z")+i*86400000);
    if(days.includes((d.getUTCDay()+1)%7))dates.push(d.toISOString().slice(0,10));
  }
  return dates;
}
type SeriesRule={days:number[],count:number};
function readSeries(text:string){
  const day=String.raw`(?:(?:یک|دو|سه|چار|چهار|پنج)\s*)?شنبه|جمعه`;
  const m=text.match(new RegExp("(?<!\\p{L})(?:هر\\s*(?:روز|هفته(?:\\s+(?:"+day+"))?|(?:"+day+"))|روزانه|هفتگی)(?:\\s*ها)?(?:\\s*(?:و|،|,)\\s*(?:هر\\s*)?(?:"+day+")(?:\\s*ها)?)*(?![\\p{L}])","u"));
  if(!m)return {text,rule:undefined};
  const names=["شنبه","یکشنبه","دوشنبه","سهشنبه","چهارشنبه","پنجشنبه","جمعه"];
  const days=(m[0].match(new RegExp(day,"g"))||[]).map(x=>names.indexOf(x.replace(/\s/g,"").replace("چار","چهار")));
  const countMatch=text.match(/(?:برای\s+|به مدت\s+)?(\d+|دو|سه|چهار|پنج|شش|شیش|هفت|هشت|نه|ده|دوازده)\s*(?:بار|نوبت)(?!\p{L})/u);
  const words:Record<string,number>={دو:2,سه:3,چهار:4,پنج:5,شش:6,شیش:6,هفت:7,هشت:8,نه:9,ده:10,دوازده:12};
  const count=countMatch?(words[countMatch[1]]??Number(countMatch[1])):8;
  return {text:text.replace(m[0]," ").replace(countMatch?.[0]||""," ").trim(),
    rule:{days:/روز/.test(m[0])?[0,1,2,3,4,5,6]:days,count}};
}
function parseNaturalReminder(raw: string, kind: "reminder" | "event" = "reminder") {
  let text = normalizeReminderText(raw.normalize("NFKC")).replace(/[\u064B-\u065F\u0670ـ]/g,"")
    .replace(/(?<!\p{L})باش\s+گاه(?!\p{L})/gu,"باشگاه");
  const series=readSeries(text);
  text=series.text;
  // Extract the complete weekday before matching hours or ranges.
  const dayMatch = text.match(/(?<![\p{L}\d])(?:(?:روز\s+)?(یک|یه|دو|سه|چهار|چار|پنج|[1-5])?\s*شنب[هۀ]|(?:روز\s+)?جمعه)(?:\s+(هفته\s+(?:بعد|آینده)|بعدی|آینده|این هفته|بعد))?(?![\p{L}\d])/u);
  const dayNumbers:Record<string,number>={یک:1,یه:1,دو:2,سه:3,چهار:4,چار:4,پنج:5};
  const weekday=dayMatch ? (dayMatch[0].includes("جمعه") ? 6 : dayNumbers[dayMatch[1]] ?? Number(dayMatch[1]||0)) : null;
  if(dayMatch)text=text.replace(dayMatch[0]," ").replace(/\s+/g," ").trim();
  text=spokenClocks(text);
  const reminderCue = /یادم\s*(?:بنداز|بیار)|(?:برام|برای\s*من|به\s*من)?\s*یادآوری\s*کن|یادآور(?:م)?\s*کن|یادت\s*نره|یادم\s*نره|(?:آلارم|زنگ|هشدار)(?:\s+(?:بذار|بگذار|تنظیم\s*کن|ثبت\s*کن))?/;
  const gymEvent = /باشگاه/.test(text) && (!!series.rule || /\d{1,2}:\d{2}|ساعت|دارم|داریم|میرم|می\s*روم|برم|صبح|عصر|شب/.test(text));
  const cue = kind === "event" ? gymEvent ? /باشگاه/ : /رویداد|جلسه|قرار|ملاقات|وقت\s*(?:دکتر|قرار)|عروسی|مهمانی|کلاس|مصاحبه|سفر|دورهمی/ : reminderCue;
  if (kind === "event" && reminderCue.test(text)) return { handled: false as const };

  const numberWords: Record<string, number> = {
    یک: 1, یه: 1, دو: 2, سه: 3, چهار: 4, پنج: 5, شش: 6,
    هفت: 7, هشت: 8, نه: 9, ده: 10, یازده: 11, دوازده: 12,
  };
  let endTime: string | undefined;
  if (kind === "event") {
    const clock = String.raw`(\d{1,2}|دوازده|یازده|ده|نه|هشت|هفت|شش|پنج|چهار|سه|دو|یک|یه)(?:\s*[:٫.]\s*(\d{1,2})|\s*و\s*(نیم))?\s*(صبح|بامداد|عصر|شب|بعد\s*از\s*ظهر|ظهر)?`;
    const range = text.match(new RegExp("(?:^|\\s)(?:از\\s*)?(?:ساعت\\s*)?" + clock + "\\s*تا\\s*(?:ساعت\\s*)?" + clock + "(?=$|[\\s،,.!?؟])"));
    if (range && (cue.test(text) || /(?:از|ساعت)\s*\d{1,2}:\d{2}\s*تا/.test(text) || /باشگاه|درس بخونم|مطالعه|تمرین|ورزش/.test(text))) {
      const invalid = { handled: true as const, error: "بازه را در یک روز و با پایان بعد از شروع بنویس. مثلاً «فردا از ساعت ۱۵ تا ۱۷ کلاس دارم»." };
      const hourAt = (i: number) => numberWords[range[i]] ?? Number(range[i]);
      const minuteAt = (i: number) => Number(range[i+1] || (range[i+2] ? 30 : 0));
      const convert = (h: number, period: string) => {
        if (!period || h > 12) return h;
        if (/صبح|بامداد/.test(period)) return h % 12;
        return h === 12 ? (period === "شب" ? 0 : 12) : h + 12;
      };
      const first = hourAt(1), last = hourAt(5);
      const startPeriod = range[4] || (first < 7 && last === 12 && range[8] === "ظهر" ? "صبح" : range[8]) || "";
      const startHour = startPeriod ? convert(first,startPeriod) : first >= 1 && first <= 6 ? first+12 : first;
      const endHour = range[8] ? convert(last,range[8]) : last >= 1 && last < 12 && (startHour >= 12 || (startHour >= 7 && last < 7 && !range[4])) ? last+12 : last;
      if (startHour>23 || endHour>23 || minuteAt(1)>59 || minuteAt(5)>59 ||
          endHour*60+minuteAt(5)<=startHour*60+minuteAt(1) || text.includes("|")) return invalid;
      const fmt = (h:number,m:number) => String(h).padStart(2,"0")+":"+String(m).padStart(2,"0");
      endTime = fmt(endHour,minuteAt(5));
      text = text.replace(range[0], " ساعت "+fmt(startHour,minuteAt(1))+" ").trim();
    } else if (cue.test(text) && /(?:از\s+|ساعت\s*)\S+\s+تا\s/.test(text)) {
      return { handled: true as const, error: "زمان پایان را هم دقیق بنویس، مثلاً از ساعت ۱۵ تا ۱۷." };
    }
  }
  if (!endTime && !cue.test(text)) return { handled: false as const };
  const persianMonths = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
  const monthPattern = persianMonths.join("|");
  const persianDateMatch = text.match(new RegExp("(\\d{1,2})\\s*(" + monthPattern + ")(?:\\s*(\\d{4}))?|(" + monthPattern + ")\\s*(\\d{1,2})(?:\\s*(\\d{4}))?"));
  const persianDay = persianDateMatch ? Number(persianDateMatch[1] || persianDateMatch[5]) : 0;
  const persianMonthName = persianDateMatch?.[2] || persianDateMatch?.[4] || "";
  const persianMonth = persianMonths.indexOf(persianMonthName) + 1;
  const persianYearInText = Number(persianDateMatch?.[3] || persianDateMatch?.[6] || 0);
  const timeSearchText = text
    .replace(/\b20\d{2}-\d{1,2}-\d{1,2}\b/g, " ")
    .replace(persianDateMatch?.[0] || "", " ")
    .replace(/پس\s*فردا|فردا|امروز|امشب/g, " ")
    .replace(/\d{1,2}\s*روز\s*(?:دیگه|دیگر|بعد)/g, " ");
  const numberClock = timeSearchText.match(/ساعت\s*(\d{1,2})(?:(?:\s*[:٫.]\s*(\d{1,2}))|(?:\s*و\s*(نیم)))?/);
  const wordClock = timeSearchText.match(/ساعت\s*(یک|یه|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|یازده|دوازده)(?:\s*و\s*(نیم))?/);
  const bareNumberClock = timeSearchText.match(/(\d{1,2})(?:(?:\s*[:٫.]\s*(\d{1,2}))|(?:\s*و\s*(نیم)))?/);
  const bareWordClock = timeSearchText.match(/(?<!\p{L})(یک|یه|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|یازده|دوازده)(?:\s*و\s*(نیم))?(?!\p{L})/u);
  let timeMatch = numberClock || wordClock || bareNumberClock || bareWordClock;
  if (!timeMatch) return { handled: true as const, error: kind === "event" ? "ساعت رویداد را هم بگو؛ مثلاً «فردا ساعت ۵ جلسه با علی دارم»." : "ساعت را هم بگو؛ مثلاً «۱۱ آذر ساعت ۳ یادم بنداز برم بانک»." };
  let hour = 0, minute = 0;
  if (numberClock || bareNumberClock) {
    timeMatch = numberClock ?? bareNumberClock!;
    hour = Number(timeMatch[1]);
    minute = timeMatch[2] ? Number(timeMatch[2]) : timeMatch[3] ? 30 : 0;
  } else {
    timeMatch = wordClock ?? bareWordClock!;
    hour = numberWords[timeMatch[1]];
    minute = timeMatch[2] ? 30 : 0;
  }
  if (hour < 0 || hour > 24 || minute < 0 || minute > 59 || (hour === 24 && minute !== 0)) {
    return { handled: true as const, error: kind === "event" ? "ساعت رویداد را درست متوجه نشدم؛ مثلاً «فردا ساعت ۱۷:۳۰ جلسه دارم»." : "ساعت را درست متوجه نشدم. مثلاً «فردا ساعت ۱۷:۳۰ یادم بنداز…» بنویس." };
  }
  const hasMorning = /صبح|بامداد/.test(text);
  const hasEvening = /عصر|شب|بعد\s*از\s*ظهر|ظهر/.test(text);
  if (hour === 24) hour = 0;
  else if (!endTime && hasEvening && hour > 0 && hour < 12) hour += 12;
  else if (!endTime && (hasMorning || /شب/.test(text)) && hour === 12) hour = 0;
  else if (!endTime && !hasMorning && !hasEvening && hour >= 1 && hour <= 6) hour += 12;
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

  let date = todayISO();
  let datePhrase = "";
  let explicitDate = false;
  const relative = text.match(/پس\s*فردا|فردا|امروز/);
  if (persianDateMatch) {
    datePhrase = persianDateMatch[0];
    explicitDate = true;
    const currentPersian = persianCalendarParts(todayISO());
    let targetYear = persianYearInText || currentPersian.year;
    if (!persianYearInText && (persianMonth < currentPersian.month || (persianMonth === currentPersian.month && persianDay < currentPersian.day))) {
      targetYear++;
    }
    date = persianToGregorian(targetYear, persianMonth, persianDay) || "";
    if (!date) return { handled: true as const, error: "تاریخ شمسی را متوجه نشدم؛ مثلاً «۱۱ آذر ساعت ۳ یادم بنداز برم بانک»." };
  } else if (relative) {
    datePhrase = relative[0];
    explicitDate = true;
    date = relative[0] === "امروز" ? todayISO() : addTehranDays(todayISO(), relative[0].startsWith("پس") ? 2 : 1);
  } else {
    const isoMatch = text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
    if (isoMatch) {
      datePhrase = isoMatch[0];
      explicitDate = true;
      date = `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
    } else {
      if (weekday !== null) {
        explicitDate = true;
        const today=todayISO(), current=tehranWeekday(today);
        const qualifier=dayMatch?.[2] || "";
        let delta=(weekday-current+7)%7;
        if(qualifier.startsWith("هفته"))delta=7-current+weekday;
        else if(qualifier==="این هفته")delta=weekday-current;
        else if(delta===0 && (qualifier || hour*60+minute<=tehranMinutesNow()))delta=7;
        date=addTehranDays(today,delta);
      } else {
        const days = text.match(/(\d{1,2})\s*روز\s*(?:دیگه|دیگر|بعد)/);
        if (days) {
          datePhrase = days[0];
          explicitDate = true;
          date = addTehranDays(todayISO(), Math.min(30, Number(days[1])));
        }
      }
    }
  }

  const nowDate = todayISO();
  if (date < nowDate) return { handled: true as const, error: "این تاریخ گذشته است؛ یک روز آینده را بگو." };
  if (date === nowDate && hour * 60 + minute <= tehranMinutesNow()) {
    if (explicitDate) return { handled: true as const, error: "این ساعت امروز گذشته است؛ ساعت آینده را بگو یا «فردا» را اضافه کن." };
    date = addTehranDays(nowDate, 1);
  }

  const quotedLabel = text.match(/(?:برچسب|عنوان)\s*[«"“']([^»"”']{1,100})[»"”']/)?.[1]?.trim();
  const title = (quotedLabel || text
    .replace(timeMatch[0], " ")
    .replace(datePhrase, " ")
    .replace(/(?:صبح|بامداد|بعد\s*از\s*ظهر|ظهر|عصر|شب)/g, " ")
    .replace(/(?:یه|یک)?\s*(?:آلارم|زنگ|هشدار|یادآور|یادآوری)/g, " ")
    .replace(/(?:برای|با\s*برچسب|عنوان|بذار|بگذار|تنظیم\s*کن|ثبت\s*کن)/g, " ")
    .replace(/لطفاً?|لطفا/g, " ")
    .replace(kind === "event" ? /(?:دارم|داریم|برگزار\s*می(?:شود|شه)|ثبت\s*کن|اضافه\s*کن|بذار|بگذار|برنامه\s*ریزی\s*کن)/g : cue, " ")
    .replace(/[،,!.؟?؛:]/g, " ")
    .replace(/[«»"“”']/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, 100));
  if (!title) return { handled: true as const, error: kind === "event" ? "عنوان رویداد را هم بنویس؛ مثلاً «فردا ساعت ۵ جلسه با علی دارم»." : "عنوان یادآور را هم بنویس؛ مثلاً «فردا ساعت ۵ عصر یادم بنداز کتابم را ببرم»." };
  return { handled: true as const, title, date, time, endTime, rule:series.rule };
}

function persianScheduleDate(iso: string) {
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: "Asia/Tehran", weekday: "long", day: "numeric", month: "long", year: "numeric",
  }).format(new Date(`${iso}T12:00:00Z`));
}

function parseScheduleInput(raw: string) {
  const parts = raw.split("|").map((part) => part.trim());
  const title = parts[0]?.slice(0, 100) ?? "";
  const date = parts[1] || todayISO();
  const time = parts[2] || "";
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date) || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) return null;
  return { title, date, time };
}

function slotMinute(value: unknown){
  const t=String(value??'');
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t)?Number(t.slice(0,2))*60+Number(t.slice(3)):NaN;
}
function slotClock(n: number){
  return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
}
function eventSlot(e: Record<string,unknown>){
  const start=slotMinute(e.time),end=slotMinute(e.endTime);
  return {start,end:end>start?end:Math.min(1440,start+Math.max(5,Math.round(Number(e.duration)||60)))};
}
function slotCheck(items: Record<string,unknown>[],candidate: Record<string,unknown>){
  const {start,end}=eventSlot(candidate);
  const day=items.filter(e=>e.date===candidate.date && (candidate.id==null || String(candidate.id)!==String(e.id)))
    .map(e=>({...eventSlot(e),title:String(e.title||'رویداد')}))
    .filter(x=>Number.isFinite(x.start)).sort((a,b)=>a.start-b.start);
  const conflicts=day.filter(x=>start<x.end && end>x.start);
  let next=start;
  for(const x of day){
    if(next+end-start<=x.start)break;
    next=Math.max(next,x.end);
  }
  const until=next+end-start;
  return {conflicts,alternative:conflicts.length && until<1440?{time:slotClock(next),endTime:slotClock(until)}:null};
}
function telegramConflict(items: Record<string,unknown>[],candidate: Record<string,unknown>){
  const {conflicts,alternative}=slotCheck(items,candidate);
  if(!conflicts.length)return "";
  const first=conflicts[0];
  const suggestion=alternative?"\nپیشنهاد برای همان روز از "+alternative.time+" تا "+alternative.endTime:"\nبرای ادامهٔ این روز بازهٔ کافی پیدا نشد.";
  return ("⚠️ رویداد ثبت نشد. با «"+first.title+"» از "+slotClock(first.start)+" تا "+slotClock(first.end)+" تداخل دارد."+suggestion+"\nبرای ثبت، پیام را با ساعت جدید بفرست.").replace(/\d/g,d=>"۰۱۲۳۴۵۶۷۸۹"[Number(d)]);
}

async function addScheduleItem(userId: string, data: Record<string, unknown>, kind: "events" | "reminders", raw: string, chatId: number, endTime?: string, rule?:SeriesRule) {
  const parsed = parseScheduleInput(raw);
  if (!parsed) return await sendMessage(chatId, "قالب پیام درست نیست. نمونه:\nعنوان | 2026-12-01 | 18:30");
  if (kind === "reminders" && !parsed.time) {
    return await sendMessage(chatId, "برای اینکه پیام تلگرام سر وقت برسد، ساعت را هم وارد کن:\nعنوان | YYYY-MM-DD | HH:MM\nمثال: مصرف دارو | 2026-12-01 | 18:30");
  }
  const id = Date.now();
  const items = Array.isArray(data[kind]) ? data[kind] as Array<Record<string, unknown>> : [];
  if(rule && (rule.count<2 || rule.count>60))return sendMessage(chatId,"تعداد را از ۲ تا ۶۰ نوبت انتخاب کن.");
  const dates=rule?repeatDates(parsed.date,rule.days.length?rule.days:[tehranWeekday(parsed.date)],rule.count):[parsed.date];
  if(!dates.length)return sendMessage(chatId,"روز تکرار را مشخص کن.");
  const seriesId=rule?crypto.randomUUID():undefined;
  for(const date of dates)if(kind==="events" && parsed.time){
    const warning=telegramConflict(items,{...parsed,date,endTime});
    if(warning)return await sendMessage(chatId,(rule?persianScheduleDate(date)+"\nهیچ نوبتی ذخیره نشد.\n":"")+warning);
  }
  dates.forEach((date,i)=>items.push({ id:rule?id*100+i:id, ...parsed,date,seriesId, ...(kind === "events" && endTime ? { endTime } : {}), timezone: "Asia/Tehran" }));
  data[kind] = items;
  const activity = Array.isArray(data.activity) ? data.activity as unknown[] : [];
  const label = kind === "events" ? "رویداد" : "یادآور";
  data.activity = [{ id, type: kind === "events" ? "event" : "reminder", text: `${label} جدید: ${parsed.title}`, ts: Date.now() }, ...activity].slice(0, 30);
  await saveDashboard(userId, data);
  await sendMessage(chatId, `${label} در LIFEOS ثبت شد ✅\n${parsed.title}\n${persianScheduleDate(dates[0])}${parsed.time ? ` · ${(endTime ? parsed.time+" تا "+endTime : parsed.time).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)])}` : ""}${rule?"\n🔁 "+dates.length+" نوبت تا "+persianScheduleDate(dates[dates.length-1]):""}`);
}

async function addNote(userId: string, data: Record<string, unknown>, raw: string, chatId: number) {
  const separator = raw.indexOf("|");
  const title = (separator >= 0 ? raw.slice(0, separator) : raw).trim().slice(0, 80);
  const body = (separator >= 0 ? raw.slice(separator + 1) : raw).trim().slice(0, 2000);
  if (!title || !body) return await sendMessage(chatId, "یادداشت را این‌طور بفرست: عنوان | متن یادداشت");
  const id = Date.now();
  const notes = Array.isArray(data.notes) ? data.notes as Array<Record<string, unknown>> : [];
  notes.unshift({ id, title, body, date: todayISO() });
  data.notes = notes;
  const activity = Array.isArray(data.activity) ? data.activity as unknown[] : [];
  data.activity = [{ id, type: "note", text: `یادداشت جدید: ${title}`, ts: Date.now() }, ...activity].slice(0, 30);
  await saveDashboard(userId, data);
  await sendMessage(chatId, `یادداشت «${title}» ذخیره شد ✅`);
}

async function sendOpenTasks(tasks: Array<Record<string, unknown>>, chatId: number) {
  const open = tasks.filter((task) => !task.done).slice(0, 15);
  const body = open.length
    ? open.map((task) => `#${task.id} ${String(task.title ?? "بدون عنوان")}`).join("\n")
    : "کار بازی ثبت نشده است.";
  await sendMessage(chatId, `کارهای باز LIFEOS:\n${body}`);
}

async function sendCalendar(data: Record<string, unknown>, chatId: number) {
  const start = todayISO();
  const endDate = new Date();
  endDate.setDate(endDate.getDate() + 7);
  const end = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, "0")}-${String(endDate.getDate()).padStart(2, "0")}`;
  const events = Array.isArray(data.events) ? data.events as Array<Record<string, unknown>> : [];
  const reminders = Array.isArray(data.reminders) ? data.reminders as Array<Record<string, unknown>> : [];
  const tasks = Array.isArray(data.tasks) ? data.tasks as Array<Record<string, unknown>> : [];
  const lines = [
    ...events.filter((item) => String(item.date ?? "") >= start && String(item.date ?? "") <= end).map((item) => `📌 ${item.date}${item.time ? ` ${item.time}${item.endTime ? " تا "+item.endTime : ""}` : ""} — ${item.title}`),
    ...reminders.filter((item) => String(item.date ?? "") >= start && String(item.date ?? "") <= end).map((item) => `⏰ ${item.date}${item.time ? ` ${item.time}` : ""} — ${item.title}`),
    ...tasks.filter((item) => !item.done && String(item.date ?? "") >= start && String(item.date ?? "") <= end).map((item) => `📋 ${item.date} — ${item.title}`),
  ].sort((a, b) => a.slice(2, 12).localeCompare(b.slice(2, 12))).slice(0, 20);
  await sendMessage(chatId, `برنامهٔ ۷ روز آیندهٔ LIFEOS 🗓\n${lines.join("\n") || "موردی در برنامه ثبت نشده است."}`);
}

async function sendRecall(data: Record<string, unknown>, chatId: number) {
  const notes = Array.isArray(data.notes) ? data.notes as Array<Record<string, unknown>> : [];
  const body = notes.slice(0, 10).map((note, index) => `${index + 1}. ${String(note.title ?? "یادداشت")}\n${String(note.body ?? "").slice(0, 220)}`).join("\n\n");
  await sendMessage(chatId, `یادداشت‌های ذخیره‌شده 🧠\n${body || "هنوز یادداشتی ذخیره نکردی."}`);
}

const voiceHelp = "🎙 ویس فارسی تا ۶۰ ثانیه بفرست. صدا با Groq به متن تبدیل و فرمان روشن خودکار ثبت می‌شود.\n• هر شنبه و دوشنبه ساعت ۵ عصر کلاس دارم برای ۸ نوبت (پیش‌فرض ۸ نوبت)\n• وظیفه خرید کتاب\n• فردا ساعت ۹ صبح یادم بنداز برم بانک\n• فردا از ساعت ۳ تا ۵ کلاس دارم\n• یادداشت ایده برای پروژه";
async function processVoice(chatId:number, source:any){
  if(source.chat?.type!=="private" || source.from?.id!==chatId || !source.voice?.file_id)return;
  const userId=await userForChat(chatId);
  if(!userId)return sendMessage(chatId,"ابتدا تلگرام را از تنظیمات LIFEOS وصل کن.");
  if(!Deno.env.get("GROQ_API_KEY"))return sendMessage(chatId,"تبدیل ویس در دسترس نیست. فرمان را متنی بفرست.");
  if(source.voice.duration>60 || source.voice.file_size>4000000)return sendMessage(chatId,"ویس حداکثر ۶۰ ثانیه و زیر ۴ مگابایت بفرست.");
  const edit=(text:string)=>sendMessage(chatId,text,{reply_parameters:{message_id:source.message_id,allow_sending_without_reply:true}});
  await transcribeVoice(chatId,userId,source,edit);
}

async function registerSpeech(chatId:number,userId:string,raw:string,choice=""){
  const text=normalizeReminderText(raw.normalize("NFKC")).replace(/[\u064B-\u065F\u0670ـ]/g,"").replace(/[،,؛]+/g," ").replace(/[.؟!]+$/,"").replace(/\s+/g," ").replace(/^(?:سلام |لطفا |برام |می خواهم |می خوام |میخوام )+/,"").trim();
  if(!text || text.includes("|") || text.startsWith("/"))return sendMessage(chatId,voiceHelp);
  const note=text.replace(/^یاد داشت/,"یادداشت").match(/^(?:یک |یه )?یادداشت(?: کن| بذار| جدید)?[\s:]+(.+)$/);
  const task=text.match(/^(?:یک |یه )?(?:وظیفه|تسک|کار جدید|کار)(?: اضافه کن| ثبت کن| جدید)?[\s:]+(.+)$/);
  const data=await readDashboard(userId) as Record<string,unknown>;
  if(choice==="note")return addNote(userId,data,text.slice(0,65)+" | "+text,chatId);
  if(choice==="task")return addTask(userId,data,Array.isArray(data.tasks)?data.tasks:[],text,chatId);
  if(note)return addNote(userId,data,note[1].slice(0,65)+" | "+note[1],chatId);
  if(task)return addTask(userId,data,Array.isArray(data.tasks)?data.tasks:[],task[1],chatId);
  let command=text.replace(/ساعتِ?/g,"ساعت").replace(/کلا س|ک لاس|کلا ص|کلاص|کلاسس/g,"کلاس").replace(/یاد\s*آور(?:ی)?\s*کن|یادم\s*(?:بندازید|بندازم|بنداز|بینداز)|به من یادآوری کن/g,"یادم بنداز").replace(/(?<![\d-])(\d{1,2})\s*[-–]\s*(?=\d{1,2}(?:\s|$))/g,"$1 تا ").replace(/یاد آور/g,"یادآور").replace(/یادم بندازم/g,"یادم بنداز").replace(/^یادآور(?:ی)?[\s:]+/,"یادم بنداز ").replace(/^رویداد[\s:]+/,"رویداد ");
  if(choice==="event")command="رویداد "+command;
  else if(choice==="reminder")command="یادم بنداز "+command;
  else if(!/یادم|یادآور|آلارم|هشدار|زنگ/.test(command) &&
    /(?:ساعت\s*|از\s+)(?:\d{1,2}(?::\d\d)?|یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|یازده|دوازده)(?: و نیم)?\s*تا\s*(?:ساعت\s*)?(?:\d|یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه|ده|یازده|دوازده)/.test(command))
    command="رویداد "+command.replace(/^رویداد\s*/,"");
  for(const kind of ["event","reminder"] as const){
    const parsed=parseNaturalReminder(command,kind);
    if(!parsed.handled)continue;
    if("error" in parsed)return sendMessage(chatId,parsed.error!);
    const title=parsed.title.replace(/^رویداد\s*/,"").trim();
    if(!title)break;
    return addScheduleItem(userId,data,kind==="event"?"events":"reminders",
      [title,parsed.date,parsed.time].join(" | "),chatId,parsed.endTime,parsed.rule);
  }
  if(choice)return sendMessage(chatId,voiceHelp);
  return sendMessage(chatId,"این ویس را کجا ثبت کنم؟\n"+raw.slice(0,2000),{reply_markup:{inline_keyboard:[
    [{text:"✅ وظیفه",callback_data:"pick:task"},{text:"📝 یادداشت",callback_data:"pick:note"}],
    [{text:"📅 رویداد",callback_data:"pick:event"},{text:"⏰ یادآور",callback_data:"pick:reminder"}],
    [{text:"انصراف",callback_data:"pick:cancel"}]
  ]}});
}

async function transcribeVoice(chatId:number,userId:string,source:any,edit:(text:string)=>Promise<void>){
  try{
    const key=Deno.env.get("GROQ_API_KEY");
    if(!key)throw Error();
    const meta=await telegram("getFile",{file_id:source.voice.file_id});
    if(!meta?.file_path || meta.file_size>4000000)throw Error();
    const audio=await fetch("https://api.telegram.org/file/bot"+BOT_TOKEN+"/"+meta.file_path,{signal:AbortSignal.timeout(8000),redirect:"error"});
    if(!audio.ok)throw Error();
    const blob=await audio.blob();
    if(!blob.size || blob.size>4000000)throw Error();
    const form=new FormData();
    form.set("file",new Blob([blob],{type:"audio/ogg"}),"voice.ogg");
    form.set("model","whisper-large-v3-turbo");
    form.set("language","fa");
    const result=await measuredFetch("groq_voice","https://api.groq.com/openai/v1/audio/transcriptions",{
      method:"POST",headers:{Authorization:"Bearer "+key},body:form,signal:AbortSignal.timeout(25000)});
    if(!result.ok){
      console.warn("voice transcription HTTP",result.status);
      return await edit(result.status===429?"سهمیهٔ تبدیل صدا پر شده. کمی بعد دوباره بفرست.":"تبدیل صدا انجام نشد. فرمان را متنی بفرست.");
    }
    const raw=(await result.json()).text;
    if(typeof raw!=="string" || !raw.trim() || await userForChat(chatId)!==userId)throw Error();
    await edit("🎙 "+raw.slice(0,2000)).catch(()=>{});
    await registerSpeech(chatId,userId,raw);
  }catch{
    await sendMessage(chatId,"پردازش ویس کامل نشد. قبل از ارسال مجدد، داشبورد را بررسی کن.").catch(()=>{});
  }
}

async function handleCallbackQuery(callback: Record<string, unknown>) {
  const callbackId = typeof callback.id === "string" ? callback.id : "";
  const payload = typeof callback.data === "string" ? callback.data : "";
  const message = callback.message as { chat?: { id?: number } } | undefined;
  const chatId = message?.chat?.id;
  if(callbackId && chatId && /^pick:(task|note|event|reminder|cancel)$/.test(payload)){
    const msg=callback.message as any;
    if(msg.chat.type!=="private" || (callback.from as any)?.id!==chatId)return;
    await telegram("answerCallbackQuery",{callback_query_id:callbackId}).catch(()=>{});
    const prefix="این ویس را کجا ثبت کنم؟\n";
    if(!msg.text?.startsWith(prefix))return;
    try{
      await telegram("editMessageReplyMarkup",{chat_id:chatId,message_id:msg.message_id,reply_markup:{inline_keyboard:[]}});
    }catch{return}
    PRIVATE_CHAT_IDS.add(chatId);
    if(payload==="pick:cancel")return sendMessage(chatId,"لغو شد.");
    if(Date.now()/1000-msg.date>600)return sendMessage(chatId,"مهلت انتخاب تمام شده. دوباره ویس بفرست.");
    const uid=await userForChat(chatId);
    if(!uid)return sendMessage(chatId,"ابتدا حساب تلگرام را وصل کن.");
    return registerSpeech(chatId,uid,msg.text.slice(prefix.length),payload.slice(5));
  }
  if(callbackId && (payload==="voice:save" || payload==="voice:cancel"))return await telegram("answerCallbackQuery",{callback_query_id:callbackId,text:"برای فرمان جدید، ویس را دوباره بفرست."});
  if (!callbackId || !chatId || !payload.startsWith("done:")) return;

  await telegram("answerCallbackQuery", { callback_query_id: callbackId });
  const taskId = payload.slice(5);
  if (!/^\d{1,16}$/.test(taskId)) return;

  const userId = await userForChat(chatId);
  if (!userId) return await sendMessage(chatId, "این چت به LIFEOS وصل نیست. از داخل داشبورد دوباره اتصال تلگرام را انجام بده.");
  const data = await readDashboard(userId) as Record<string, unknown>;
  const tasks = Array.isArray(data.tasks) ? data.tasks as Array<Record<string, unknown>> : [];

  const task = tasks.find((item) => String(item.id) === taskId);
  if (!task) return await sendMessage(chatId, "این کار دیگر در فهرست نیست.");
  if (task.done) return await sendMessage(chatId, "این کار قبلاً تکمیل شده است ✅");
  task.done = true;
  data.tasks = tasks;
  await saveDashboard(userId, data);
  await sendMessage(chatId, `کار تکمیل شد ✅\n${String(task.title ?? "")}`);
}

async function handleMessage(message:Record<string,unknown>){
  try{return await processMessage(message)}catch(e){
    const id=(message.chat as {id?:number})?.id;
    if(id && e instanceof Error && e.message==="lifeos_conflict")return sendMessage(id,"برنامه هم‌زمان تغییر کرد. چیزی ذخیره نشد، دوباره بفرست.");
    throw e;
  }
}
async function recoverPrivate(chatId:number){
  const readLink=async()=>await db("lifeos_telegram_links?select=user_id,linked_at&chat_id=eq."+chatId+"&linked_at=not.is.null&limit=2");
  const reply=(text:string)=>sendMessage(chatId,text,{protect_content:true});
  try {
    const links=await readLink();
    if(links.length!==1)return reply("بازیابی فقط از تلگرام خصوصی که از قبل به یک حساب LIFEOS متصل بوده امکان‌پذیر است. از بخش فراموشی رمز، روش ایمیل را امتحان کن.");
    const {user_id:id,linked_at:stamp}=links[0];
    const admin=SUPABASE_URL+"/auth/v1/admin/";
    const lookup=await fetch(admin+"users/"+encodeURIComponent(id),{headers:dbHeaders()});
    if(!lookup.ok)throw Error();
    const user=await lookup.json();
    if(user.id!==id||!user.email||user.deleted_at||Date.parse(user.banned_until)>Date.now())throw Error();
    if(Date.now()-Date.parse(user.recovery_sent_at)<60000)return reply("قبل از درخواست دوباره، یک دقیقه صبر کن.");
    const res=await fetch(admin+"generate_link",{method:"POST",headers:dbHeaders(),body:JSON.stringify({type:"recovery",email:user.email})});
    if(!res.ok)throw Error();
    const info=await res.json();
    const current=await readLink();
    if(current.length!==1||current[0].user_id!==id||current[0].linked_at!==stamp||
       (info.id??info.user?.id)!==id||info.verification_type!=="recovery"||!/^\d{6,10}$/.test(info.email_otp||""))throw Error();
    await sendMessage(chatId,"🔐 کد یک‌بارمصرف بازیابی رمز LIFEOS\n\n<code>"+info.email_otp+"</code>\n\nاین کد را فقط در صفحهٔ بازیابی LIFEOS وارد کن. آن را برای هیچ‌کس، حتی پشتیبانی، نفرست. اگر خودت درخواست ندادی، از این کد استفاده نکن.",{protect_content:true,parse_mode:"HTML"});
  }catch{return reply("دریافت کد ممکن نشد. کمی بعد دوباره تلاش کن یا بازیابی با ایمیل را بزن.");}
}
async function processMessage(message: Record<string, unknown>) {
  const chat = message.chat as { id?: number; type?: string } | undefined;
  const chatId = chat?.id;
  const rawText = typeof message.text === "string" ? message.text.trim() : "";
  if(/^\/(?:start\s+recover|recover)(?:@MassistantNbot)?$/i.test(rawText)||rawText==="بازیابی رمز"){
    if(!chatId||chat?.type!=="private"||chatId<1||(message.from as {id?:number})?.id!==chatId)return;
    PRIVATE_CHAT_IDS.add(chatId);
    return recoverPrivate(chatId);
  }
  const text = cleanCommand(rawText);
  if(chatId && chat?.type==="private" && message.voice){
    PRIVATE_CHAT_IDS.add(chatId);
    return await processVoice(chatId,message);
  }
  if (!chatId || !text) return;
  if (chat.type === "private") PRIVATE_CHAT_IDS.add(chatId);
  else PRIVATE_CHAT_IDS.delete(chatId);

  const start = text.match(/^\/start(?:\s+([A-Za-z0-9_-]{20,80}))?/);
  if (start?.[1]) {
    await linkChat(chatId, start[1]);
    await sendDashboardButton(chatId);
    return;
  }
  if (/^\/start(?:\s|$)/.test(text)) {
    const linkedUser = await userForChat(chatId);
    await sendWelcomeMessage(chatId, Boolean(linkedUser));
    await sendDashboardButton(chatId);
    return;
  }
  if (text === "🏠 داشبورد من") return await sendDashboardButton(chatId);
  if (/^(ℹ️ راهنما|\/help)(?:\s|$)/.test(text)) {
    return await sendMessage(chatId, voiceHelp+"\n\nاز دکمه‌های پایین برای کارها، یادآورها، یادداشت‌ها، تقویم، رویدادها، تحقیق وب و گزارش استفاده کن. برای دستیار هم پیام معمولی بفرست.\nپرسش‌های روز ممکن است جست‌وجوی زنده کنند؛ هر جست‌وجوی انجام‌شده حدود ۰٫۰۰۷ دلار از اعتبار OpenRouter کم می‌کند.\nیادآور طبیعی: «فردا ساعت ۵ عصر یادم بنداز کتابم رو ببرم». رویداد طبیعی: «فردا ساعت ۵ جلسه با علی دارم» یا «۱۱ آذر ساعت ۱۵:۳۰ وقت دکتر دارم».\nمیان‌برهای متنی: /task، /done، /remind، /note، /recall، /cal، /event، /research، /report");
  }

  const userId = await userForChat(chatId);
  if (!userId) return await sendMessage(chatId, "حسابی به این چت وصل نیست. در LIFEOS اتصال تلگرام را شروع کن.");
    const researchArgument = text.match(/^\/research\s+(.{1,1200})$/s);
  if (researchArgument) return await sendMessage(chatId, await answerWithOpenRouter(userId,researchArgument[1], true));
  const data = await readDashboard(userId) as Record<string, unknown>;
  const tasks = Array.isArray(data.tasks) ? data.tasks as Array<Record<string, unknown>> : [];

  const naturalEvent = parseNaturalReminder(text, "event");
  if (naturalEvent.handled) {
    if (naturalEvent.error) return await sendMessage(chatId, naturalEvent.error);
    return await addScheduleItem(
      userId,
      data,
      "events",
      `${naturalEvent.title} | ${naturalEvent.date} | ${naturalEvent.time}`,
      chatId,
      naturalEvent.endTime,
      naturalEvent.rule,
    );
  }

  const naturalReminder = parseNaturalReminder(text);
  if (naturalReminder.handled) {
    if (naturalReminder.error) return await sendMessage(chatId, naturalReminder.error);
    return await addScheduleItem(
      userId,
      data,
      "reminders",
      `${naturalReminder.title} | ${naturalReminder.date} | ${naturalReminder.time}`,
      chatId,
      undefined, naturalReminder.rule,
    );
  }

  const replyTo = message.reply_to_message as { text?: string } | undefined;
  if (replyTo?.text === ADD_TASK_PROMPT && !text.startsWith("/") && text.length <= 180) {
    return await addTask(userId, data, tasks, text, chatId);
  }
  if (replyTo?.text === ADD_REMINDER_PROMPT) return await addScheduleItem(userId, data, "reminders", text, chatId);
  if (replyTo?.text === ADD_EVENT_PROMPT) return await addScheduleItem(userId, data, "events", text, chatId);
  if (replyTo?.text === ADD_NOTE_PROMPT) return await addNote(userId, data, text, chatId);
  if (replyTo?.text === RESEARCH_PROMPT) return await sendMessage(chatId, await answerWithOpenRouter(userId,text, true));

  const taskArgument = text.match(/^\/task\s+(.{1,180})$/s);
  if (text === "➕ کار جدید" || text === "/task") {
    return await sendMessage(chatId, ADD_TASK_PROMPT, { reply_markup: { force_reply: true, selective: true, input_field_placeholder: "عنوان کار را بنویس" } });
  }
  if (taskArgument) return await addTask(userId, data, tasks, taskArgument[1], chatId);

  if (/^(📋 کارهای باز|\/tasks)(?:\s|$)/.test(text)) {
    return await sendOpenTasks(tasks, chatId);
  }
  if (text === "✅ تکمیل کار" || text === "/done") {
    const open = tasks.filter((task) => !task.done).slice(0, 12);
    if (!open.length) return await sendMessage(chatId, "کاری برای تکمیل نداری ✅");
    const inline_keyboard = open.map((task) => [{
      text: `✅ #${String(task.id)} ${String(task.title ?? "بدون عنوان").slice(0, 35)}`,
      callback_data: `done:${String(task.id).slice(0, 16)}`,
    }]);
    return await sendMessage(chatId, "برای تکمیل، روی کار موردنظر بزن:", { reply_markup: { inline_keyboard } });
  }
  const add = text.match(/^\/add(?:\s+)(.{1,180})$/s);
  if (add) {
    return await addTask(userId, data, tasks, add[1], chatId);
  }
  const done = text.match(/^\/done(?:\s+)(\d+)$/);
  if (done) {
    const task = tasks.find((item) => String(item.id) === done[1]);
    if (!task) return await sendMessage(chatId, "کاری با این شناسه پیدا نشد. با /tasks فهرست را ببین.");
    task.done = true;
    data.tasks = tasks;
    await saveDashboard(userId, data);
    return await sendMessage(chatId, "کار تکمیل شد.");
  }
  if (/^(📊 گزارش|\/report)(?:\s|$)/.test(text)) {
    const doneCount = tasks.filter((task) => task.done).length;
    return await sendMessage(chatId, `گزارش LIFEOS: ${doneCount} کار انجام‌شده، ${tasks.length - doneCount} کار باز.`);
  }
  const reminderArgument = text.match(/^\/remind\s+(.{1,220})$/s);
  if (text === "⏰ یادآور" || text === "/remind") {
    return await sendMessage(chatId, ADD_REMINDER_PROMPT, { reply_markup: { force_reply: true, selective: true, input_field_placeholder: "عنوان | تاریخ | ساعت" } });
  }
  if (reminderArgument) return await addScheduleItem(userId, data, "reminders", reminderArgument[1], chatId);

  const noteArgument = text.match(/^\/note\s+(.{1,2100})$/s);
  if (text === "📝 یادداشت" || text === "/note") {
    return await sendMessage(chatId, ADD_NOTE_PROMPT, { reply_markup: { force_reply: true, selective: true, input_field_placeholder: "عنوان | متن یادداشت" } });
  }
  if (noteArgument) return await addNote(userId, data, noteArgument[1], chatId);

  if (text === "🧠 یادداشت‌ها" || text === "/recall") return await sendRecall(data, chatId);
  if (text === "🗓 تقویم" || text === "/cal") return await sendCalendar(data, chatId);

  const eventArgument = text.match(/^\/event\s+(.{1,220})$/s);
  if (text === "📌 رویداد" || text === "/event") {
    return await sendMessage(chatId, ADD_EVENT_PROMPT, { reply_markup: { force_reply: true, selective: true, input_field_placeholder: "عنوان | تاریخ | ساعت" } });
  }
  if (eventArgument) return await addScheduleItem(userId, data, "events", eventArgument[1], chatId);


  if (text === "🔎 تحقیق" || text === "/research") {
    return await sendMessage(chatId, RESEARCH_PROMPT, { reply_markup: { force_reply: true, selective: true, input_field_placeholder: "پرسشت را بنویس" } });
  }

  if (text.startsWith("/")) return await sendMessage(chatId, "این فرمان رو نمی‌شناسم. /help را بفرست.");
  await sendMessage(chatId, await answerWithOpenRouter(userId,text));
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ error: "POST required" }, 405, origin);
  if (!SERVICE_KEY || !SUPABASE_URL) return json({ error: "Supabase function configuration is incomplete" }, 500, origin);

  if (req.headers.has("X-Telegram-Bot-Api-Secret-Token")) {
    if (!BOT_TOKEN || req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== await webhookSecret()) {
      return json({ error: "Unauthorized webhook" }, 401, origin);
    }
    try {
      const update = await req.json();
      if (update.message) {
        await ensureWebhookRegistered();
        if(update.message.voice && update.message.chat?.type==="private"){
          const job=handleMessage(update.message).catch(()=>console.warn("Voice handling failed"));
          const runtime=(globalThis as any).EdgeRuntime;
          if(runtime?.waitUntil)runtime.waitUntil(job);
          else await job;
        }else await handleMessage(update.message);
      }
      if (update.callback_query) await handleCallbackQuery(update.callback_query);
      return json({ ok: true }, 200, origin);
    } catch (error) {
      console.error("Telegram update processing failed", String(error));
      return json({ error: "Update processing failed" }, 500, origin);
    }
  }

  const userId = await authenticate(req);
  if (!userId) return json({ error: "Sign in to LIFEOS first" }, 401, origin);
  try {
    const input = await req.json().catch(() => ({}));
    if (input.action === "link") {
      const link = await createLink(userId);
      return json({ link, bot: `https://t.me/${BOT_USERNAME}` }, 200, origin);
    }
    return json({ error: "Unknown action" }, 400, origin);
  } catch (error) {
    console.error("Telegram linking failed", String(error));
    return json({ error: error instanceof Error ? error.message : "Telegram setup failed" }, 500, origin);
  }
});

