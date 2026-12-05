import { test } from "node:test";
import assert from "node:assert/strict";
import { attribute, support, SUPPORT_MIN } from "../src/attribution.ts";
import { splitFee, MAX_PAYEES } from "../src/split.ts";

const SRC = [
  { id: "markets", text: "Bitcoin fell 4.2% on Friday to $91,300 after the Fed held rates at 4.5%." },
  { id: "chain", text: "Exchange inflows of BTC rose to 38,000 coins, the highest since March." },
  { id: "blog", text: "Ten tips for choosing a hardware wallet this holiday season." },
];

test("a sentence backed by its cited source earns that source the credit", () => {
  const a = attribute([{ text: "Bitcoin fell 4.2% to $91,300.", cites: ["markets"] }], SRC);
  assert.equal(a.shares.markets, 1);
  assert.equal(a.unpaid.blog, "read, not used");
});

test("a wrong number is never paid, even when cited", () => {
  assert.ok(support("Bitcoin fell 7.5% on Friday.", SRC[0].text) < SUPPORT_MIN);
  const a = attribute([{ text: "Bitcoin fell 7.5% on Friday.", cites: ["markets"] }], SRC);
  assert.deepEqual(a.shares, {});
  assert.equal(a.sentences[0].rejected[0].why, "cited, but the source does not say this");
});

test("a mis-cited fact is credited to the source that actually says it", () => {
  const a = attribute([{ text: "Exchange inflows rose to 38,000 BTC.", cites: ["markets"] }], SRC);
  assert.equal(a.shares.chain, 1);
  assert.equal(a.shares.markets, undefined);
});

test("shares follow usage across sentences and sum to 1", () => {
  const a = attribute(
    [
      { text: "Bitcoin fell 4.2% on Friday.", cites: ["markets"] },
      { text: "The Fed held rates at 4.5%.", cites: ["markets"] },
      { text: "Exchange inflows rose to 38,000 coins.", cites: ["chain"] },
      { text: "Nobody knows what happens next.", cites: [] },
    ],
    SRC,
  );
  assert.equal(a.creditedSentences, 3);
  assert.ok(Math.abs(a.shares.markets - 2 / 3) < 1e-9);
  assert.ok(Math.abs(a.shares.chain - 1 / 3) < 1e-9);
  assert.ok(Math.abs(Object.values(a.shares).reduce((x, y) => x + y, 0) - 1) < 1e-9);
});

test("invented source ids are rejected", () => {
  const a = attribute([{ text: "Bitcoin fell 4.2% on Friday.", cites: ["ghost", "markets"] }], SRC);
  assert.equal(a.sentences[0].rejected.find((r) => r.id === "ghost")?.why, "not a source for this question");
  assert.equal(a.shares.markets, 1);
});

test("split adds up to the fee exactly and the house keeps its cut plus dust", () => {
  const s = splitFee(1_000_003n, { a: 2 / 3, b: 1 / 3 }, { a: "0.0.1", b: "0.0.2" }, 0.4);
  const sum = s.house + s.payouts.reduce((x, p) => x + p.tinybars, 0n);
  assert.equal(sum, s.fee);
  assert.equal(s.payouts[0].account, "0.0.1");
  assert.ok(s.house >= 400_001n);
});

test("no credited source: the pool is marked unassigned, not paid to anyone", () => {
  const s = splitFee(100n, {}, {}, 0.4);
  assert.equal(s.payouts.length, 0);
  assert.equal(s.unassigned, 60n);
  assert.equal(s.house + 0n, 40n);
});

test("at most 9 sources are paid in one transfer", () => {
  const shares: Record<string, number> = {};
  const accts: Record<string, string> = {};
  for (let i = 0; i < 12; i++) ((shares[`s${i}`] = (i + 1) / 78), (accts[`s${i}`] = `0.0.${100 + i}`));
  const s = splitFee(10n ** 8n, shares, accts);
  assert.equal(s.payouts.length, MAX_PAYEES);
  assert.equal(s.house + s.payouts.reduce((x, p) => x + p.tinybars, 0n), s.fee);
});

test("a sentence joining two sources' facts pays both, by what each supplied", () => {
  const src = [
    { id: "oracle", text: '{"pair":"BTC-USD","price":45088.12,"volatility1h":0.8}' },
    { id: "gecko", text: "Bitcoin (BTC) is at $45,098, -14.1% in 24 hours." },
  ];
  const a = attribute([{ text: "Bitcoin is at about $45,088 per Oracle and $45,098 per CoinGecko.", cites: ["oracle", "gecko"] }], src);
  assert.ok(a.shares.oracle > 0 && a.shares.gecko > 0, JSON.stringify(a.sentences[0]));
  assert.ok(Math.abs(a.shares.oracle + a.shares.gecko - 1) < 1e-9);
});

test("rounded numbers match their source, a different figure does not", () => {
  assert.ok(support("BTC is at $45,088.", "price 45088.12") >= SUPPORT_MIN);
  assert.ok(support("BTC fell 14% today.", "BTC fell 14.1% today") >= SUPPORT_MIN);
  assert.ok(support("BTC is at $45,500.", "BTC price 45088.12") < SUPPORT_MIN);
});
