// A source is anyone who sells facts. It has a name (an ENS subname in production), a
// Hedera account to be paid at, and a way to answer a question with facts.
//
//  - kind "x402": an outside agent that charges per read over x402. We pay its read price
//    up front (a cost on our books) and, if the answer uses it, its share of the credit.
//  - kind "open": public data with no payee yet (a news publisher, a public API). Its
//    credit is still computed and booked on the ledger as "held for <name>", paid out once
//    it claims its name and sets a Hedera account.

export interface SourceInfo {
  id: string; // e.g. "reuters.sources.citepay.eth"
  label: string; // display name, e.g. "Reuters"
  kind: "x402" | "open";
  payTo?: string; // Hedera account id; absent for open sources until claimed
  endpoint?: string;
  readPriceTinybars?: bigint; // x402 sources only
  topics: string[]; // crypto, markets, news, chain, general
  operator: string; // who runs it (for the "outside counterparty" check)
}

export interface Fetched {
  source: SourceInfo;
  text: string; // facts returned, empty when nothing relevant
  readTx?: string; // x402 settlement transaction for the read, if paid
  readCostTinybars: bigint;
  ms: number;
  error?: string;
}

// One adapter can yield several sources: a news search returns headlines from many
// publishers, and each publisher is credited separately.
export interface SourceAdapter {
  name: string;
  topics: string[];
  fetch(question: string): Promise<Omit<Fetched, "ms">[]>;
}

export const slug = (s: string): string =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "source";
