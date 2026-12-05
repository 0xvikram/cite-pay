// Public sources with no payee yet. Their credit is booked and held until they claim it.
import { slug, type SourceAdapter, type SourceInfo } from "./types.ts";

const ROOT = process.env.SOURCES_ROOT ?? "sources.citepay.eth";
const UA = { "user-agent": "cite-pay/0.1 (ETHGlobal Agentic Markets demo)" };

const STOP = new Set(
  ("what why how when who which will did does do is are was were the a an of on in to for by and or vs " +
    "today yesterday this that price prices happen happened going up down now latest news tell me about").split(" "),
);

export const keywords = (q: string, max = 5): string[] =>
  [...new Set(q.toLowerCase().replace(/[^a-z0-9$ ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)))].slice(0, max);

const open = (label: string, topics: string[], operator: string): SourceInfo => ({
  id: `${slug(label)}.${ROOT}`,
  label,
  kind: "open",
  topics,
  operator,
});

// ── News: one search, every publisher credited on its own.
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: " " };
const unescape = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#\d+|[a-z]+);/gi, (m, e: string) => ENT[e.toLowerCase()] ?? (e[0] === "#" ? String.fromCharCode(Number(e.slice(1))) : m))
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export interface Headline {
  title: string;
  publisher: string;
  at: number;
}

export const parseFeed = (xml: string): Headline[] => {
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
  return items.flatMap((it) => {
    const get = (tag: string) => unescape(it.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? "");
    const publisher = get("source") || "News";
    let title = get("title");
    if (title.endsWith(` - ${publisher}`)) title = title.slice(0, -publisher.length - 3);
    const at = Date.parse(get("pubDate"));
    return title && !Number.isNaN(at) ? [{ title, publisher, at }] : [];
  });
};

export const news: SourceAdapter = {
  name: "news",
  topics: ["news", "markets", "crypto", "general"],
  async fetch(question) {
    const q = keywords(question).join(" ");
    if (!q) return [];
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:2d")}&hl=en-US&gl=US&ceid=US:en`;
    const xml = await fetch(url, { headers: UA, signal: AbortSignal.timeout(8000) }).then((r) => r.text());
    const byPublisher = new Map<string, Headline[]>();
    for (const h of parseFeed(xml).sort((a, b) => b.at - a.at).slice(0, 24)) {
      const list = byPublisher.get(h.publisher) ?? [];
      if (list.length < 3) list.push(h);
      byPublisher.set(h.publisher, list);
    }
    return [...byPublisher.entries()].slice(0, 6).map(([publisher, hs]) => ({
      source: open(publisher, ["news"], publisher),
      text: hs.map((h) => `${h.title} (${new Date(h.at).toUTCString().slice(5, 22)} UTC)`).join("\n"),
      readCostTinybars: 0n,
    }));
  },
};

// ── Prices: CoinGecko public API for any coin the question names.
export const prices: SourceAdapter = {
  name: "coingecko",
  topics: ["crypto", "markets"],
  async fetch(question) {
    const ids: string[] = [];
    for (const k of keywords(question, 4)) {
      const r = await fetch(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(k)}`, {
        headers: UA,
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) continue;
      const coin = ((await r.json()) as { coins?: { id: string; market_cap_rank: number | null }[] }).coins?.find(
        (c) => c.market_cap_rank && c.market_cap_rank <= 300,
      );
      if (coin && !ids.includes(coin.id)) ids.push(coin.id);
    }
    if (!ids.length) return [];
    const r = await fetch(
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${ids.join(",")}&price_change_percentage=24h,7d`,
      { headers: UA, signal: AbortSignal.timeout(6000) },
    );
    if (!r.ok) return [];
    const rows = (await r.json()) as {
      name: string;
      symbol: string;
      current_price: number;
      price_change_percentage_24h_in_currency?: number;
      price_change_percentage_7d_in_currency?: number;
      market_cap: number;
      total_volume: number;
    }[];
    const pct = (n?: number) => (n == null ? "n/a" : `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`);
    const text = rows
      .map(
        (c) =>
          `${c.name} (${c.symbol.toUpperCase()}) is at $${c.current_price.toLocaleString("en-US")}, ` +
          `${pct(c.price_change_percentage_24h_in_currency)} in 24 hours and ${pct(c.price_change_percentage_7d_in_currency)} in 7 days. ` +
          `24-hour trading volume is $${Math.round(c.total_volume / 1e6).toLocaleString("en-US")} million.`,
      )
      .join("\n");
    return [{ source: open("CoinGecko", ["crypto", "markets"], "CoinGecko"), text, readCostTinybars: 0n }];
  },
};

// ── Background: Wikipedia's lead paragraph for the main subject.
export const encyclopedia: SourceAdapter = {
  name: "wikipedia",
  topics: ["general"],
  async fetch(question) {
    const q = keywords(question, 3).join(" ");
    if (!q) return [];
    const s = await fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=1`,
      { headers: UA, signal: AbortSignal.timeout(6000) },
    ).then((r) => r.json() as Promise<{ query?: { search?: { title: string }[] } }>);
    const title = s.query?.search?.[0]?.title;
    if (!title) return [];
    const p = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, {
      headers: UA,
      signal: AbortSignal.timeout(6000),
    }).then((r) => r.json() as Promise<{ extract?: string }>);
    return p.extract ? [{ source: open("Wikipedia", ["general"], "Wikimedia"), text: p.extract, readCostTinybars: 0n }] : [];
  },
};

export const OPEN_ADAPTERS = [news, prices, encyclopedia];
