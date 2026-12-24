// Gemini API の呼び出し。混雑や一時的な失敗は間をあけて試し直す。キーは環境変数から読み、表示しない。
const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error("GEMINI_API_KEY がありません。.env.example を .env にコピーして、キーを書いてください。");
  process.exit(1);
}

export async function call(model, method, body) {
  for (let attempt = 0; ; attempt++) {
    let status = "network";
    try {
      const res = await fetch(`${BASE}/${model}:${method}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180_000),
      });
      if (res.ok) return await res.json();
      status = res.status;
      if (![429, 500, 502, 503, 504].includes(status)) {
        const message = (await res.json().catch(() => ({}))).error?.message ?? "";
        throw Object.assign(new Error(`Gemini API ${status}: ${message}`), {
          fatal: true,
        });
      }
    } catch (e) {
      if (e.fatal || attempt >= 6) throw e;
    }
    if (attempt >= 6) throw new Error(`Gemini API ${status}: 試し直しても失敗しました`);
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
}

/** items を limit 個ずつ並行して処理する */
export async function pool(items, limit, fn) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
}
