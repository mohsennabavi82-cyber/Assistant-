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

    const requestBody: Record<string, unknown> = {
      model: "openrouter/free",
      max_tokens: 600,
      temperature: 0.4,
      messages: [
        {
          role: "system",
          content: webSearch
            ? "تو دستیار LIFEOS هستی. پاسخ را به فارسی روان، دقیق و متناسب با سن نوجوان بده. برای تحقیق، از جست‌وجوی زنده استفاده کن، نکات مهم را با لینک منبع مستند کن و اگر منابع اختلاف دارند شفاف بگو. داده‌های داشبورد و اطلاعات شخصی را درخواست نکن."
            : "تو دستیار LIFEOS هستی. پاسخ را به فارسی روان، دقیق و متناسب با سن نوجوان بده. اطلاعات شخصی یا داده‌های داشبورد را درخواست نکن. اگر پاسخ به اطلاعات روز نیاز دارد ولی جست‌وجو فعال نیست، این محدودیت را شفاف بگو.",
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
    });

    if (!upstream.ok) {
      console.error("OpenRouter request failed", upstream.status);
      return response({ error: upstream.status === 429 ? "سهمیهٔ رایگان فعلاً پر شده؛ کمی بعد دوباره امتحان کن." : "پاسخ‌گیری از OpenRouter ناموفق بود." }, 502, origin);
    }
    const result = await upstream.json();
    const message = result?.choices?.[0]?.message;
    const answer = message?.content;
    if (typeof answer !== "string" || !answer.trim()) {
      return response({ error: "مدل فعلاً پاسخ متنی برنگرداند. دوباره امتحان کن." }, 502, origin);
    }
    const seen = new Set<string>();
    const sources = (Array.isArray(message.annotations) ? message.annotations : [])
      .filter((item: any) => item?.type === "url_citation" || item?.url_citation)
      .map((item: any) => item?.url_citation ?? item)
      .filter((item: any) => typeof item?.url === "string" && /^https?:\/\//i.test(item.url))
      .filter((item: any) => !seen.has(item.url) && Boolean(seen.add(item.url)))
      .map((item: any) => ({ title: String(item.title || item.url).slice(0, 180), url: item.url as string }));
    const sourceList = sources.length
      ? "\n\nمنابع وب:\n" + sources.map((source: { title: string; url: string }) => source.title + " — " + source.url).join("\n")
      : "";
    return response({ answer: answer.trim() + sourceList, sources, model: result.model ?? "openrouter/free" }, 200, origin);
  } catch (error) {
    console.error("OpenRouter function failed", String(error));
    return response({ error: "در پردازش پرسش خطایی رخ داد." }, 500, origin);
  }
});

