// Registered sources: outside agents that signed up to be paid when cited. In production
// each one is an ENS subname under the sources root, and its price, payout account and
// endpoint are text records only that source can edit (see ens/). Until the ENS sync has
// run, the same entries load from sources.json so the agent works without Sepolia.
import { readFile } from "node:fs/promises";
import { x402Source, type X402SourceSpec } from "./x402.ts";
import { readEnsSources } from "../ens.ts";
import type { SourceAdapter } from "./types.ts";

interface Entry extends Omit<X402SourceSpec, "relevant" | "info" | "routes"> {
  info: Omit<X402SourceSpec["info"], "readPriceTinybars"> & { readPriceTinybars?: string };
  relevant?: string;
  routes?: { match: string; url: string }[];
  active?: boolean;
}

let cache: { at: number; list: SourceAdapter[]; from: "ens" | "file" } | null = null;

// ENS is the source of truth: a source added, re-priced or pruned on ENS changes what the agent
// reads within a minute, with no deploy. sources.json is only the fallback if Sepolia is down.
const fromEns = async (): Promise<Entry[] | null> => {
  if (process.env.ENS_SOURCES === "off") return null;
  try {
    const list = await readEnsSources();
    if (!list.length) return null;
    return list.map((s) => ({
      info: { id: s.name, label: s.spec.label, kind: "x402", payTo: s.payTo, endpoint: s.endpoint, readPriceTinybars: s.readPriceTinybars?.toString(), topics: s.spec.topics, operator: s.spec.operator },
      method: s.spec.method,
      url: s.spec.url ?? "",
      routes: s.spec.routes,
      pick: s.spec.pick,
      relevant: s.spec.relevant,
    }));
  } catch {
    return null;
  }
};

export const sourcesOrigin = () => cache?.from ?? null;

export const registeredAdapters = async (): Promise<SourceAdapter[]> => {
  if (cache && Date.now() - cache.at < 60_000) return cache.list;
  let entries: Entry[] = [];
  let from: "ens" | "file" = "file";
  const ens = await fromEns();
  if (ens) ((entries = ens), (from = "ens"));
  else
    try {
      entries = JSON.parse(await readFile(new URL("../../sources.json", import.meta.url), "utf8")) as Entry[];
    } catch {
      entries = [];
    }
  const list = entries
    .filter((e) => e.active !== false && e.info.payTo)
    .map((e) =>
      x402Source({
        ...e,
        info: { ...e.info, kind: "x402", readPriceTinybars: e.info.readPriceTinybars ? BigInt(e.info.readPriceTinybars) : undefined },
        relevant: e.relevant ? new RegExp(e.relevant, "i") : undefined,
        routes: e.routes?.map((x) => ({ match: new RegExp(x.match, "i"), url: x.url })),
      }),
    );
  cache = { at: Date.now(), list, from };
  return list;
};
