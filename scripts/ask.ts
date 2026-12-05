// Ask Cite & Pay as an outside buyer: pays the x402 price from YOUR account, prints the
// answer and the receipt. Your key stays on your machine.
// Usage: BUYER_ACCOUNT_ID=0.0.x BUYER_PRIVATE_KEY=... npx tsx scripts/ask.ts "your question" [url]
import "dotenv/config";
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";

const [question, base = process.env.CITEPAY_URL ?? "http://localhost:8787"] = process.argv.slice(2);
const id = process.env.BUYER_ACCOUNT_ID, raw = process.env.BUYER_PRIVATE_KEY;
if (!question || !id || !raw) throw new Error('usage: BUYER_ACCOUNT_ID=… BUYER_PRIVATE_KEY=… npx tsx scripts/ask.ts "question" [url]');
const key = (process.env.BUYER_KEY_TYPE ?? "ecdsa") === "ed25519" ? PrivateKey.fromStringED25519(raw) : PrivateKey.fromStringECDSA(raw);
const client = new x402Client().register("hedera:*", new ExactHederaScheme(createClientHederaSigner(id, key, { network: "hedera:testnet" })));

const url = `${base}/api/ask`;
const body = JSON.stringify({ question });
const init = { method: "POST", headers: { "content-type": "application/json" }, body };
const first = await fetch(url, init);
if (first.status !== 402) throw new Error(`expected 402, got ${first.status}: ${await first.text()}`);
const req = decodePaymentRequiredHeader(first.headers.get("payment-required")!);
console.log(`price: ${Number(req.accepts[0].amount) / 1e8} HBAR → ${req.accepts[0].payTo}`);
const sig = encodePaymentSignatureHeader(await client.createPaymentPayload(req));
const t = Date.now();
const res = await fetch(url, { ...init, headers: { ...init.headers, "payment-signature": sig } });
const r = await res.json() as any;
if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(r)}`);
console.log(`\n${r.answer.map((s: any) => "• " + s.text).join("\n")}\n`);
for (const p of r.payouts) console.log(`paid  ${p.label}: ${Number(p.tinybars) / 1e8} HBAR → ${p.account}`);
for (const h of r.held) console.log(`held  ${h.label}: ${Number(h.tinybars) / 1e8} HBAR`);
console.log(`\nyour payment: https://hashscan.io/testnet/transaction/${r.paymentTx}`);
if (r.payoutTx) console.log(`source payout: https://hashscan.io/testnet/transaction/${r.payoutTx}`);
console.log(`receipt: ${base}/r/${r.id}   (${Date.now() - t} ms)`);
