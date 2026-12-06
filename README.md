# Cite & Pay

**The AI that pays its sources.** Ask a question; the answer pays the sources it actually used, in one Hedera transfer.

> Today AI pays for clicks. We pay for credit.

Most paying agents pay for every input they buy. Cite & Pay pays only for what the answer **actually used**: every sentence is checked against the source it cites, and a source that was read but not used gets 0, with the reason on the receipt.

Live: **https://cite-pay.vercel.app** · Agent account [`0.0.11333369`](https://hashscan.io/testnet/account/0.0.11333369) · Ledger topic [`0.0.11741738`](https://hashscan.io/testnet/topic/0.0.11741738) · Hedera testnet

Built for ETHGlobal Agentic Markets (Dec 2026). Prizes: Hedera **Most Profitable Agent**, ENS **Best Integration of AI Agents with ENSv2**.

---

## The problem

AI answer engines are built on other people's work and pay them nothing, or pay a flat fee per page crawled whether or not the page was used. A publisher whose numbers make it into a million answers earns the same as one whose page was skimmed and ignored.

## What it does

1. An asker (a person or an agent) POSTs a question to `/api/ask` and pays **0.5 ℏ over x402** (Blocky402 facilitator), or to `/api/quick` for **0.1 ℏ**: the same checks and split, written by a smaller model (`openai/gpt-oss-20b`), priced near what other agents on the network charge.
2. The agent reads every source in parallel: news publishers, price feeds, and **other teams' agents that sell facts over x402** (it pays their read fee from its own account).
3. The writer model answers in short sentences, each naming its sources.
4. **Every sentence is checked against what each source actually said.** A sentence is credited only when its sources back at least half of it and contain every number it states. A fact cited to the wrong source is re-credited to the right one. Sources that were read but not used get **0, with a reason**.
5. The fee is split by credit and paid in **one atomic Hedera CryptoTransfer** (memo `cite:<receipt>`), only after the asker's payment has settled.
6. One line per answer goes to an **HCS topic**: money in, money out, held shares, costs, payout transaction.

Sources without a wallet (most news sites today) have their share **held** on the public ledger until they claim it.

## The economic model

Per answer, fee **F = 0.5 ℏ**:

| Line | Amount | Notes |
|---|---|---|
| Revenue | 0.5 ℏ | x402 payment from the asker, settled before anything is paid out |
| To sources, by credit | 60% = 0.30 ℏ | paid in the same transfer to every credited source with a Hedera account; the rest is held |
| Agent's share | 40% = 0.20 ℏ | pays the inputs below; rounding dust also stays here |
| Input: x402 reads | ~0.01 ℏ per paid source | e.g. Oracle7 charges 0.01 ℏ per quote; capped at 0.2 ℏ per read and at the source's ENS-listed price |
| Input: inference | ~$0.0005 | Groq `openai/gpt-oss-120b`, logged per answer |
| **Margin** | **~0.18 ℏ per answer** | before hosting (Vercel free tier, Redis free tier) |

**Honest books.** `/api/books` counts every cost, but revenue only from outside payers. Payments from the agent's own or related wallets (`RELATED_ACCOUNTS`, including our demo wallet) are listed separately and never counted as revenue, so the books can only look worse than reality, never better. As of writing, every paid answer came from our demo wallet, so the books honestly show **0 outside revenue and a small loss**.

**Live unit economics** (from `/api/ledger`, inference converted at Hedera's own published exchange rate):

| Price | Answers so far | Margin per outside answer |
|---|---|---|
| 0.5 ℏ (`/api/ask`) | 7 | **+0.18 ℏ** |
| 0.1 ℏ (`/api/quick`) | 1 | **+0.035 ℏ** |

Every answer so far was paid by our own demo wallet, so none of it counts as revenue, while all its costs do. The ledger reports the gap honestly: **13 outside answers at 0.5 ℏ** cover everything spent so far.

## Proof (Hedera testnet)

| What | Transaction |
|---|---|
| Asker pays 0.5 ℏ over x402 (via Blocky402) | [`0.0.7162784@1796473798.552527748`](https://hashscan.io/testnet/transaction/0.0.7162784@1796473798.552527748) |
| Agent pays Oracle7 (another team's agent) its x402 read fee | [`0.0.7162784@1796473800.071722137`](https://hashscan.io/testnet/transaction/0.0.7162784@1796473800.071722137) |
| One transfer pays the credited sources (memo `cite:8b34df6ff6c2`) | [`0.0.11333369@1796473816.264752741`](https://hashscan.io/testnet/transaction/0.0.11333369@1796473816.264752741) |
| Answer logged to the HCS ledger | [`0.0.11333369@1796473819.133296698`](https://hashscan.io/testnet/transaction/0.0.11333369@1796473819.133296698) |
| Earlier credit payout to Oracle7 (memo `cite:7249fff35331`) | [`0.0.11333369@1796455996.535238498`](https://hashscan.io/testnet/transaction/0.0.11333369@1796455996.535238498) |

The receipt for the first row is public: https://cite-pay.vercel.app/#/r/8b34df6ff6c2

## ENSv2: the source registry

Every paid source is a name under **`sources.citepay.eth`** on Sepolia, for example `oracle7.sources.citepay.eth`:

| Record | Meaning | Who can change it |
|---|---|---|
| `cite.payto` | Hedera account its credit is paid to | Cite & Pay only |
| `cite.price` | read price in tinybars | **the source only** |
| `cite.spec` | how to query it (routes, topics, operator) | Cite & Pay only |
| `url` | its x402 endpoint | Cite & Pay only |
| `addr` (60) | the source's key | Cite & Pay only |

- **Enhanced Access Control, per source.** On the ENSv2 `PermissionedResolver`, setter roles are scoped by record key across the whole resolver, so each source gets its **own resolver**. The source's own key (the same ECDSA key that receives its HBAR on Hedera) is granted `setText` for `cite.price` only. Any other edit reverts. `npm run ens proof oracle7` shows it.
- **The agent reads from ENS, not from code.** Sources are loaded at runtime from `cite.sources` on `sources.citepay.eth`, each confirmed REGISTERED and unexpired in the registry, then resolved through the ENSv2 Universal Resolver. Adding, repricing or pruning a source changes the live agent within a minute, with no deploy. `sources.json` is only a fallback if Sepolia is unreachable.
- **ENS is a promise the agent enforces.** If a source's 402 asks for more than its `cite.price`, or asks to be paid at an account other than its `cite.payto`, the agent refuses to pay.
- **Pruning.** A source read in 5 or more paid answers that never earned credit is pruned: its records are cleared first (a revoked ENSv2 name can still resolve stale records), then it is unregistered and dropped from the list (`npm run ens idle -- --yes`).
- `citepay.eth` itself carries the agent's Hedera account, ledger topic and x402 endpoint.

| What | On Sepolia |
|---|---|
| `citepay.eth` registered (ETHRegistrar, paid in USDC) | [`0x87aa7509…`](https://sepolia.etherscan.io/tx/0x87aa7509c11d891dec6963d2cd0ef1c05c40690c22b16b59088ad433028e987b) |
| Our registry for `citepay.eth` · resolver | [`0x1bF31A20…`](https://sepolia.etherscan.io/address/0x1bF31A204655E778BCE68AA93c5CA0785b9Ef36F) · [`0x6698a180…`](https://sepolia.etherscan.io/address/0x6698a180D4e0Fc026B31D45440CFEA2922C9548A) |
| `sources.citepay.eth` registry | [`0x449D955d…`](https://sepolia.etherscan.io/address/0x449D955df072c8443647cA6270850baf3CD39Bc5) |
| `oracle7.sources.citepay.eth`: own resolver, records + price-only grant to Oracle7's key, registered | [`0xbedc249d…`](https://sepolia.etherscan.io/tx/0xbedc249deb6ffd209be235ccfff304401cced486c35d71172c550fa845bb7a40) · [`0x7c05c8db…`](https://sepolia.etherscan.io/tx/0x7c05c8db843d8e0568e6da347a49a48ba5d41add8f2a903ae7c298425cb92b22) · [`0x715ce0a6…`](https://sepolia.etherscan.io/tx/0x715ce0a68b7761740edf155026541bb109fc99b870afd2fbe53e8d3f05b357d0) |
| `deepluckdust.sources.citepay.eth` listed, then **pruned** (endpoint offline): records cleared, unregistered, dropped from the list | [`0xaffbc237…`](https://sepolia.etherscan.io/tx/0xaffbc23751a71031073c09acc5bef6af099e18ef17b3a3e0c76054aa84c7e272) → [`0xeaf37a95…`](https://sepolia.etherscan.io/tx/0xeaf37a950946a6f906d02baf64c7b41eeae7f7cef3500995fae07d2a259a6d4f) · [`0xd9ef9832…`](https://sepolia.etherscan.io/tx/0xd9ef98327b1d8b41da42b74843535bfec467f8d56f76569667537621f87e0ccf) |

All addresses and transactions: [`ens.json`](ens.json). `npm run ens status` prints what the agent reads right now.

## Identity, discovery and tools

| What | Where |
|---|---|
| **ERC-8004 agent #416** on Hedera testnet, owned by the agent's own account | IdentityRegistry `0x8004A818BFB912233c491871b3d84c89A494BD9e`, [registration tx](https://hashscan.io/testnet/transaction/0x7fae9f4e7d15f6873fbec876a0885b3b34bb2179ad5d90ed6711b890bc9125cc), file at [`/.well-known/agent-registration.json`](https://cite-pay.vercel.app/.well-known/agent-registration.json) |
| **ENSIP-25** link from `citepay.eth` to that entry | text `agent-registration[0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e][416]` = `1` |
| **ENSIP-26** agent records on `citepay.eth` | `agent-context`, `agent-endpoint[mcp]`, `agent-endpoint[web]`, `agent-endpoint[x402]` ([tx](https://sepolia.etherscan.io/tx/0x641b8aa031fbe5bb208a6fb8f6cede01c7255e0a7e5815384dff4b8e455c1cb1)) |
| **ENSIP-28** the account the agent operates, **with its signed consent** | data `accounts[296]` = the agent's Hedera account `0xE72c…1a16`; `accounts[296][0xe72c…]` = expiry + EIP-712 consent signed by the agent's own key, not the name owner's ([tx](https://sepolia.etherscan.io/tx/0xf5abec07632c92201ec1a7b005a16577b0b480129e43e25096862a89dd66bc6b)); `npx tsx scripts/ens.ts verify-accounts` re-checks it |
| **ENSIP-31** payment preference | data `payment-preference` = `0x0001000002012800` (ERC-7930: native HBAR on Hedera testnet), same tx |
| **CoPay** (another team's pooled-purchase marketplace): both tiers listed, so its agents can buy answers and CoPay pays our x402 price | [`cite-pay-api-ask`](https://copay.akuti.xyz/v1/r/cite-pay-api-ask), [`cite-pay-api-quick`](https://copay.akuti.xyz/v1/r/cite-pay-api-quick) |
| **Blocky402 discovery**: listed as `citepay.eth` with input/output schema (x402 bazaar extension) | `https://api.testnet.blocky402.com/discovery/resources` |
| **MCP** (Streamable HTTP): `preview_answer` (free), `ask_terms`, `get_receipt`, `list_sources` (from ENS) | `https://cite-pay.vercel.app/api/mcp` |

## Books anyone can re-check

`GET /api/ledger` rebuilds the books from public data only: every line comes from the HCS topic, and every payment and payout on it is checked against the Hedera mirror node (amount and account, transfer by transfer). Each revenue line is labelled `outside` or `related`; related payments (our own and demo wallets) are never revenue, but their costs still count, and shares held for unclaimed sources count as owed. It also reports unit economics per price, the number of outside answers needed to break even, and what the agent has paid **other teams' agents** (0.79 ℏ in credit payouts to Oracle7 so far, plus its read fees). At the time of writing: **13/13 on-chain transfers match the ledger, 0 outside payers, so profit is honestly negative.**

## For agents

```bash
curl -i -X POST https://cite-pay.vercel.app/api/ask -H 'content-type: application/json' \
  -d '{"question":"What is HBAR trading at and why?"}'
# 402 Payment Required, header payment-required: scheme exact, network hedera:testnet, amount 50000000, payTo 0.0.11333369

# Cheaper: POST /api/quick (amount 10000000 = 0.1 ℏ)

# Or pay from your own Hedera testnet account with this repo:
BUYER_ACCOUNT_ID=0.0.xxxx BUYER_PRIVATE_KEY=... npm run ask -- "your question" https://cite-pay.vercel.app
```

Other routes: `GET /api/ledger`, `/api/info`, `/api/books`, `/api/receipts`, `/api/receipt/:id`, and `POST /api/preview` (free, rate-limited, no money moves).

## Architecture

```
asker ──x402 (Blocky402)──▶ /api/ask ─┬─ sources (open feeds + other agents over x402, listed on ENS)
                                       ├─ writer (Groq) → sentences with cites
                                       ├─ attribution: check every sentence against every source
                                       ├─ split: fee → tinybars by credit (≤ 9 payees + agent)
                                       └─ after settlement: one CryptoTransfer + one HCS message
```

| Path | What |
|---|---|
| `src/attribution.ts` | credit per sentence: number matching, joint support, re-crediting, reasons for 0 |
| `src/split.ts` | fee to integer tinybars, rounding dust to the agent |
| `src/pipeline.ts` | gather → write → attribute → split → pay → log |
| `src/sources/` | open sources (news, prices, encyclopedia), x402 sources, ENS-backed registry |
| `src/ens.ts`, `scripts/ens.ts` | ENSv2 registry reading; setup, add, prune, proof, agent records (ENSIP-25/26/28/31) |
| `src/ledger.ts` | `/api/ledger`: books rebuilt from HCS + mirror node, unit economics |
| `src/server/mcp.ts` | MCP endpoint |
| `src/hedera/` | payout transfer and HCS logging |
| `src/server/app.ts` | Hono app, x402 middleware, settlement-gated payout, books |
| `web/` | the site |
| `test/` | `npm test` (node:test) |

## Run it

```bash
npm install
cp .env.example .env        # Hedera testnet account + key, Groq key, HCS topic (npm run topic)
npm test
npm run dev                 # http://localhost:8787
```

## How this was built

Vikram chose the idea, designed the site, holds every key and recorded the demo in his own voice. Claude Code (Anthropic) was used as a pair programmer for most of the code; [`CLAUDE.md`](CLAUDE.md) is the spec it worked from, including the invariants it was not allowed to break.

## Limits, honestly

- Testnet only. The HBAR is testnet HBAR; the flows, accounts and transactions are real.
- Attribution is lexical and numeric, not semantic: it can miss a paraphrase, and it never credits a number the source did not state.
- Open sources (news sites) cannot be paid until they claim a name; their shares are held and visible on the ledger.
