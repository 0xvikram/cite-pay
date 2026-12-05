// Receipts. Upstash/Vercel KV over REST when configured, otherwise memory (local dev).
// The HCS topic stays the source of truth for money; this is the fast index the site reads.
import type { Receipt } from "./pipeline.ts";

const URL_ = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL ?? "";
const TOKEN = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN ?? "";
const mem = new Map<string, string>();
const memList: string[] = [];

const kv = async (cmd: (string | number)[]): Promise<unknown> => {
  const r = await fetch(URL_, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error(`kv ${cmd[0]} failed: ${r.status}`);
  return ((await r.json()) as { result: unknown }).result;
};

export const saveReceipt = async (r: Receipt): Promise<void> => {
  const json = JSON.stringify(r);
  if (!URL_) {
    mem.set(r.id, json);
    memList.unshift(r.id);
    return;
  }
  await kv(["SET", `citepay:r:${r.id}`, json]);
  await kv(["LPUSH", "citepay:receipts", r.id]);
  await kv(["LTRIM", "citepay:receipts", 0, 499]);
};

export const getReceipt = async (id: string): Promise<Receipt | null> => {
  const raw = URL_ ? ((await kv(["GET", `citepay:r:${id}`])) as string | null) : mem.get(id) ?? null;
  return raw ? (JSON.parse(raw) as Receipt) : null;
};

export const listReceipts = async (n = 50): Promise<Receipt[]> => {
  const ids = URL_ ? ((await kv(["LRANGE", "citepay:receipts", 0, n - 1])) as string[]) : memList.slice(0, n);
  const out = await Promise.all(ids.map(getReceipt));
  return out.filter((r): r is Receipt => r !== null);
};
