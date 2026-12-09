// POST /api/chat  { question, facts }
// Grounded analyst Q&A. Answers that quote a figure not in `facts` are rejected.
import { cleanQuestion, validateFacts, chatGroundingCheck, deterministicAnswer, CHAT_SYSTEM } from "../../shared/chat.js";
import { runModel } from "../../shared/ai.js";

const H = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return new Response(JSON.stringify({ error: "invalid JSON" }), { status: 400, headers: H }); }
  const question = cleanQuestion(body?.question);
  const err = validateFacts(body?.facts);
  if (question.length < 3 || err) return new Response(JSON.stringify({ error: err ?? "ask a question" }), { status: 422, headers: H });
  const facts = body.facts;

  const fallback = (reason) =>
    new Response(JSON.stringify({ answer: deterministicAnswer(question, facts), source: "rules", reason }), { headers: H });
  if (!env.AI) return fallback("Workers AI binding not configured");

  const history = Array.isArray(body.history)
    ? body.history.slice(-4).filter((m) => ["user", "assistant"].includes(m?.role)).map((m) => ({ role: m.role, content: String(m.content).slice(0, 600) }))
    : [];

  const t0 = Date.now();
  try {
    const { text: raw, model } = await runModel(env, {
        messages: [
          { role: "system", content: `${CHAT_SYSTEM}\nFACTS: ${JSON.stringify(facts)}` },
          ...history,
          { role: "user", content: question },
        ],
        temperature: 0.1,
        max_tokens: 320,
    });
    const answer = String(raw).trim();
    if (!answer) return fallback("empty model response");
    const issues = chatGroundingCheck(answer, facts);
    if (issues.length) return fallback(`grounding check rejected figures not in the data: ${issues.slice(0, 3).join(", ")}`);
    return new Response(JSON.stringify({ answer, source: "workers-ai", model, latency_ms: Date.now() - t0 }), { headers: H });
  } catch (e) {
    return fallback(`Workers AI unavailable: ${String(e?.message ?? e).split("\n")[0].slice(0, 80)}`);
  }
}
