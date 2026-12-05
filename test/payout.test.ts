import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPayout } from "../src/hedera/payout.ts";
import { splitFee } from "../src/split.ts";

test("the payout transfer is balanced: agent debit equals the sum of source credits", () => {
  const split = splitFee(50_000_000n, { a: 0.75, b: 0.25 }, { a: "0.0.1001", b: "0.0.1002" }, 0.4);
  const tx = buildPayout("0.0.9999", split, "cite:abc123");
  const transfers = [...tx.hbarTransfers.__map.entries()].map(([acct, h]) => [acct.toString(), BigInt(h.toTinybars().toString())] as const);
  const sum = transfers.reduce((a, [, t]) => a + t, 0n);
  assert.equal(sum, 0n);
  const agent = transfers.find(([a]) => a === "0.0.9999")![1];
  assert.equal(-agent, 30_000_000n); // 60% of 0.5 HBAR goes to sources
  assert.equal(tx.transactionMemo, "cite:abc123");
});
