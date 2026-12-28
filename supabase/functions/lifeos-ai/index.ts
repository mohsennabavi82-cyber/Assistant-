const allowedOrigins = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://mohsennabavi82-cyber.github.io",
]);

function response(data: unknown, status: number, origin: string | null) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  });
  if (origin && allowedOrigins.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(JSON.stringify(data), { status, headers });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  if (req.method === "OPTIONS") return response({ ok: true }, 200, origin);
  if (req.method !== "POST") return response({ error: "POST required" }, 405, origin);

  const apiKey = Deno.env.get("OPENROUTER_API_KEY");
  if (!apiKey) return response({ error: "کلید OpenRouter در Supabase تنظیم نشده است." }, 503, origin);

  try {
    const body = await req.json();
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const webSearch = body.webSearch === true;
    if (prompt.length < 2) return response({ error: "پرسش کوتاه یا خالی است." }, 400, origin);
    if (prompt.length > 1200) return response({ error: "پرسش باید حداکثر ۱۲۰۰ نویسه باشد." }, 413, origin);

    const url=Deno.env.get("SUPABASE_URL")!;
    const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const auth=await fetch(url+"/auth/v1/user",{headers:{apikey:key,Authorization:req.headers.get("authorization")||""}});
    if(!auth.ok)return response({error:"دوباره وارد حساب شو."},401,origin);
    const {id}=await auth.json();
    const quota=await fetch(url+"/rest/v1/rpc/lifeos_ai_allow",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({p_user:id})});
    if(!quota.ok)return response({error:"بررسی سهمیه ممکن نشد. دوباره تلاش کن."},200,origin);
    if(!await quota.json())return response({error:"سقف استفاده از هوش مصنوعی ۵ درخواست در دقیقه و ۳۰ درخواست در روز است. بعداً دوباره امتحان کن."},200,origin);
    const requestBody: Record<string, unknown> = {
      model: "nvidia/nemotron-3.5-lightning:free",
      max_tokens: 800,
      temperature: 0.4,
      reasoning: { effort: "low" },
      messages: [
        {
          role: "system",
          content: webSearch
            ? "تو دستیار LIFEOS هستی. به فارسی روان و متناسب با سن نوجوان پاسخ بده. پاسخ تحقیق را کوتاه و خوانا بنویس: یک تیتر کوتاه، سپس نکته‌ها را در فهرست شماره‌دار یا بولت‌دار بیاور. هر نکته را در یک یا دو جمله نگه دار. از جدول و پاراگراف‌های بلند پرهیز کن. فقط به منابع مرتبط استناد کن و برای هر منبع لینک معتبر بده. اگر منابع اختلاف دارند، تفاوت را روشن بیان کن. اطلاعات شخصی یا داده‌های داشبورد را درخواست نکن."
            : "تو دستیار LIFEOS هستی. به فارسی روان و متناسب با سن نوجوان پاسخ بده. پاسخ را با پاراگراف‌های کوتاه و فهرست‌های مرتب بنویس؛ متن را یک‌تکه و طولانی نکن. اطلاعات شخصی یا داده‌های داشبورد را درخواست نکن. اگر پاسخ به اطلاعات روز نیاز دارد ولی جست‌وجو فعال نیست، این محدودیت را شفاف بگو.",
        },
        { role: "user", content: prompt },
      ],
    };
    if (webSearch) {
      requestBody.tools = [{
        type: "openrouter:web_search",
        parameters: {
          engine: "exa",
          mode: "fast",
          max_results: 3,
          max_total_results: 3,
          max_uses: 1,
          search_context_size: "low",
        },
      }];
      requestBody.max_tool_calls = 1;
    }

    const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://mohsennabavi82-cyber.github.io/Assistant/",
        "X-Title": "LIFEOS",
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(60000),
    });

    if (!upstream.ok) {
      const upstreamText = await upstream.text();
      let upstreamMessage = "";
      try {
        const upstreamError = JSON.parse(upstreamText);
        upstreamMessage = String(upstreamError?.error?.message ?? upstreamError?.message ?? "");
      } catch {
        upstreamMessage = upstreamText.slice(0, 300);
      }
      console.error("OpenRouter request failed", JSON.stringify({
        status: upstream.status,
        message: upstreamMessage.slice(0, 500),
      }));
      const friendly = upstream.status === 401
        ? "کلید OpenRouter معتبر نیست یا برای این پروژه فعال نشده است."
        : upstream.status === 402
        ? "اعتبار یا بودجهٔ OpenRouter کافی نیست."
        : upstream.status === 403
        ? "OpenRouter دسترسی این کلید یا مدل را رد کرده است."
        : upstream.status === 404
        ? "مدل انتخاب‌شده در OpenRouter پیدا نشد یا در دسترس نیست."
        : upstream.status === 429
        ? "سهمیه یا محدودیت درخواست OpenRouter پر شده؛ کمی بعد دوباره امتحان کن."
        : "OpenRouter درخواست را نپذیرفت.";
      const safeDetail = upstreamMessage.replaceAll(apiKey, "[hidden]").replace(/[\r\n]+/g, " ").slice(0, 240);
      const detail = safeDetail ? ` — ${safeDetail}` : "";
      // Return a readable provider error to the authenticated app instead of Supabase's generic non-2xx message.
      return response({ error: `${friendly} (کد OpenRouter: ${upstream.status})${detail}`, providerStatus: upstream.status }, 200, origin);
    }
    const result = await upstream.json();
    const message = result?.choices?.[0]?.message;
    const answer = message?.content;
    if (typeof answer !== "string" || !answer.trim()) {
      const finishReason = String(result?.choices?.[0]?.finish_reason ?? "unknown");
      console.error("OpenRouter returned no text", JSON.stringify({
        finishReason,
        completionTokens: result?.usage?.completion_tokens,
      }));
      return response({
        error: `مدل متن نهایی برنگرداند (علت پایان: ${finishReason}). دوباره امتحان کن.`,
        finishReason,
      }, 200, origin);
    }
    const seen = new Set<string>();
    const sources = (Array.isArray(message.annotations) ? message.annotations : [])
      .filter((item: any) => item?.type === "url_citation" || item?.url_citation)
      .map((item: any) => item?.url_citation ?? item)
      .filter((item: any) => typeof item?.url === "string" && /^https?:\/\//i.test(item.url))
      .filter((item: any) => !seen.has(item.url) && Boolean(seen.add(item.url)))
      .map((item: any) => ({ title: String(item.title || item.url).slice(0, 180), url: item.url as string }));
    return response({ answer: answer.trim(), sources, model: result.model ?? "nvidia/nemotron-3.5-lightning:free" }, 200, origin);
  } catch (error) {
    const message = String(error);
    console.error("OpenRouter function failed", message.slice(0, 400));
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return response({
      error: timedOut
        ? "پاسخ‌گویی OpenRouter بیش از ۶۰ ثانیه طول کشید؛ دوباره امتحان کن."
        : "ارتباط با OpenRouter ناموفق بود. لطفاً دوباره امتحان کن.",
    }, 200, origin);
  }
});

