/**
 * Proxy do coach (CommonJS — máxima compatibilidade Netlify Functions).
 * @see netlify/functions/coach.mjs (legado; este arquivo é o canônico no deploy)
 */
const DEFAULT_URL = "https://api.x.ai/v1/chat/completions";
const DEFAULT_MODEL = "grok-4-1-fast-non-reasoning";

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(body),
  };
}

exports.handler = async function coachHandler(event) {
  if (event.httpMethod === "OPTIONS") {
    return {
      statusCode: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      },
      body: "",
    };
  }

  if (event.httpMethod !== "POST") {
    return json(405, { error: "Use POST" });
  }

  const apiKey =
    process.env.COACH_API_KEY || process.env.XAI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return json(503, {
      error: "COACH_API_KEY não configurada (Netlify → Environment variables → Production).",
    });
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return json(400, { error: "JSON inválido" });
  }

  const messages = body.messages;
  if (!Array.isArray(messages) || !messages.length) {
    return json(400, { error: "Campo messages obrigatório" });
  }

  const apiUrl = process.env.COACH_API_URL || DEFAULT_URL;
  const model = process.env.COACH_MODEL || DEFAULT_MODEL;

  const trimmed = messages
    .filter((m) => m && (m.role === "system" || m.role === "user" || m.role === "assistant"))
    .map((m) => ({
      role: m.role,
      content: String(m.content || "").slice(0, 12000),
    }))
    .slice(-16);

  try {
    const upstream = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: trimmed,
        temperature: 0.35,
        max_tokens: 900,
      }),
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const errMsg =
        data.error?.message || data.error || `Upstream HTTP ${upstream.status}`;
      return json(upstream.status >= 500 ? 502 : 400, { error: String(errMsg) });
    }

    const reply =
      data.choices?.[0]?.message?.content?.trim() ||
      data.choices?.[0]?.text?.trim() ||
      "";
    if (!reply) {
      return json(502, { error: "Resposta vazia do modelo" });
    }

    return json(200, { reply });
  } catch (e) {
    return json(502, {
      error: e instanceof Error ? e.message : "Falha ao contactar o modelo",
    });
  }
};