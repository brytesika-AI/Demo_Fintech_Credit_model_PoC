// Workers AI model runner with an ordered fallback chain.
// Cloudflare retires models (e.g. @cf/meta/llama-3.1-8b-instruct on 2026-05-30), so the app
// tries current models in order and remembers the first that answers. Override with env.AI_MODEL.
export const MODEL_CHAIN = [
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/meta/llama-3.1-8b-instruct-fp8",
  "@cf/mistralai/mistral-small-3.1-24b-instruct",
  "@cf/meta/llama-4-scout-17b-16e-instruct",
];

let working = null; // per-isolate cache of the model that last succeeded

function textOf(out) {
  if (out == null) return "";
  if (typeof out === "string") return out;
  if (typeof out.response === "string") return out.response;
  if (out.response && typeof out.response === "object") return JSON.stringify(out.response);
  const c = out.choices?.[0]?.message?.content;
  if (typeof c === "string") return c;
  return "";
}

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

/** Returns { text, model, tried }. Throws only if every model fails. */
export async function runModel(env, inputs, { timeoutMs = 15000 } = {}) {
  const chain = [...new Set([env.AI_MODEL, working, ...MODEL_CHAIN].filter(Boolean))];
  const tried = [];
  for (const model of chain) {
    try {
      const text = textOf(await withTimeout(env.AI.run(model, inputs), timeoutMs));
      if (!text.trim()) throw new Error("empty response");
      working = model;
      return { text, model, tried };
    } catch (e) {
      tried.push(`${model.split("/").pop()}: ${String(e?.message ?? e).split("\n")[0].slice(0, 60)}`);
      if (working === model) working = null;
    }
  }
  throw new Error(`all models failed (${tried.join(" | ")})`);
}
