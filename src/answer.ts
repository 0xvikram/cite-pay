// The writer. Given the question and what each source returned, the model writes a short
// answer as sentences, each naming the sources it came from. It is told to use only the
// facts given; attribution.ts then checks every claim before anyone is paid.
import type { Sentence, SourceDoc } from "./attribution.ts";

export interface Writer {
  write(question: string, sources: SourceDoc[]): Promise<{ sentences: Sentence[]; model: string; costUsd: number }>;
}

const SYSTEM = `You answer questions using ONLY the numbered source facts provided.
Return JSON: {"sentences":[{"text":"...","cites":["<source id>"]}]}.
Rules:
- 3 to 6 short sentences. Plain words. Copy numbers exactly as the sources state them.
- Every sentence that states a fact must cite the source id(s) it came from.
- If the sources do not answer the question, say so in one sentence with "cites": [].
- Never invent facts, sources or numbers.`;

export const groqWriter = (apiKey: string, model = process.env.GROQ_MODEL ?? "openai/gpt-oss-120b"): Writer => ({
  async write(question, sources) {
    const facts = sources.map((s) => `[${s.id}]\n${s.text.slice(0, 1800)}`).join("\n\n");
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: `Question: ${question}\n\nSource facts:\n${facts}` },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!r.ok) throw new Error(`writer failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as {
      choices: { message: { content: string } }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };
    const parsed = parseSentences(j.choices[0]?.message?.content ?? "");
    // Inference is a real input cost on the books, priced at the provider's list rate
    // (USD per million tokens, overridable) even when a free tier absorbs it.
    const small = model.includes("20b");
    const inRate = Number((small ? process.env.QUICK_USD_PER_M_IN : process.env.WRITER_USD_PER_M_IN) ?? (small ? 0.075 : 0.15));
    const outRate = Number((small ? process.env.QUICK_USD_PER_M_OUT : process.env.WRITER_USD_PER_M_OUT) ?? (small ? 0.3 : 0.6));
    const u = j.usage ?? { prompt_tokens: 0, completion_tokens: 0 };
    const costUsd = (u.prompt_tokens * inRate + u.completion_tokens * outRate) / 1e6;
    return { sentences: parsed, model, costUsd };
  },
});

export const parseSentences = (raw: string): Sentence[] => {
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return [];
    try {
      j = JSON.parse(m[0]);
    } catch {
      return [];
    }
  }
  const list = (j as { sentences?: unknown }).sentences;
  if (!Array.isArray(list)) return [];
  return list
    .map((s) => ({
      text: String((s as { text?: unknown }).text ?? "").trim(),
      cites: Array.isArray((s as { cites?: unknown }).cites) ? ((s as { cites: unknown[] }).cites.map(String)) : [],
    }))
    .filter((s) => s.text.length > 0)
    .slice(0, 8);
};
