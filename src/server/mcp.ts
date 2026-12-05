// MCP endpoint (Streamable HTTP, stateless JSON responses) so agents can use Cite & Pay as a tool.
// Published as agent-endpoint[mcp] on citepay.eth (ENSIP-26) and in the ERC-8004 registration file.
// Tools never move money: paid answers go through x402 at POST /api/ask; ask_terms says how.
import type { Hono } from "hono";
import { getReceipt } from "../store.ts";
import { readEnsSources, SOURCES_NAME } from "../ens.ts";
import type { Receipt } from "../pipeline.ts";

const PROTOCOL = "2025-06-18";

export interface McpDeps {
  preview: (question: string) => Promise<Receipt>;
  terms: () => Record<string, unknown>;
  allow: (ip: string) => boolean;
}

const TOOLS = [
  { name: "preview_answer", description: "Answer a question with citations and show which sources WOULD be paid, and why the others get nothing. Free, no money moves, rate-limited.", inputSchema: { type: "object", properties: { question: { type: "string", minLength: 5, maxLength: 300 } }, required: ["question"] } },
  { name: "ask_terms", description: "How to get a paid answer: the x402 price, network and pay-to account for POST /api/ask. The paid answer pays its sources in one Hedera transfer.", inputSchema: { type: "object", properties: {} } },
  { name: "get_receipt", description: "A settled answer's receipt: who asked, what each source earned, and the Hedera transaction ids.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "list_sources", description: `Paid sources listed on ENS under ${SOURCES_NAME}: payout account and the read price each source sets itself.`, inputSchema: { type: "object", properties: {} } },
];

const brief = (r: Receipt) => ({
  id: r.id,
  question: r.question,
  answer: r.answer.map((s) => ({ text: s.text, credited: s.credited, refused: s.rejected })),
  wouldPay: r.payouts.map((p) => ({ source: p.label, account: p.account, tinybars: p.tinybars })),
  wouldHold: r.held.map((h) => ({ source: h.label, tinybars: h.tinybars })),
  unpaid: r.unpaid,
});

export const registerMcp = (app: Hono, deps: McpDeps) => {
  app.get("/api/mcp", (c) => c.json({ name: "citepay", protocol: PROTOCOL, transport: "streamable-http", post: "/api/mcp", tools: TOOLS.map((t) => t.name) }));
  app.post("/api/mcp", async (c) => {
    const msg = (await c.req.json().catch(() => null)) as { jsonrpc?: string; id?: string | number; method?: string; params?: Record<string, unknown> } | null;
    if (!msg || msg.jsonrpc !== "2.0" || !msg.method) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "invalid request" } }, 400);
    if (msg.id === undefined) return c.body(null, 202); // notification, e.g. notifications/initialized
    const ok = (result: unknown) => c.json({ jsonrpc: "2.0", id: msg.id, result });
    const fail = (code: number, message: string) => c.json({ jsonrpc: "2.0", id: msg.id, error: { code, message } });
    const text = (v: unknown, isError = false) => ok({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }], isError });

    switch (msg.method) {
      case "initialize":
        return ok({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "citepay", title: "Cite & Pay", version: "1.0.0" }, instructions: "Cite & Pay answers questions and pays the sources each answer actually used. Use preview_answer for free; for a paid, settled answer call POST /api/ask with x402 (see ask_terms)." });
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: TOOLS });
      case "tools/call": {
        const name = String(msg.params?.name ?? "");
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        if (name === "ask_terms") return text(deps.terms());
        if (name === "get_receipt") {
          const r = await getReceipt(String(args.id ?? ""));
          return r ? text(r) : text("no such receipt", true);
        }
        if (name === "list_sources") {
          const s = await readEnsSources().catch(() => []);
          return text(s.map((x) => ({ name: x.name, label: x.spec.label, payTo: x.payTo, readPriceTinybars: x.readPriceTinybars?.toString() ?? null, endpoint: x.endpoint })));
        }
        if (name === "preview_answer") {
          const q = typeof args.question === "string" ? args.question.trim() : "";
          if (q.length < 5 || q.length > 300) return text("question must be 5–300 characters", true);
          const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
          if (!deps.allow(ip)) return text("preview limit reached, try again in an hour", true);
          return text(brief(await deps.preview(q)));
        }
        return fail(-32602, `unknown tool: ${name}`);
      }
      default:
        return fail(-32601, `method not found: ${msg.method}`);
    }
  });
};
