# Cite & Pay — build spec (ETHGlobal Agentic Markets, 3–6 Dec 2026)

Built with Claude Code (AI pair programmer); this file is the spec it works from. The human
builder (Vikram) chose the idea, holds every key, and records the demo in his own voice.

## The one sentence
Ask a question; the answer pays the sources it actually used, in one Hedera transfer.
"Today AI pays for clicks. We pay for credit."

## Prize briefs we target (quoted from ethglobal.com/events/agenticmarkets/prizes/hedera, ENS)
- Hedera Most Profitable Agent: an agent with its own Hedera account that earns from other
  counterparties and pays its own inputs; revenue and cost ledger on HashScan; README with the
  economic model. Extra: ledger on HCS, earning from other teams' agents, discoverable.
- ENS Best Integration of AI Agents with ENSv2: names that do something — subname fleets that
  spawn and prune, Enhanced Access Control, records resolve on Sepolia, live demo link.

## Fit check
- Earns from outside: askers pay per answer over x402 (Blocky402 facilitator).
- Pays its inputs: x402 read fees to other teams' agents + credit shares to sources + inference.
- Books: one HCS line per answer; payouts are one CryptoTransfer with memo cite:<receipt>.
- Honest books: the agent's own and related accounts (RELATED_ACCOUNTS) are excluded from revenue.

## Invariants (never break)
1. Sources are paid only after the asker's payment settles.
2. Credit needs evidence: a sentence's numbers must appear in the source; unused sources get 0.
3. One answer = at most one payout transfer (≤ 9 sources + agent).
4. Keys live only in .env (git-ignored); never logged, never sent to the model.
5. Testnet only.

## Layout
src/attribution.ts credit per sentence · src/split.ts fee → tinybars · src/pipeline.ts flow ·
src/sources/ open + x402 sources · src/hedera/ payout + HCS · src/server/app.ts HTTP + x402 ·
scripts/ topic, buyer CLI · test/ node:test
