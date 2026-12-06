// The Cite & Pay agent over HTTP.
//
//   POST /api/ask      x402-gated. Body {question}. Returns the cited answer and receipt.
//   GET  /api/receipts recent receipts (the public books, indexed)
//   GET  /api/receipt/:id
//   GET  /api/books    totals: revenue in, paid to sources, held for sources, costs, profit
//   GET  /api/info     price, account, topic, sources — machine-readable for buyer agents
//
// Order of money, by design: the handler answers and scores first, the x402 middleware then
// settles the asker's payment, and only after that settles do we pay the sources. If the
// asker's payment fails, no source is paid and nothing is booked.
import { Hono, type Context } from "hono";
import { paymentMiddleware } from "@x402/hono";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { bazaarResourceServerExtension, declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { ExactHederaScheme } from "@x402/hedera/exact/server";
import { decodePaymentSignatureHeader } from "@x402/core/http";
import { extractTransactionFromPayload, inspectHederaTransaction, type ExactHederaPayloadV2 } from "@x402/hedera";
import type { Network } from "@x402/core/types";
import { answerQuestion, settleSources, type Payer, type Receipt } from "../pipeline.ts";
import { groqWriter } from "../answer.ts";
import { OPEN_ADAPTERS } from "../sources/open.ts";
import { makeClient, readHederaEnv } from "../hedera/client.ts";
import { logToTopic, sendPayout } from "../hedera/payout.ts";
import { getReceipt, listReceipts, saveReceipt } from "../store.ts";
import { registeredAdapters } from "../sources/registry.ts";
import { buyerClient, paidAsk } from "../buyer.ts";
import { registerMcp } from "./mcp.ts";
import { ledger } from "../ledger.ts";

const PRICE = BigInt(process.env.ASK_PRICE_TINYBARS ?? "50000000"); // 0.5 HBAR
// Quick tier: same source checks and the same split, written by a smaller model, priced near
// what other agents on the network charge so budget-capped buyer agents can afford it.
const QUICK_PRICE = BigInt(process.env.QUICK_PRICE_TINYBARS ?? "10000000"); // 0.1 HBAR
const QUICK_MODEL = process.env.GROQ_QUICK_MODEL ?? "openai/gpt-oss-20b";
const HOUSE_CUT = Number(process.env.HOUSE_CUT ?? 0.4);
const FACILITATOR = process.env.FACILITATOR_URL ?? "https://api.testnet.blocky402.com";
const NETWORK = (process.env.X402_NETWORK ?? "hedera:testnet") as Network;

const payerOf = (header?: string | null): string | undefined => {
  if (!header) return undefined;
  try {
    const p = decodePaymentSignatureHeader(header);
    const tx = inspectHederaTransaction(extractTransactionFromPayload(p.payload as ExactHederaPayloadV2));
    return [...tx.hbarTransfers, ...Object.values(tx.tokenTransfers).flat()].find((t) => BigInt(t.amount) < 0n)?.accountId;
  } catch {
    return undefined;
  }
};

const settlementOf = (header?: string | null): { success?: boolean; transaction?: string; payer?: string } => {
  if (!header) return {};
  try {
    return JSON.parse(Buffer.from(header, "base64").toString("utf8"));
  } catch {
    return {};
  }
};

type Vars = { Variables: { pending?: Receipt } };

export const createApp = () => {
  const app = new Hono<Vars>();
  const hedera = readHederaEnv();
  const client = hedera ? makeClient(hedera) : null;
  const payer: Payer | undefined =
    hedera && client
      ? {
          pay: async (split, memo) => (await sendPayout(client, hedera.accountId, split, memo))?.transactionId ?? null,
          log: async (entry) => (hedera.topicId ? logToTopic(client, hedera.topicId, entry) : null),
        }
      : undefined;

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: err.message || "internal error" }, 500);
  });

  app.get("/api/info", async (c) =>
    c.json({
      name: "Cite & Pay",
      what: "Ask a question. The answer pays the sources it actually used, in one Hedera transfer.",
      ask: { method: "POST", path: "/api/ask", body: { question: "string" }, priceTinybars: PRICE.toString(), network: NETWORK, payTo: hedera?.accountId ?? null },
      quick: { method: "POST", path: "/api/quick", body: { question: "string" }, priceTinybars: QUICK_PRICE.toString(), model: QUICK_MODEL, network: NETWORK, payTo: hedera?.accountId ?? null },
      houseCut: HOUSE_CUT,
      account: hedera?.accountId ?? null,
      topic: hedera?.topicId ?? null,
      sources: (await registeredAdapters()).map((a) => a.name).concat(OPEN_ADAPTERS.map((a) => a.name)),
    }),
  );

  app.get("/api/receipts", async (c) => c.json(await listReceipts(Number(c.req.query("n") ?? 50))));
  app.get("/api/receipt/:id", async (c) => {
    const r = await getReceipt(c.req.param("id"));
    return r ? c.json(r) : c.json({ error: "no such receipt" }, 404);
  });
  // The books rebuilt from public data only (HCS + mirror node), every transfer checked.
  app.get("/api/ledger", async (c) => {
    if (!hedera?.topicId || !hedera.accountId) return c.json({ error: "ledger not configured" }, 503);
    const related = (process.env.RELATED_ACCOUNTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    return c.json(await ledger(hedera.topicId, hedera.accountId, related));
  });
  app.get("/api/books", async (c) => c.json(books(await listReceipts(500), hedera?.accountId)));

  // Free preview: the same answer and the split it WOULD make, with no money moving.
  // Lets anyone try it without a wallet. A few per visitor per hour.
  const seen = new Map<string, number[]>();
  const allow = (ip: string) => {
    const now = Date.now();
    const recent = (seen.get(ip) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= Number(process.env.PREVIEW_PER_HOUR ?? 6)) return false;
    seen.set(ip, [...recent, now]);
    return true;
  };
  const preview = (q: string) => answerQuestion({ question: q, feeTinybars: PRICE, houseCut: HOUSE_CUT, adapters: OPEN_ADAPTERS, writer: groqWriter(process.env.GROQ_API_KEY ?? "") });
  registerMcp(app as never, {
    preview,
    allow,
    terms: () => ({ method: "POST", url: "https://cite-pay.vercel.app/api/ask", body: { question: "string (5-300 chars)" }, x402: { scheme: "exact", network: NETWORK, asset: "HBAR (0.0.0)", amountTinybars: PRICE.toString(), payTo: hedera?.accountId ?? null, facilitator: FACILITATOR }, quick: { method: "POST", url: "https://cite-pay.vercel.app/api/quick", amountTinybars: QUICK_PRICE.toString(), note: "same checks and split, smaller model" }, split: `${Math.round((1 - HOUSE_CUT) * 100)}% to the sources by credit, in one Hedera transfer`, ens: "citepay.eth", erc8004: "eip155:296 IdentityRegistry 0x8004A818BFB912233c491871b3d84c89A494BD9e #416" }),
  });
  app.post("/api/preview", async (c) => {
    const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    if (!allow(ip)) return c.json({ error: "preview limit reached, try again in an hour" }, 429);
    const body = (await c.req.json().catch(() => null)) as { question?: unknown } | null;
    const q = typeof body?.question === "string" ? body.question.trim() : "";
    if (q.length < 5 || q.length > 300) return c.json({ error: "question must be 5–300 characters" }, 400);
    if (!process.env.GROQ_API_KEY) return c.json({ error: "writer not configured" }, 503);
    // Preview never pays outside sources for reads either: open sources only.
    const r = await preview(q);
    return c.json({ ...r, preview: true });
  });

  // Demo pay (for the live demo only): pays with the related-party demo wallet through the
  // real x402 flow. Needs DEMO_TOKEN; its payments are excluded from revenue in the books.
  app.post("/api/demo-ask", async (c) => {
    const token = process.env.DEMO_TOKEN;
    if (!token || c.req.header("x-demo-token") !== token) return c.json({ error: "demo wallet is locked" }, 403);
    const id = process.env.BUYER_ACCOUNT_ID, key = process.env.BUYER_PRIVATE_KEY;
    if (!id || !key) return c.json({ error: "demo wallet not configured" }, 503);
    const { question, tier } = (await c.req.json()) as { question: string; tier?: string };
    const origin = new URL(c.req.url).origin;
    const { receipt } = await paidAsk(origin, question, buyerClient(id, key), tier === "quick" ? "/api/quick" : "/api/ask");
    return c.json(receipt);
  });

  for (const path of ["/api/ask", "/api/quick"]) {
    // Validate before asking anyone to pay.
    app.use(path, async (c, next) => {
      if (c.req.method !== "POST") return next();
      const body = (await c.req.raw.clone().json().catch(() => null)) as { question?: unknown } | null;
      const q = typeof body?.question === "string" ? body.question.trim() : "";
      if (q.length < 5 || q.length > 300) return c.json({ error: "question must be 5–300 characters" }, 400);
      if (!process.env.GROQ_API_KEY) return c.json({ error: "writer not configured" }, 503);
      await next();
    });

    // Runs around the paywall: after the asker's payment settles, pay the sources and book it.
    app.use(path, async (c, next) => {
      await next();
      const pending = c.get("pending");
      if (!pending || c.res.status !== 200) return;
      const settled = settlementOf(c.res.headers.get("payment-response"));
      if (!settled.success) return; // asker's payment did not settle: nobody is paid, nothing booked
      pending.paymentTx = settled.transaction;
      pending.payer = pending.payer ?? settled.payer;
      const final = payer ? await settleSources(pending, payer) : pending;
      await saveReceipt(final);
      const headers = new Headers(c.res.headers);
      headers.set("content-type", "application/json");
      c.res = new Response(JSON.stringify(final), { status: 200, headers });
    });
  }

  if (hedera) {
    const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR })).register("hedera:*", new ExactHederaScheme()).registerExtension(bazaarResourceServerExtension);
    const paywall = paymentMiddleware(
        {
          "POST /api/ask": {
            description: "citepay.eth: cited answer to a question about crypto markets and news, every sentence checked against its source; the same question returns the same shareable answer. The fee pays the sources used, in one Hedera transfer",
            serviceName: "citepay.eth",
            tags: ["answers", "citations", "research", "news", "attribution", "ens"],
            mimeType: "application/json",
            extensions: declareDiscoveryExtension({
              bodyType: "json",
              input: { question: "What is HBAR trading at and why?" },
              inputSchema: { properties: { question: { type: "string", minLength: 3, maxLength: 300 } }, required: ["question"] },
              output: {
                example: {
                  id: "fab2fd7c612a",
                  answer: [{ text: "Bitcoin is trading at $43,384.23 per BTC.", cites: ["oracle7.sources.citepay.eth"] }],
                  shares: { "oracle7.sources.citepay.eth": 1 },
                  payouts: [{ label: "Oracle7", account: "0.0.11716440", tinybars: "30000000" }],
                  payoutTx: "0.0.11333369@1796501505.459808873",
                },
              },
            }),
            accepts: { scheme: "exact", network: NETWORK, payTo: hedera.accountId, price: { amount: PRICE.toString(), asset: "0.0.0" }, maxTimeoutSeconds: 180 },
          },
          "POST /api/quick": {
            description: "citepay.eth quick: cited answer (smaller model) to a question about crypto markets and news, every sentence checked against its source; the same question returns the same shareable answer. The fee pays the sources used, in one Hedera transfer",
            serviceName: "citepay.eth",
            tags: ["answers", "citations", "research", "news", "attribution", "ens"],
            mimeType: "application/json",
            extensions: declareDiscoveryExtension({
              bodyType: "json",
              input: { question: "What is HBAR trading at and why?" },
              inputSchema: { properties: { question: { type: "string", minLength: 3, maxLength: 300 } }, required: ["question"] },
              output: {
                example: {
                  id: "fab2fd7c612a",
                  answer: [{ text: "Bitcoin is trading at $43,384.23 per BTC.", cites: ["oracle7.sources.citepay.eth"] }],
                  shares: { "oracle7.sources.citepay.eth": 1 },
                  payouts: [{ label: "Oracle7", account: "0.0.11716440", tinybars: "30000000" }],
                  payoutTx: "0.0.11333369@1796501505.459808873",
                },
              },
            }),
            accepts: { scheme: "exact", network: NETWORK, payTo: hedera.accountId, price: { amount: QUICK_PRICE.toString(), asset: "0.0.0" }, maxTimeoutSeconds: 180 },
          },
        },
        server,
      );
    app.use("/api/ask", paywall);
    app.use("/api/quick", paywall);
  }

  const paidAnswer = (price: bigint, model?: string) => async (c: Context<Vars>) => {
    const { question } = (await c.req.json()) as { question: string };
    const receipt = await answerQuestion({
      question,
      feeTinybars: price,
      houseCut: HOUSE_CUT,
      adapters: [...(await registeredAdapters()), ...OPEN_ADAPTERS],
      writer: groqWriter(process.env.GROQ_API_KEY!, model),
      asker: { account: payerOf(c.req.header("payment-signature")) },
      // no payer here: sources are paid only after the asker's payment settles (see above)
    });
    c.set("pending", receipt);
    return c.json(receipt);
  };
  app.post("/api/ask", paidAnswer(PRICE));
  app.post("/api/quick", paidAnswer(QUICK_PRICE, QUICK_MODEL));

  return app;
};

// The books, from receipts. Revenue from the agent's own account is excluded on purpose:
// only money from outside counts.
export const books = (rs: Receipt[], self?: string, related = (process.env.RELATED_ACCOUNTS ?? "").split(",").map((x) => x.trim()).filter(Boolean)) => {
  let revenue = 0n, toSources = 0n, held = 0n, reads = 0n, inferenceUsd = 0, selfDealt = 0n;
  const payers = new Set<string>();
  const earners = new Map<string, { t: bigint; paid: boolean }>();
  const earn = (name: string, t: bigint, paid: boolean) => {
    const e = earners.get(name) ?? { t: 0n, paid };
    earners.set(name, { t: e.t + t, paid: e.paid || paid });
  };
  for (const r of rs) {
    if (!r.paymentTx) continue;
    // Conservative: costs count for every answer we paid out on; revenue only from outside.
    if (r.payer && (r.payer === self || related.includes(r.payer))) selfDealt += BigInt(r.feeTinybars);
    else {
      revenue += BigInt(r.feeTinybars);
      if (r.payer) payers.add(r.payer);
    }
    for (const p of r.payouts) {
      toSources += BigInt(p.tinybars);
      earn(p.label, BigInt(p.tinybars), true);
    }
    for (const h of r.held) {
      held += BigInt(h.tinybars);
      earn(h.label, BigInt(h.tinybars), false);
    }
    reads += BigInt(r.costs.readsTinybars);
    inferenceUsd += r.costs.inferenceUsd;
  }
  return {
    answers: rs.filter((r) => r.paymentTx).length,
    outsidePayers: payers.size,
    revenueTinybars: revenue.toString(),
    paidToSourcesTinybars: toSources.toString(),
    heldForSourcesTinybars: held.toString(),
    readCostsTinybars: reads.toString(),
    inferenceUsd: Number(inferenceUsd.toFixed(4)),
    profitTinybars: (revenue - toSources - held - reads).toString(),
    excludedRelatedPaymentsTinybars: selfDealt.toString(),
    relatedAccounts: [self, ...related].filter(Boolean),
    topEarners: [...earners.entries()].sort((a, b) => (b[1].t > a[1].t ? 1 : -1)).slice(0, 12).map(([name, e]) => ({ name, tinybars: e.t.toString(), paid: e.paid })),
  };
};
