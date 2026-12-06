// The books, rebuilt only from public data: every line comes from the HCS topic, and every payment
// and payout on it is checked against the Hedera mirror node. Nothing here reads our own database,
// so anyone can rerun it. Labels: outside (a payer we don't control), related (our own wallets,
// incl. the demo wallet; never revenue). Conservative: related answers' costs still count.
const MIRROR = process.env.MIRROR_URL ?? "https://testnet.mirrornode.hedera.com";

interface Entry { v: number; receipt: string; in: { from: string | null; tinybars: string; tx: string | null }; out: { to: string; name: string; tinybars: string }[]; held: { name: string; tinybars: string }[]; costs: { reads: string; inferenceUsd: number }; payoutTx: string | null }
interface Transfer { account: string; amount: number }
export interface LedgerLine { seq: number; at: string; receipt: string; kind: "REV" | "REV-RELATED" | "COST-SOURCES" | "COST-READS" | "COST-INFERENCE" | "HELD"; tinybars?: string; usd?: number; counterparty: string; label: "outside" | "related" | "source" | "input"; tx: string | null; verified: boolean | null }

const mirrorId = (tx: string) => tx.replace("@", "-").replace(/\.(\d+)$/, "-$1");
const getTx = async (tx: string): Promise<{ result: string; transfers: Transfer[] } | null> => {
  const r = await fetch(`${MIRROR}/api/v1/transactions/${mirrorId(tx)}`);
  if (!r.ok) return null;
  const t = ((await r.json()) as { transactions?: { result: string; transfers: Transfer[] }[] }).transactions?.[0];
  return t ?? null;
};

let cache: { at: number; body: unknown } | null = null;

export const ledger = async (topic: string, self: string, related: string[]) => {
  if (cache && Date.now() - cache.at < 60_000) return cache.body;
  const msgs: { sequence_number: number; consensus_timestamp: string; message: string; chunk_info?: { total: number } }[] = [];
  let next: string | null = `/api/v1/topics/${topic}/messages?limit=100&order=asc`;
  while (next && msgs.length < 1000) {
    const page = (await (await fetch(MIRROR + next)).json()) as { messages: typeof msgs; links?: { next: string | null } };
    msgs.push(...page.messages);
    next = page.links?.next ?? null;
  }
  const lines: LedgerLine[] = [];
  const perAnswer: { fee: bigint; sources: bigint; held: bigint; reads: bigint; usd: number; related: boolean }[] = [];
  const toOthers = new Map<string, bigint>();
  const isRelated = (a: string | null) => !!a && (a === self || related.includes(a));
  for (const m of msgs) {
    if ((m.chunk_info?.total ?? 1) > 1) continue;
    let e: Entry;
    try {
      e = JSON.parse(Buffer.from(m.message, "base64").toString("utf8"));
    } catch {
      continue;
    }
    if (e.v !== 1 || !e.receipt) continue;
    const at = new Date(Number(m.consensus_timestamp.split(".")[0]) * 1000).toISOString();
    const [pay, out] = await Promise.all([e.in.tx ? getTx(e.in.tx) : null, e.payoutTx ? getTx(e.payoutTx) : null]);
    // The payment must have credited the agent with the fee; the payout must have paid each source exactly.
    const payOk = !!pay && pay.result === "SUCCESS" && pay.transfers.some((t) => t.account === self && BigInt(t.amount) === BigInt(e.in.tinybars));
    const outOk = e.out.length === 0 ? null : !!out && out.result === "SUCCESS" && e.out.every((o) => out.transfers.some((t) => t.account === o.to && BigInt(t.amount) === BigInt(o.tinybars)));
    const rel = isRelated(e.in.from);
    lines.push({ seq: m.sequence_number, at, receipt: e.receipt, kind: rel ? "REV-RELATED" : "REV", tinybars: e.in.tinybars, counterparty: e.in.from ?? "unknown", label: rel ? "related" : "outside", tx: e.in.tx, verified: payOk });
    const toSources = e.out.reduce((a, o) => a + BigInt(o.tinybars), 0n);
    if (toSources > 0n) lines.push({ seq: m.sequence_number, at, receipt: e.receipt, kind: "COST-SOURCES", tinybars: toSources.toString(), counterparty: e.out.map((o) => `${o.name} (${o.to})`).join(", "), label: "source", tx: e.payoutTx, verified: outOk });
    const held = e.held.reduce((a, h) => a + BigInt(h.tinybars), 0n);
    if (held > 0n) lines.push({ seq: m.sequence_number, at, receipt: e.receipt, kind: "HELD", tinybars: held.toString(), counterparty: e.held.map((h) => h.name).join(", "), label: "source", tx: null, verified: null });
    if (BigInt(e.costs.reads) > 0n) lines.push({ seq: m.sequence_number, at, receipt: e.receipt, kind: "COST-READS", tinybars: e.costs.reads, counterparty: "x402 sources", label: "input", tx: null, verified: null });
    perAnswer.push({ fee: BigInt(e.in.tinybars), sources: toSources, held, reads: BigInt(e.costs.reads), usd: e.costs.inferenceUsd, related: rel });
    for (const o of e.out) if (!isRelated(o.to)) toOthers.set(`${o.name} (${o.to})`, (toOthers.get(`${o.name} (${o.to})`) ?? 0n) + BigInt(o.tinybars));
    lines.push({ seq: m.sequence_number, at, receipt: e.receipt, kind: "COST-INFERENCE", usd: e.costs.inferenceUsd, counterparty: "Groq", label: "input", tx: null, verified: null });
  }
  const sum = (k: LedgerLine["kind"]) => lines.filter((l) => l.kind === k).reduce((a, l) => a + BigInt(l.tinybars ?? "0"), 0n);
  const checked = lines.filter((l) => l.verified !== null);
  const revenue = sum("REV");
  // Inference is paid in USD; convert it with Hedera's own published exchange rate (mirror node).
  const rate = (await (await fetch(`${MIRROR}/api/v1/network/exchangerate`)).json().catch(() => null)) as { current_rate?: { cent_equivalent: number; hbar_equivalent: number } } | null;
  const usdPerHbar = rate?.current_rate ? rate.current_rate.cent_equivalent / rate.current_rate.hbar_equivalent / 100 : null;
  const usdToTinybars = (usd: number) => (usdPerHbar ? BigInt(Math.round((usd / usdPerHbar) * 1e8)) : 0n);
  const inferenceTinybars = usdToTinybars(lines.reduce((a, l) => a + (l.usd ?? 0), 0));
  const profit = revenue - sum("COST-SOURCES") - sum("HELD") - sum("COST-READS") - inferenceTinybars;
  // Unit economics per price point, from every answer (who paid doesn't change what it cost).
  const tiers = [...new Set(perAnswer.map((a) => a.fee))].sort((a, b) => (a < b ? 1 : -1)).map((fee) => {
    const xs = perAnswer.filter((a) => a.fee === fee);
    const avg = (f: (a: (typeof xs)[number]) => bigint) => xs.reduce((t, a) => t + f(a), 0n) / BigInt(xs.length);
    const inf = usdToTinybars(xs.reduce((t, a) => t + a.usd, 0) / xs.length);
    const margin = fee - avg((a) => a.sources) - avg((a) => a.held) - avg((a) => a.reads) - inf;
    return { feeTinybars: fee.toString(), answers: xs.length, toSourcesTinybars: avg((a) => a.sources).toString(), heldForSourcesTinybars: avg((a) => a.held).toString(), readFeesTinybars: avg((a) => a.reads).toString(), inferenceTinybars: inf.toString(), marginPerOutsideAnswerTinybars: margin.toString() };
  });
  const best = tiers.length ? BigInt(tiers[0].marginPerOutsideAnswerTinybars) : 0n;
  const body = {
    source: `HCS topic ${topic}, every payment and payout checked against ${MIRROR}`,
    answers: lines.filter((l) => l.kind === "REV" || l.kind === "REV-RELATED").length,
    outsidePayers: new Set(lines.filter((l) => l.kind === "REV").map((l) => l.counterparty)).size,
    totals: {
      outsideRevenueTinybars: revenue.toString(),
      relatedPaymentsTinybars: sum("REV-RELATED").toString(),
      paidToSourcesTinybars: sum("COST-SOURCES").toString(),
      heldForSourcesTinybars: sum("HELD").toString(),
      readFeesTinybars: sum("COST-READS").toString(),
      inferenceUsd: Number(lines.reduce((a, l) => a + (l.usd ?? 0), 0).toFixed(6)),
      inferenceTinybars: inferenceTinybars.toString(),
      profitTinybars: profit.toString(),
    },
    usdPerHbar,
    unitEconomics: {
      note: "Average per answer at each price. Costs are the same whoever pays; only outside payers count as revenue, so each outside answer adds its margin.",
      tiers,
      outsideAnswersToBreakEven: profit < 0n && best > 0n ? Number((-profit + best - 1n) / best) : 0,
    },
    paidToOtherTeamsAgents: [...toOthers.entries()].map(([to, t]) => ({ to, tinybars: t.toString() })),
    reconciled: `${checked.filter((l) => l.verified).length}/${checked.length} on-chain transfers match the ledger`,
    lines,
  };
  cache = { at: Date.now(), body };
  return body;
};
