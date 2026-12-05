import { test } from "node:test";
import assert from "node:assert/strict";
import { answerQuestion, type Payer } from "../src/pipeline.ts";
import type { SourceAdapter } from "../src/sources/types.ts";
import type { Writer } from "../src/answer.ts";

const adapter = (id: string, text: string, payTo?: string): SourceAdapter => ({
  name: id,
  topics: ["crypto"],
  fetch: async () => [{ source: { id, label: id, kind: payTo ? "x402" : "open", payTo, topics: [], operator: id }, text, readCostTinybars: 0n }],
});

const writer: Writer = {
  write: async () => ({
    model: "fake",
    costUsd: 0.0001,
    sentences: [
      { text: "Bitcoin fell 14% to $44,679 in 24 hours.", cites: ["prices"] },
      { text: "Futures selling hit the market.", cites: ["wire"] },
    ],
  }),
};

test("paid sources go in the transfer, unclaimed ones are held, the books balance", async () => {
  const sent: { memo: string; total: bigint }[] = [];
  const logs: object[] = [];
  const payer: Payer = {
    pay: async (split, memo) => (sent.push({ memo, total: split.payouts.reduce((a, p) => a + p.tinybars, 0n) }), "0.0.9@1.2"),
    log: async (e) => (logs.push(e), "0.0.9@1.3"),
  };
  const r = await answerQuestion({
    question: "Why did bitcoin drop?",
    feeTinybars: 100_000_000n,
    writer,
    payer,
    adapters: [
      adapter("prices", "Bitcoin is at $44,679, down 14% in 24 hours.", "0.0.5005"),
      adapter("wire", "Why is Bitcoin dropping? Futures selling hits the market."),
      adapter("noise", "Ten holiday gift ideas."),
    ],
  });
  assert.equal(r.payouts.length, 1);
  assert.equal(r.payouts[0].account, "0.0.5005");
  assert.equal(r.held.length, 1);
  assert.equal(r.held[0].id, "wire");
  assert.equal(r.unpaid.noise, "read, not used");
  const total = BigInt(r.houseTinybars) + r.payouts.reduce((a, p) => a + BigInt(p.tinybars), 0n) + r.held.reduce((a, h) => a + BigInt(h.tinybars), 0n);
  assert.equal(total, 100_000_000n);
  assert.equal(sent[0].memo, `cite:${r.id}`);
  assert.equal(r.payoutTx, "0.0.9@1.2");
  assert.equal(logs.length, 1);
});

import { books } from "../src/server/app.ts";
test("books: related payers never count as revenue, but their costs still do", () => {
  const base = { question: "q", askedAt: "", feeTinybars: "50000000", sources: [], answer: [], shares: {}, unpaid: {}, sourceText: {}, model: "m", ms: 0, costs: { readsTinybars: "1000000", inferenceUsd: 0.001 }, houseTinybars: "20000000" };
  const rs = [
    { ...base, id: "a", payer: "0.0.7", paymentTx: "t1", payouts: [{ id: "x", label: "X", account: "0.0.9", tinybars: "30000000", share: 1 }], held: [] },
    { ...base, id: "b", payer: "0.0.8", paymentTx: "t2", payouts: [], held: [{ id: "y", label: "Y", tinybars: "30000000", share: 1 }] },
  ];
  const b = books(rs as never, "0.0.1", ["0.0.8"]);
  assert.equal(b.revenueTinybars, "50000000");
  assert.equal(b.excludedRelatedPaymentsTinybars, "50000000");
  assert.equal(b.outsidePayers, 1);
  assert.equal(b.profitTinybars, String(50000000 - 30000000 - 30000000 - 2000000));
});
