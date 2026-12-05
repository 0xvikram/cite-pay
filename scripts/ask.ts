// Ask Cite & Pay as an outside buyer: pays the x402 price from YOUR account, prints the
// answer and where the money went. Your key stays on your machine.
// Usage: BUYER_ACCOUNT_ID=0.0.x BUYER_PRIVATE_KEY=... npx tsx scripts/ask.ts "your question" [url]
import "dotenv/config";
import { buyerClient, paidAsk } from "../src/buyer.ts";

const [question, base = process.env.CITEPAY_URL ?? "http://localhost:8787"] = process.argv.slice(2);
const id = process.env.BUYER_ACCOUNT_ID, raw = process.env.BUYER_PRIVATE_KEY;
if (!question || !id || !raw) throw new Error('usage: BUYER_ACCOUNT_ID=… BUYER_PRIVATE_KEY=… npx tsx scripts/ask.ts "question" [url]');
const t = Date.now();
const { price, receipt: r } = await paidAsk(base, question, buyerClient(id, raw, process.env.BUYER_KEY_TYPE ?? "ecdsa"));
console.log(`paid ${Number(price.amount) / 1e8} HBAR → ${price.payTo}\n`);
console.log(r.answer.map((s: { text: string }) => "• " + s.text).join("\n") + "\n");
for (const p of r.payouts) console.log(`paid  ${p.label}: ${Number(p.tinybars) / 1e8} HBAR → ${p.account}`);
for (const h of r.held) console.log(`held  ${h.label}: ${Number(h.tinybars) / 1e8} HBAR`);
console.log(`\nyour payment: https://hashscan.io/testnet/transaction/${r.paymentTx}`);
if (r.payoutTx) console.log(`source payout: https://hashscan.io/testnet/transaction/${r.payoutTx}`);
console.log(`receipt: ${base}/#/r/${r.id}   (${Date.now() - t} ms)`);
