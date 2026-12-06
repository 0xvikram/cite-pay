// An x402 buyer: POST a question, answer the 402 with a signed Hedera payment, return the
// receipt. Used by scripts/ask.ts (your own key, your machine) and by the demo button
// (the related-party demo wallet, never counted as revenue).
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";

export const buyerClient = (accountId: string, rawKey: string, keyType = "ecdsa") => {
  const key = keyType === "ed25519" ? PrivateKey.fromStringED25519(rawKey) : PrivateKey.fromStringECDSA(rawKey);
  return new x402Client().register("hedera:*", new ExactHederaScheme(createClientHederaSigner(accountId, key, { network: "hedera:testnet" })));
};

export const paidAsk = async (base: string, question: string, client: x402Client, path = "/api/ask") => {
  const url = `${base}${path}`;
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question }) };
  const first = await fetch(url, init);
  if (first.status !== 402) throw new Error(`expected 402, got ${first.status}: ${(await first.text()).slice(0, 200)}`);
  const req = decodePaymentRequiredHeader(first.headers.get("payment-required")!);
  const sig = encodePaymentSignatureHeader(await client.createPaymentPayload(req));
  const res = await fetch(url, { ...init, headers: { ...init.headers, "payment-signature": sig } });
  const body = await res.json();
  if (!res.ok) throw new Error(`${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return { price: req.accepts[0], receipt: body };
};
