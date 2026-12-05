// Registered sources: outside agents that signed up to be paid when cited. In production
// each one is an ENS subname under the sources root, and its price, payout account and
// endpoint are text records only that source can edit (see ens/). Until the ENS sync has
// run, the same entries load from sources.json so the agent works without Sepolia.
import { readFile } from "node:fs/promises";
import { x402Source, type X402SourceSpec } from "./x402.ts";
import type { SourceAdapter } from "./types.ts";

interface Entry extends Omit<X402SourceSpec, "relevant" | "info" | "routes"> {
  info: Omit<X402SourceSpec["info"], "readPriceTinybars"> & { readPriceTinybars?: string };
  relevant?: string;
  routes?: { match: string; url: string }[];
  active?: boolean;
}

let cache: { at: number; list: SourceAdapter[] } | null = null;

export const registeredAdapters = async (): Promise<SourceAdapter[]> => {
  if (cache && Date.now() - cache.at < 60_000) return cache.list;
  let entries: Entry[] = [];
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
  cache = { at: Date.now(), list };
  return list;
};
