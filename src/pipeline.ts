// One paid question, end to end:
//   gather facts from every source → write a cited answer → check every citation →
//   split the fee by credit → pay the claimed sources in one Hedera transfer →
//   append the receipt to the public HCS ledger.
import { createHash } from "node:crypto";
import { attribute, type Attribution } from "./attribution.ts";
import type { Writer } from "./answer.ts";
import { splitFee, type Split } from "./split.ts";
import type { Fetched, SourceAdapter } from "./sources/types.ts";

export interface Receipt {
  id: string; // short hash of question + time, also the transfer memo
  question: string;
  askedAt: string;
  payer?: string; // asker's Hedera account (proven by the x402 signature)
  paymentTx?: string; // the asker's x402 settlement
  feeTinybars: string;
  sources: { id: string; label: string; kind: string; payTo?: string; operator: string; chars: number; readCost: string; readTx?: string; error?: string }[];
  answer: Attribution["sentences"];
  sourceText: Record<string, string>; // what each source said (trimmed), so anyone can re-check the credit
  shares: Record<string, number>;
  unpaid: Record<string, string>;
  payouts: { id: string; label: string; account: string; tinybars: string; share: number }[];
  held: { id: string; label: string; tinybars: string; share: number }[]; // credit for unclaimed sources
  houseTinybars: string;
  costs: { readsTinybars: string; inferenceUsd: number };
  payoutTx?: string;
  ledgerTx?: string;
  model: string;
  ms: number;
}

export interface Payer {
  pay(split: Split, memo: string): Promise<string | null>; // returns transaction id
  log(entry: object): Promise<string | null>; // returns HCS transaction id
}

export const receiptId = (question: string, at: string) =>
  createHash("sha256").update(question + at).digest("hex").slice(0, 12);

export const gather = async (adapters: SourceAdapter[], question: string): Promise<Fetched[]> => {
  const runs = await Promise.all(
    adapters.map(async (a) => {
      const t = Date.now();
      try {
        const got = await a.fetch(question);
        return got.map((g) => ({ ...g, ms: Date.now() - t }));
      } catch (e) {
        return [] as Fetched[]; // one slow or broken source never blocks the answer
      }
    }),
  );
  return runs.flat().filter((f) => f.text.trim().length > 0);
};

export const answerQuestion = async (opts: {
  question: string;
  feeTinybars: bigint;
  adapters: SourceAdapter[];
  writer: Writer;
  payer?: Payer;
  houseCut?: number;
  asker?: { account?: string; paymentTx?: string };
}): Promise<Receipt> => {
  const t0 = Date.now();
  const askedAt = new Date().toISOString();
  const id = receiptId(opts.question, askedAt);
  const fetched = await gather(opts.adapters, opts.question);
  const docs = fetched.map((f) => ({ id: f.source.id, text: f.text }));
  const written = await opts.writer.write(opts.question, docs);
  const attr = attribute(written.sentences, docs);

  // Every credited source has a share; only sources with a Hedera account are paid now.
  // The rest of the pool is booked as held for them, never quietly kept.
  const accounts: Record<string, string> = {};
  for (const f of fetched) if (f.source.payTo) accounts[f.source.id] = f.source.payTo;
  const everyone = splitFee(opts.feeTinybars, attr.shares, Object.fromEntries(Object.keys(attr.shares).map((k) => [k, accounts[k] ?? "held"])), opts.houseCut);
  const paid = everyone.payouts.filter((p) => p.account !== "held");
  const held = everyone.payouts.filter((p) => p.account === "held");
  const split: Split = { ...everyone, payouts: paid };

  const label = (sid: string) => fetched.find((f) => f.source.id === sid)?.source.label ?? sid;
  const readCost = fetched.reduce((a, f) => a + f.readCostTinybars, 0n);
  const receipt: Receipt = {
    id,
    question: opts.question,
    askedAt,
    payer: opts.asker?.account,
    paymentTx: opts.asker?.paymentTx,
    feeTinybars: opts.feeTinybars.toString(),
    sources: fetched.map((f) => ({
      id: f.source.id,
      label: f.source.label,
      kind: f.source.kind,
      payTo: f.source.payTo,
      operator: f.source.operator,
      chars: f.text.length,
      readCost: f.readCostTinybars.toString(),
      readTx: f.readTx,
      error: f.error,
    })),
    answer: attr.sentences,
    sourceText: Object.fromEntries(fetched.map((f) => [f.source.id, f.text.slice(0, 900)])),
    shares: attr.shares,
    unpaid: attr.unpaid,
    payouts: paid.map((p) => ({ id: p.id, label: label(p.id), account: p.account, tinybars: p.tinybars.toString(), share: p.share })),
    held: held.map((p) => ({ id: p.id, label: label(p.id), tinybars: p.tinybars.toString(), share: p.share })),
    houseTinybars: (everyone.house).toString(),
    costs: { readsTinybars: readCost.toString(), inferenceUsd: written.costUsd },
    model: written.model,
    ms: 0,
  };

  if (opts.payer) await settleSources(receipt, opts.payer);
  receipt.ms = Date.now() - t0;
  return receipt;
};

// Pay the sources a receipt credits in one transfer, then append its line to the HCS ledger.
export const settleSources = async (r: Receipt, payer: Payer): Promise<Receipt> => {
  const payouts = r.payouts.map((p) => ({ id: p.id, account: p.account, share: p.share, tinybars: BigInt(p.tinybars) }));
  const split: Split = { fee: BigInt(r.feeTinybars), house: BigInt(r.houseTinybars), pool: 0n, unassigned: 0n, payouts };
  r.payoutTx = (await payer.pay(split, `cite:${r.id}`)) ?? undefined;
  r.ledgerTx =
    (await payer.log({
      v: 1,
      receipt: r.id,
      in: { from: r.payer ?? null, tinybars: r.feeTinybars, tx: r.paymentTx ?? null },
      out: r.payouts.map((p) => ({ to: p.account, name: p.id, tinybars: p.tinybars })),
      held: r.held.map((h) => ({ name: h.id, tinybars: h.tinybars })),
      costs: { reads: r.costs.readsTinybars, inferenceUsd: Number(r.costs.inferenceUsd.toFixed(6)) },
      payoutTx: r.payoutTx ?? null,
    })) ?? undefined;
  return r;
};
