// Credit, not clicks.
//
// The model writes an answer as sentences, each claiming which sources it came from.
// We do not take the claim on trust. For every sentence we measure how much of it each
// source actually supports, and credit only sources that clear the bar. Numbers count
// most: a sentence that says "fell 4.2%" is only supported by a source containing 4.2.
//
// Output: a share per source that sums to 1 over the sentences that earned credit, plus a
// reason for every source that earned nothing. Pure and deterministic, so the same answer
// always pays the same way and anyone can re-run it from the receipt.

export interface SourceDoc {
  id: string; // ENS label or name, e.g. "coindesk.sources.citepay.eth"
  text: string; // the facts this source returned for this question
}

export interface Sentence {
  text: string;
  cites: string[]; // source ids the model claims
}

export interface SentenceCredit {
  text: string;
  claimed: string[];
  credited: { id: string; support: number; weight: number }[];
  rejected: { id: string; support: number; why: string }[];
}

export interface Attribution {
  sentences: SentenceCredit[];
  shares: Record<string, number>; // id -> 0..1, sums to 1 when anything was credited
  unpaid: Record<string, string>; // id -> why it earned nothing
  creditedSentences: number;
}

export const SUPPORT_MIN = 0.5; // a source must back at least half of a sentence's content

const STOP = new Set(
  ("a an and are as at be been but by for from has have he her his i if in into is it its of on or our " +
    "she so than that the their them then there these they this to was we were what when which while who " +
    "will with would you your also about after over under more most less than just very can could may might " +
    "says said according report reported reports today yesterday now new").split(" "),
);

const NUM = /[-+]?\$?\d[\d,]*(?:\.\d+)?%?/g;

export const normNumber = (n: string): string => n.replace(/[$,+]/g, "").replace(/^-/, "-");

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(NUM, " ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => w.replace(/(ing|ed|es|s)$/, "")); // light stemming

const numbers = (s: string): string[] => (s.match(NUM) ?? []).map(normNumber).filter((n) => /\d/.test(n));

// Numbers match when equal after rounding to what the sentence states ("$45,088" matches a
// source's 45088.12; "14%" matches 14.1), and never across a bigger gap than that.
const numMatch = (said: string, src: string): boolean => {
  const a = Number(said.replace(/%$/, "")), b = Number(src.replace(/%$/, ""));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return said === src;
  if (a === b) return true;
  const decimals = (said.split(".")[1] ?? "").replace(/%$/, "").length;
  const step = Math.pow(10, -decimals);
  return Math.abs(a - b) <= step * 0.5 + 1e-9 || (said.endsWith("%") && Math.abs(a - b) <= 0.15);
};

interface Coverage { words: Set<string>; nums: Set<string>; total: number }

// Which of the sentence's content words and numbers does `source` contain?
const cover = (sentence: string, source: string): Coverage & { sw: string[]; sn: string[] } => {
  const sw = [...new Set(words(sentence))];
  const sn = [...new Set(numbers(sentence))];
  const srcWords = new Set(words(source));
  const srcNums = numbers(source);
  return {
    sw,
    sn,
    words: new Set(sw.filter((w) => srcWords.has(w))),
    nums: new Set(sn.filter((n) => srcNums.some((m) => numMatch(n, m)))),
    total: sw.length + 3 * sn.length,
  };
};

const scoreOf = (c: { words: Set<string>; nums: Set<string> }, sw: string[], sn: string[]): number => {
  const total = sw.length + 3 * sn.length;
  if (total === 0) return 0;
  const score = (c.words.size + 3 * c.nums.size) / total;
  return sn.length > 0 && c.nums.size < sn.length ? Math.min(score, SUPPORT_MIN - 0.01) : score;
};

// How much of `sentence` does `source` back? 0..1. Numbers weigh 3x a word, and a single
// number the source does not contain caps support below the bar: wrong figures earn nothing.
export const support = (sentence: string, source: string): number => {
  const c = cover(sentence, source);
  return scoreOf(c, c.sw, c.sn);
};

// Several sources together: a sentence that joins two facts is backed when the cited
// sources between them cover it, and each is credited for the part it supplied.
const jointSupport = (sentence: string, sources: { id: string; text: string }[]) => {
  const parts = sources.map((s) => ({ id: s.id, c: cover(sentence, s.text) }));
  if (!parts.length) return { support: 0, parts: [] as { id: string; own: number }[] };
  const { sw, sn } = parts[0].c;
  const union = { words: new Set(parts.flatMap((p) => [...p.c.words])), nums: new Set(parts.flatMap((p) => [...p.c.nums])) };
  const sup = scoreOf(union, sw, sn);
  return { support: sup, parts: parts.map((p) => ({ id: p.id, own: p.c.words.size + 3 * p.c.nums.size })).filter((p) => p.own > 0) };
};

export const attribute = (sentences: Sentence[], sources: SourceDoc[]): Attribution => {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const raw: Record<string, number> = Object.fromEntries(sources.map((s) => [s.id, 0]));
  const out: SentenceCredit[] = [];
  let creditedSentences = 0;

  for (const s of sentences) {
    const credited: SentenceCredit["credited"] = [];
    const rejected: SentenceCredit["rejected"] = [];
    // Check the claimed sources first; if none holds up, look for the source that does.
    const claimed = s.cites.filter((id) => byId.has(id));
    for (const id of new Set(s.cites)) {
      if (!byId.has(id)) rejected.push({ id, support: 0, why: "not a source for this question" });
    }
    const score = (id: string) => support(s.text, byId.get(id)!.text);
    for (const id of claimed) {
      const sup = score(id);
      if (sup >= SUPPORT_MIN) credited.push({ id, support: sup, weight: 0 });
      else rejected.push({ id, support: sup, why: "cited, but the source does not say this" });
    }
    if (credited.length === 0 && claimed.length > 1) {
      const joint = jointSupport(s.text, claimed.map((id) => byId.get(id)!));
      if (joint.support >= SUPPORT_MIN) {
        const own = joint.parts.reduce((a, p) => a + p.own, 0);
        for (const p of joint.parts) {
          credited.push({ id: p.id, support: (joint.support * p.own) / own, weight: 0 });
          const r = rejected.findIndex((x) => x.id === p.id);
          if (r >= 0) rejected.splice(r, 1);
        }
      }
    }
    if (credited.length === 0) {
      let best: { id: string; sup: number } | null = null;
      for (const src of sources) {
        if (claimed.includes(src.id)) continue;
        const sup = score(src.id);
        if (sup >= SUPPORT_MIN && (!best || sup > best.sup)) best = { id: src.id, sup };
      }
      if (best) credited.push({ id: best.id, support: best.sup, weight: 0 });
    }
    if (credited.length) {
      creditedSentences++;
      const total = credited.reduce((a, c) => a + c.support, 0);
      for (const c of credited) {
        c.weight = c.support / total; // one sentence = one unit of credit
        raw[c.id] += c.weight;
      }
    }
    out.push({ text: s.text, claimed: s.cites, credited, rejected });
  }

  const shares: Record<string, number> = {};
  const unpaid: Record<string, string> = {};
  for (const src of sources) {
    if (raw[src.id] > 0) shares[src.id] = raw[src.id] / creditedSentences;
    else {
      const wasCited = sentences.some((s) => s.cites.includes(src.id));
      unpaid[src.id] = wasCited ? "cited, but nothing it said made it into the answer" : "read, not used";
    }
  }
  return { sentences: out, shares, unpaid, creditedSentences };
};
