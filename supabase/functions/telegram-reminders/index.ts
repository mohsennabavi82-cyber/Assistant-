const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
type Reminder = {
  id?: string | number;
  title?: string;
  date?: string;
  time?: string;
  timezone?: string;
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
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
  if (!response.ok) throw new Error(`Database request failed (${response.status}): ${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : null;
}

async function validateCronToken(token: string) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/validate_lifeos_reminder_cron`, {
    method: "POST",
    headers: dbHeaders(),
    body: JSON.stringify({ p_token: token }),
  });
  if (!response.ok) return false;
  return (await response.json()) === true;
}

function localDateFor(timestamp: unknown, timeZone: string) {
  const date = new Date(Number(timestamp));
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function jalaliDate(date: string, timezone: string) {
  const value = new Date(`${date}T12:00:00Z`);
  return new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
    timeZone: timezone, day: "numeric", month: "long",
  }).format(value);
}

function morningPlan(data: Record<string, any>, date: string, timezone: string) {
  const items: Array<{ kind: string; title: string; time: string }> = [];
  for (const task of Array.isArray(data.tasks) ? data.tasks : []) {
    if (task.date === date && !task.done) items.push({ kind: "▫️ کار", title: String(task.title || "کار"), time: String(task.time || "") });
  }
  for (const event of Array.isArray(data.events) ? data.events : []) {
    if (event.date === date) items.push({ kind: "📌 رویداد", title: String(event.title || "رویداد"), time: String(event.time || "") });
  }
  for (const reminder of Array.isArray(data.reminders) ? data.reminders : []) {
    if (reminder.date === date) items.push({ kind: "⏰ یادآور", title: String(reminder.title || "یادآوری"), time: String(reminder.time || "") });
  }
  items.sort((a, b) => a.time.localeCompare(b.time));
  const lines = [`🌅 برنامهٔ امروز LIFEOS · ${jalaliDate(date, timezone)}`, ""];
  if (!items.length) return `${lines.join("\n")}برای امروز برنامه‌ای ثبت نشده؛ با یک کار کوچک شروع کن 🌱`;
  lines.push(...items.slice(0, 12).map((item) => `${item.kind}${item.time ? ` · ${item.time}` : ""} — ${item.title}`));
  if (items.length > 12) lines.push(`و ${items.length - 12} مورد دیگر…`);
  return lines.join("\n");
}

function eveningSummary(data: Record<string, any>, date: string, timezone: string) {
  const done = (Array.isArray(data.activity) ? data.activity : []).filter((item: Record<string, any>) =>
    item?.type === "done" && localDateFor(item.ts, timezone) === date
  );
  const lines = [`🌙 جمع‌بندی امروز LIFEOS · ${jalaliDate(date, timezone)}`, ""];
  if (!done.length) return `${lines.join("\n")}امروز کاری به‌عنوان انجام‌شده ثبت نشده. فردا فرصت تازه‌ای است 🌱`;
  lines.push(`امروز ${new Intl.NumberFormat("fa-IR").format(done.length)} کار انجام دادی ✅`, "");
  lines.push(...done.slice(0, 12).map((item: Record<string, any>) => `✅ ${String(item.text || "کار انجام‌شده")}`));
  if (done.length > 12) lines.push(`و ${done.length - 12} کار دیگر…`);
  return lines.join("\n");
}

type DeliveryKind = "reminder" | "event" | "early" | "morning" | "evening";

type DueNotification = {
  user_id: string;
  chat_id: number;
  kind: "reminder" | "event" | "early";
  item_id: string;
  title: string;
  reminder_date: string;
  reminder_time: string;
  timezone: string;
};

type DueDigest = {
  user_id: string;
  chat_id: number;
  data: Record<string, any>;
  kind: "morning" | "evening";
  reminder_date: string;
  reminder_time: string;
  timezone: string;
};

async function claim(userId: string, reminder: Reminder, kind: DeliveryKind, timezone: string) {
  return await db("rpc/claim_lifeos_reminder_delivery", {
    method: "POST",
    body: JSON.stringify({
      p_user_id: userId,
      p_reminder_id: `${kind}:${String(reminder.id)}`,
      p_reminder_date: reminder.date,
      p_reminder_time: reminder.time,
      p_timezone: timezone,
    }),
  }) === true;
}

async function mark(userId: string, reminder: Reminder, kind: DeliveryKind, timezone: string, state: "sent" | "failed", error = "") {
  const params = new URLSearchParams({
    user_id: `eq.${userId}`,
    reminder_id: `eq.${kind}:${String(reminder.id)}`,
    reminder_date: `eq.${reminder.date}`,
    reminder_time: `eq.${reminder.time}`,
    timezone: `eq.${timezone}`,
  });
  await db(`lifeos_reminder_deliveries?${params.toString()}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      state,
      sent_at: state === "sent" ? new Date().toISOString() : null,
      last_error: state === "failed" ? error.slice(0, 500) : null,
    }),
  });
}

async function sendTelegram(chatId: number | string, reminder: Reminder, kind: "reminder" | "event" | "early" | "morning" | "evening") {
  if (!BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  const heading = kind === "early" ? "⏳ رویداد پیش رو" : kind === "event" ? "📌 رویداد LIFEOS" : "⏰ یادآوری LIFEOS";
  const ending = kind === "early" ? `زمان شروع: ${escapeHtml(String(reminder.time || ""))}` : kind === "event" ? "زمان رویدادت رسیده ✨" : "وقت انجامشه 🌱";
  const text = kind === "morning" || kind === "evening"
    ? String(reminder.title || "").slice(0, 3800)
    : `${heading}\n\n<b>${escapeHtml(String(reminder.title || (kind === "event" ? "رویداد" : "یادآوری")))}</b>\n\n${ending}`;
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, ...((kind === "reminder" || kind === "event" || kind === "early") ? { parse_mode: "HTML" } : {}) }),
  });
  const result = await response.json();
  if (!response.ok || !result?.ok) throw new Error(`Telegram send failed (${response.status})`);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

async function notifyOwnerQuotas(){
  if(!BOT_TOKEN)return;
  const checked=new Date();
  const key=Deno.env.get("OPENROUTER_API_KEY")?.trim();
  let ceiling:number|null=null,remaining:number|null=null;
  if(key&&checked.getUTCMinutes()%5===0){
    try{
      const res=await fetch("https://openrouter.ai/api/v1/key",{
        headers:{Authorization:"Bearer "+key},redirect:"error",signal:AbortSignal.timeout(4500)
      });
      if(res.ok){
        const daily=(await res.json())?.data?.free_model_daily_requests;
        if(Number.isSafeInteger(daily?.limit)&&daily.limit>0&&Number.isSafeInteger(daily?.remaining)&&daily.remaining>=0&&daily.remaining<=daily.limit){
          ceiling=daily.limit;remaining=daily.remaining;
        }else console.warn("Quota monitor: no daily counters");
      }else{console.warn("Quota monitor: key status",res.status);await res.body?.cancel()}
    }catch{console.warn("Quota monitor: key check unavailable")}
  }
  const alerts=await db("rpc/lifeos_claim_quota_alerts",{method:"POST",signal:AbortSignal.timeout(5000),
    body:JSON.stringify({p_limit:ceiling,p_remaining:remaining,p_checked:checked.toISOString()})});
  const names:Record<string,string>={openrouter:"OpenRouter",groq_text:"Groq · متن",groq_voice:"Groq · ویس"};
  for(const a of alerts||[]){
    if(!names[a.provider]||!/^[1-9]\d*$/.test(a.dest)||!(a.ceiling>0&&a.remaining>=0&&a.remaining*100<=a.ceiling*15))continue;
    const fa=(n:number)=>n.toLocaleString("fa-IR",{maximumFractionDigits:2});
    const text=["🟠 هشدار سهمیهٔ LIFEOS",names[a.provider],"",
      a.remaining===0?"سهمیهٔ روزانه تمام شد.":"فقط "+fa(100*a.remaining/a.ceiling)+"٪ از سهمیهٔ روزانه باقی مانده.",
      "باقی‌مانده: "+fa(a.remaining)+" از "+fa(a.ceiling)+" درخواست",
      "مصرف‌شده: "+fa(a.ceiling-a.remaining)+" درخواست","","جزئیات در پروفایل ← پنل مدیریت ← سهمیهٔ سرویس‌ها"].join("\n");
    try{
      const res=await fetch("https://api.telegram.org/bot"+BOT_TOKEN+"/sendMessage",{
        method:"POST",headers:{"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(6500),
        body:JSON.stringify({chat_id:a.dest,text,protect_content:true})
      });
      if(!res.ok||!(await res.json()).ok){console.warn("Quota monitor: Telegram delivery failed",res.status);continue}
      await db("rpc/lifeos_finish_quota_alert",{method:"POST",signal:AbortSignal.timeout(5000),body:JSON.stringify({p_ticket:a.ticket})});
    }catch{console.warn("Quota monitor: delivery or confirmation unavailable")}
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: "Supabase configuration is incomplete" }, 500);

  const token = req.headers.get("x-lifeos-cron-token") ?? "";
  if (!token || !(await validateCronToken(token))) return json({ error: "Unauthorized" }, 401);
  const monitor=notifyOwnerQuotas().catch(()=>console.warn("Quota monitor unavailable"));
  const runtime=(globalThis as any).EdgeRuntime;
  if(runtime?.waitUntil)runtime.waitUntil(monitor);
  else await monitor;

  try {
    const now = new Date().toISOString();
    const [notifications, digests] = await Promise.all([
      db("rpc/get_due_lifeos_notifications", { method: "POST", body: JSON.stringify({ p_now: now }) }) as Promise<DueNotification[]>,
      db("rpc/get_due_lifeos_digests", { method: "POST", body: JSON.stringify({ p_now: now }) }) as Promise<DueDigest[]>,
    ]);

    let sent = 0;
    let failed = 0;
    for (const due of notifications ?? []) {
      const reminder: Reminder = {
        id: due.item_id, title: due.title, date: due.reminder_date,
        time: due.reminder_time, timezone: due.timezone,
      };
      if (!(await claim(due.user_id, reminder, due.kind, due.timezone))) continue;
      try {
        await sendTelegram(due.chat_id, reminder, due.kind);
        await mark(due.user_id, reminder, due.kind, due.timezone, "sent");
        sent++;
      } catch (error) {
        failed++;
        try { await mark(due.user_id, reminder, due.kind, due.timezone, "failed", error instanceof Error ? error.message : String(error)); }
        catch (markError) { console.error("Could not update reminder delivery status", String(markError)); }
      }
    }

    for (const due of digests ?? []) {
      const item: Reminder = {
        id: due.reminder_date, date: due.reminder_date,
        time: due.reminder_time, timezone: due.timezone,
      };
      if (!(await claim(due.user_id, item, due.kind, due.timezone))) continue;
      try {
        item.title = due.kind === "morning"
          ? morningPlan(due.data ?? {}, due.reminder_date, due.timezone)
          : eveningSummary(due.data ?? {}, due.reminder_date, due.timezone);
        await sendTelegram(due.chat_id, item, due.kind);
        await mark(due.user_id, item, due.kind, due.timezone, "sent");
        sent++;
      } catch (error) {
        failed++;
        try { await mark(due.user_id, item, due.kind, due.timezone, "failed", error instanceof Error ? error.message : String(error)); }
        catch (markError) { console.error("Could not update daily digest status", String(markError)); }
      }
    }
    return json({ ok: true, sent, failed });
  } catch (error) {
    console.error("Reminder job failed", String(error));
    return json({ error: "Reminder processing failed" }, 500);
  }
});

