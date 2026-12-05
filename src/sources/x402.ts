// Outside sources that sell facts over x402. We pay their read price from the agent's own
// account (never more than the cap we set), keep the settlement transaction as proof, and
// the answer then also pays them their share of credit if it used what they said.
import { createClientHederaSigner, PrivateKey } from "@x402/hedera";
import { ExactHederaScheme } from "@x402/hedera/exact/client";
import { x402Client } from "@x402/core/client";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { SourceAdapter, SourceInfo } from "./types.ts";

export interface X402SourceSpec {
  info: SourceInfo; // payTo, endpoint, readPriceTinybars set
  method: "GET" | "POST";
  // {q} is replaced by the question (URL-encoded for GET). For POST, `body` is JSON with {q}.
  url: string;
  body?: Record<string, unknown>;
  // Pull the facts out of the JSON reply: dotted paths joined, or the whole body if absent.
  pick?: string[];
  relevant?: RegExp; // only call it for questions it can answer
  // Pick the URL from the question: first route whose pattern matches wins; {1} is replaced
  // by the first capture group. Used instead of `url` when present.
  routes?: { match: RegExp; url: string }[];
}

const MAX_READ = BigInt(process.env.MAX_READ_TINYBARS ?? "20000000"); // 0.2 HBAR cap per read

let payClient: x402Client | null = null;
const signerClient = (): x402Client | null => {
  if (payClient) return payClient;
  const id = process.env.HEDERA_ACCOUNT_ID, raw = process.env.HEDERA_PRIVATE_KEY;
  if (!id || !raw) return null;
  const key = (process.env.HEDERA_KEY_TYPE ?? "ecdsa").toLowerCase() === "ed25519" ? PrivateKey.fromStringED25519(raw) : PrivateKey.fromStringECDSA(raw);
  const signer = createClientHederaSigner(id, key, { network: process.env.X402_NETWORK ?? "hedera:testnet" });
  payClient = new x402Client().register("hedera:*", new ExactHederaScheme(signer));
  return payClient;
};

const get = (o: unknown, path: string): unknown => path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), o);

const fill = (v: unknown, q: string): unknown =>
  typeof v === "string" ? v.replaceAll("{q}", q) : Array.isArray(v) ? v.map((x) => fill(x, q)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, q)])) : v;

export const x402Source = (spec: X402SourceSpec): SourceAdapter => ({
  name: spec.info.label,
  topics: spec.info.topics,
  async fetch(question) {
    if (spec.relevant && !spec.relevant.test(question)) return [];
    let url = spec.url.replace("{q}", encodeURIComponent(question));
    if (spec.routes) {
      const hit = spec.routes.map((r) => ({ r, m: question.match(r.match) })).find((x) => x.m);
      if (!hit) return [];
      url = hit.r.url.replace("{1}", encodeURIComponent(hit.m![1] ?? ""));
    }
    const init: RequestInit = {
      method: spec.method,
      headers: { "content-type": "application/json" },
      body: spec.method === "POST" ? JSON.stringify(fill(spec.body ?? { q: "{q}" }, question)) : undefined,
      signal: AbortSignal.timeout(20_000),
    };
    const first = await fetch(url, init);
    let res = first;
    let readTx: string | undefined;
    let cost = 0n;
    if (first.status === 402) {
      const challenge = first.headers.get("payment-required");
      const client = signerClient();
      if (!challenge || !client) return [{ source: spec.info, text: "", readCostTinybars: 0n, error: "cannot pay" }];
      const req = decodePaymentRequiredHeader(challenge);
      const offer = req.accepts.find((a) => String(a.network).startsWith("hedera"));
      if (!offer || BigInt(offer.amount) > MAX_READ) return [{ source: spec.info, text: "", readCostTinybars: 0n, error: "over read cap" }];
      // The source's ENS records are its promise: never pay more than its listed price, and
      // never pay anyone but its listed account.
      if (spec.info.readPriceTinybars !== undefined && BigInt(offer.amount) > spec.info.readPriceTinybars)
        return [{ source: spec.info, text: "", readCostTinybars: 0n, error: "asked more than its listed price" }];
      if (spec.info.payTo && offer.payTo !== spec.info.payTo)
        return [{ source: spec.info, text: "", readCostTinybars: 0n, error: "payment address differs from its listed account" }];
      const payload = await client.createPaymentPayload(req);
      res = await fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), "payment-signature": encodePaymentSignatureHeader(payload) }, signal: AbortSignal.timeout(30_000) });
      const s = res.headers.get("payment-response");
      if (s) {
        const settled = JSON.parse(Buffer.from(s, "base64").toString("utf8")) as { success?: boolean; transaction?: string };
        if (settled.success) ((readTx = settled.transaction), (cost = BigInt(offer.amount)));
      }
    }
    if (!res.ok) return [{ source: spec.info, text: "", readCostTinybars: cost, readTx, error: `HTTP ${res.status}` }];
    const raw = await res.text();
    let text = raw;
    try {
      const j = JSON.parse(raw);
      text = spec.pick ? spec.pick.map((p) => get(j, p)).filter((x) => x != null).map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n") : JSON.stringify(j);
    } catch {
      /* plain text reply */
    }
    return [{ source: spec.info, text: text.slice(0, 3000), readCostTinybars: cost, readTx }];
  },
});
