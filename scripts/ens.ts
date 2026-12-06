// Cite & Pay on ENSv2 (Sepolia). The signing key is SEPOLIA_PRIVATE_KEY in .env, never printed.
//
//   npx tsx scripts/ens.ts setup [days]        register <root> with its own registry + resolver,
//                                              then sources.<root> with a registry for sources
//   npx tsx scripts/ens.ts add <label> <id>    list a source from sources.json under sources.<root>:
//                                              its own resolver, records, and the right for the
//                                              source's key (its Hedera ECDSA key) to edit cite.price only
//   npx tsx scripts/ens.ts prune <label> <why> clear its records, unregister it, drop it from the list
//   npx tsx scripts/ens.ts idle [base] [--yes] prune sources read in >= 5 paid answers that never earned credit
//   npx tsx scripts/ens.ts proof <label>       show what the source's key may and may not change (eth_call)
//   npx tsx scripts/ens.ts status              what the agent reads from ENS right now
import "dotenv/config";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createWalletClient, decodeAbiParameters, encodeAbiParameters, encodeFunctionData, erc20Abi, getAddress, http, keccak256, namehash, parseAbi, toHex, verifyTypedData, type Address, type Hex } from "viem";
import { PrivateKey } from "@hashgraph/sdk";
import { sepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { ALL_ROLES, ENS_ROOT, KEY, NET, SOURCES_NAME, ZERO, dnsEncode, factoryAbi, findRegistry, labelId, publicClient, readEnsSources, regAbi, registrarAbi, resAbi, text } from "../src/ens.ts";

const STATE = process.env.ENS_STATE ?? new URL("../ens.json", import.meta.url);
const DAY = 86400n;
const ZERO32 = `0x${"00".repeat(32)}` as Hex;
const raw = (process.env.SEPOLIA_PRIVATE_KEY ?? "").trim();
if (!raw) throw new Error("SEPOLIA_PRIVATE_KEY missing in .env");
const account = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as Hex);
const pub = publicClient();
const wallet = createWalletClient({ account, chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com") });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface State { root: string; registry: Address; resolver: Address; sourcesRegistry?: Address; sources: Record<string, { resolver: Address; controller: Address; payTo: string }>; pruned: Record<string, string>; txs: Record<string, Hex> }
const load = (): State => JSON.parse(readFileSync(STATE, "utf8"));
const save = (s: State) => writeFileSync(STATE, JSON.stringify(s, null, 2) + "\n");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function send(label: string, req: any, st?: State) {
  const { request, result } = await pub.simulateContract({ account, ...req });
  const hash = await wallet.writeContract(request);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  console.log(`${label}: https://sepolia.etherscan.io/tx/${hash}`);
  if (st) ((st.txs[label] = hash), save(st));
  return { result, receipt: r };
}

const salt = (kind: string, name: string) => BigInt(keccak256(toHex(`cite-pay:${kind}:${name}`)));
const deployResolver = (name: string, st?: State) =>
  send(`resolver for ${name}`, { address: NET.factory, abi: factoryAbi, functionName: "deployProxy", args: [NET.resolverImpl, salt("resolver", name), encodeFunctionData({ abi: resAbi, functionName: "initialize", args: [[{ account: account.address, roleBitmap: ALL_ROLES }], []] })] }, st).then((x) => x.result as Address);
const deployRegistry = (name: string, st?: State) =>
  send(`registry for ${name}`, { address: NET.factory, abi: factoryAbi, functionName: "deployProxy", args: [NET.userRegistryImpl, salt("registry", name), encodeFunctionData({ abi: regAbi, functionName: "initialize", args: [[{ account: account.address, roleBitmap: ALL_ROLES }]] })] }, st).then((x) => x.result as Address);
const setTexts = (resolver: Address, name: string, kv: Record<string, string>, extra: Hex[] = []) =>
  [...Object.entries(kv).map(([k, v]) => encodeFunctionData({ abi: resAbi, functionName: "setText", args: [dnsEncode(name), k, v] })), ...extra];

async function setup(days = 28) {
  if (existsSync(STATE)) throw new Error("ens.json exists: setup already ran");
  const label = ENS_ROOT.replace(/\.eth$/, "");
  if (!(await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: "isAvailable", args: [label] }))) throw new Error(`${ENS_ROOT} is taken`);
  const duration = BigInt(days) * DAY;
  const [base, premium] = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: "getRegisterPrice", args: [label, duration, NET.usdc] });
  const bal = await pub.readContract({ address: NET.usdc, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
  console.log(`${ENS_ROOT} for ${days} days: ${Number(base + premium) / 1e6} USDC (wallet ${account.address} holds ${Number(bal) / 1e6})`);
  if (bal < base + premium) throw new Error("not enough Sepolia USDC: get some from faucet.circle.com");

  const resolver = await deployResolver(ENS_ROOT);
  const registry = await deployRegistry(ENS_ROOT);
  const st: State = { root: ENS_ROOT, registry, resolver, sources: {}, pruned: {}, txs: {} };
  save(st);
  const secret = keccak256(toHex(crypto.randomUUID()));
  const commitment = await pub.readContract({ address: NET.ethRegistrar, abi: registrarAbi, functionName: "makeCommitment", args: [label, account.address, secret, registry, resolver, duration, ZERO32] });
  const { receipt: c } = await send("commit", { address: NET.ethRegistrar, abi: registrarAbi, functionName: "commit", args: [commitment] }, st);
  await send("approve USDC", { address: NET.usdc, abi: erc20Abi, functionName: "approve", args: [NET.ethRegistrar, base + premium] }, st);
  const at = (await pub.getBlock({ blockNumber: c.blockNumber })).timestamp;
  console.log("waiting out the commit-reveal minimum (60 s on chain)...");
  while ((await pub.getBlock()).timestamp < at + 70n) await sleep(5000);
  await send(`register ${ENS_ROOT}`, { address: NET.ethRegistrar, abi: registrarAbi, functionName: "register", args: [label, account.address, secret, registry, resolver, duration, NET.usdc, ZERO32] }, st);

  // sources.<root>: a name in our registry that carries its own registry for the sources.
  st.sourcesRegistry = await deployRegistry(SOURCES_NAME, st);
  save(st);
  await send(`register ${SOURCES_NAME}`, { address: registry, abi: regAbi, functionName: "register", args: ["sources", account.address, st.sourcesRegistry, resolver, 0n, BigInt(Math.floor(Date.now() / 1000)) + duration] }, st);
  const hederaAgent = process.env.HEDERA_ACCOUNT_ID ?? "";
  await send("records for the agent", {
    address: resolver, abi: resAbi, functionName: "multicall",
    args: [[
      encodeFunctionData({ abi: resAbi, functionName: "setAddress", args: [dnsEncode(ENS_ROOT), 60n, account.address] }),
      ...setTexts(resolver, ENS_ROOT, {
        description: "Cite & Pay: an answer agent that pays the sources it actually used, in one Hedera transfer.",
        url: "https://cite-pay.vercel.app",
        "cite.hedera": hederaAgent,
        "cite.ledger": process.env.HCS_TOPIC_ID ?? "",
        "cite.ask": "POST https://cite-pay.vercel.app/api/ask (x402, hedera:testnet)",
      }),
      ...setTexts(resolver, SOURCES_NAME, { description: "Sources Cite & Pay reads and pays. Each name's cite.price is set by the source itself.", [KEY.list]: "" }),
    ]],
  }, st);
  console.log(JSON.stringify(st, null, 2));
}

const hederaEvm = async (acct: string): Promise<Address> => {
  const r = (await (await fetch(`https://testnet.mirrornode.hedera.com/api/v1/accounts/${acct}`)).json()) as { evm_address?: string; key?: { _type?: string } };
  if (r.key?._type !== "ECDSA_SECP256K1" || !r.evm_address) throw new Error(`${acct} has no ECDSA key, so it cannot sign on Ethereum`);
  return r.evm_address as Address;
};

const listLabels = async () => ((await text(pub, SOURCES_NAME, KEY.list)) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const setList = (st: State, labels: string[]) =>
  send(`list = ${labels.join(",") || "(empty)"}`, { address: st.resolver, abi: resAbi, functionName: "setText", args: [dnsEncode(SOURCES_NAME), KEY.list, labels.join(",")] }, st);

async function add(label: string, id: string, days = 90) {
  const st = load();
  if (!st.sourcesRegistry) throw new Error("run setup first");
  const entries = JSON.parse(readFileSync(new URL("../sources.json", import.meta.url), "utf8")) as { info: { id: string; label: string; payTo: string; endpoint: string; readPriceTinybars?: string; topics: string[]; operator: string }; method: "GET" | "POST"; url: string; routes?: unknown; pick?: string[]; relevant?: string }[];
  const e = entries.find((x) => x.info.id === id || x.info.id.startsWith(`${id}.`));
  if (!e) throw new Error(`no source ${id} in sources.json`);
  const name = `${label}.${SOURCES_NAME}`;
  const controller = await hederaEvm(e.info.payTo);
  const resolver = await deployResolver(name, st);
  const spec = { label: e.info.label, method: e.method, url: e.url || undefined, routes: e.routes, topics: e.info.topics, operator: e.info.operator, pick: e.pick, relevant: e.relevant };
  await send(`records for ${name}`, {
    address: resolver, abi: resAbi, functionName: "multicall",
    args: [setTexts(resolver, name, { [KEY.payto]: e.info.payTo, [KEY.price]: e.info.readPriceTinybars ?? "", [KEY.spec]: JSON.stringify(spec), [KEY.url]: e.info.endpoint }, [
      encodeFunctionData({ abi: resAbi, functionName: "setAddress", args: [dnsEncode(name), 60n, controller] }),
      // Enhanced Access Control: the source's own key may set cite.price, and nothing else.
      encodeFunctionData({ abi: resAbi, functionName: "grantSetterRoles", args: [encodeFunctionData({ abi: resAbi, functionName: "setText", args: [dnsEncode(name), KEY.price, ""] }), controller] }),
    ])],
  }, st);
  // Owner = the source's key, with no roles: it cannot transfer or repoint the name; we can prune it.
  await send(`register ${name}`, { address: st.sourcesRegistry, abi: regAbi, functionName: "register", args: [label, controller, ZERO, resolver, 0n, BigInt(Math.floor(Date.now() / 1000)) + BigInt(days) * DAY] }, st);
  st.sources[label] = { resolver, controller, payTo: e.info.payTo };
  save(st);
  const labels = await listLabels();
  if (!labels.includes(label)) await setList(st, [...labels, label]);
}

async function prune(label: string, why: string) {
  const st = load();
  const s = st.sources[label];
  if (!s || !st.sourcesRegistry) throw new Error(`${label} is not a listed source`);
  const name = `${label}.${SOURCES_NAME}`;
  // Records first: a revoked ENSv2 name can still resolve stale text records, so blank them.
  await send(`clear records of ${name}`, { address: s.resolver, abi: resAbi, functionName: "multicall", args: [setTexts(s.resolver, name, { [KEY.payto]: "", [KEY.price]: "", [KEY.spec]: "", [KEY.url]: "", [KEY.pruned]: why })] }, st);
  await send(`unregister ${name}`, { address: st.sourcesRegistry, abi: regAbi, functionName: "unregister", args: [labelId(label)] }, st);
  await setList(st, (await listLabels()).filter((l) => l !== label));
  st.pruned[label] = `${new Date().toISOString().slice(0, 10)} ${why}`;
  delete st.sources[label];
  save(st);
}

// Prune rule: read in at least 5 paid answers and never credited. Reads cost the agent money, so a
// source that is paid to be read but never makes it into an answer is dropped.
async function idle(base = "https://cite-pay.vercel.app", yes = false) {
  const st = load();
  const rs = ((await (await fetch(`${base}/api/receipts?n=500`)).json()) as { receipts?: unknown[] } | unknown[]);
  const list = (Array.isArray(rs) ? rs : rs.receipts ?? []) as { paymentTx?: string; sources: { id: string }[]; shares: Record<string, number> }[];
  for (const label of Object.keys(st.sources)) {
    const id = `${label}.${SOURCES_NAME}`;
    const read = list.filter((r) => r.paymentTx && r.sources.some((s) => s.id === id));
    const credited = read.filter((r) => (r.shares[id] ?? 0) > 0).length;
    const verdict = read.length >= 5 && credited === 0 ? "PRUNE" : "keep";
    console.log(`${label}: read in ${read.length} paid answers, credited in ${credited} -> ${verdict}`);
    if (verdict === "PRUNE" && yes) await prune(label, `read ${read.length} times, never used`);
  }
}

async function proof(label: string) {
  const st = load();
  const s = st.sources[label];
  if (!s) throw new Error(`${label} is not a listed source`);
  const name = `${label}.${SOURCES_NAME}`;
  const tryAs = async (key: string) => {
    try {
      await pub.simulateContract({ account: s.controller, address: s.resolver, abi: resAbi, functionName: "setText", args: [dnsEncode(name), key, "1"] });
      return "ALLOWED";
    } catch {
      return "refused";
    }
  };
  console.log(`As ${s.controller} (the key behind Hedera ${s.payTo}) on ${name}:`);
  for (const k of [KEY.price, KEY.payto, KEY.spec, KEY.url]) console.log(`  set ${k.padEnd(10)} -> ${await tryAs(k)}`);
}

// ENSIP-25 (link to the ERC-8004 entry) + ENSIP-26 (agent context and endpoints) on <root>.
async function agentRecords() {
  const st = load();
  const reg = JSON.parse(readFileSync(new URL("../erc8004.json", import.meta.url), "utf8")) as { registry7930: string; agentId: string };
  const base = "https://cite-pay.vercel.app";
  const context = [
    "Cite & Pay answers questions and pays the sources each answer actually used.",
    `Paid answers: POST ${base}/api/ask with x402 (exact, hedera:testnet, 0.5 HBAR, pay-to ${process.env.HEDERA_ACCOUNT_ID}). 60% of the fee is split by credit and paid to the sources in one Hedera transfer; one line per answer on HCS topic ${process.env.HCS_TOPIC_ID}.`,
    `Quick answers: POST ${base}/api/quick, 0.1 HBAR, same checks and split, smaller model.`,
    "Free previews and receipts: the MCP endpoint in agent-endpoint[mcp]. Operated account and payment preference: ENSIP-28/31 data records.",
    `Sources: names under ${SOURCES_NAME}; each source's own key sets its cite.price.`,
    `Registered agent: ERC-8004 #${reg.agentId} on Hedera testnet (agent-registration record).`,
  ].join("\n");
  await send("agent records (ENSIP-25/26)", {
    address: st.resolver, abi: resAbi, functionName: "multicall",
    args: [setTexts(st.resolver, ENS_ROOT, {
      [`agent-registration[${reg.registry7930}][${reg.agentId}]`]: "1",
      "agent-context": context,
      "agent-endpoint[mcp]": `${base}/api/mcp`,
      "agent-endpoint[web]": `${base}/`,
      "agent-endpoint[x402]": `${base}/api/ask`,
    })],
  }, st);
}

async function status() {
  const reg = await findRegistry(pub, SOURCES_NAME);
  console.log(`${SOURCES_NAME} registry: ${reg}`);
  for (const s of await readEnsSources(pub)) console.log(`${s.name}  payTo ${s.payTo}  price ${s.readPriceTinybars ?? "-"} tinybars  ${s.spec.label}`);
}

const [cmd, a, b] = process.argv.slice(2);
// ENSIP-28 (accounts the name operates, each with its signed consent) and ENSIP-31 (payment
// preference). The agent's Hedera ECDSA key signs the consent, so the listing is two-sided: the
// name owner wrote it, the agent's own account agreed to it. Reads it back and verifies it.
const HEDERA_TESTNET = 296n;
const consentTypes = { Consent: [{ name: "node", type: "bytes32" }, { name: "accountChainId", type: "uint256" }, { name: "account", type: "address" }, { name: "expiresAt", type: "uint256" }] } as const;
const dataAbi = parseAbi(["function data(bytes32 node, string key) view returns (bytes)"]);
async function readData(resolver: Address, name: string, key: string) {
  const out = await pub.readContract({ address: resolver, abi: resAbi, functionName: "resolve", args: [dnsEncode(name), encodeFunctionData({ abi: dataAbi, functionName: "data", args: [namehash(name), key] })] });
  return decodeAbiParameters([{ type: "bytes" }], out)[0];
}
async function agentAccounts() {
  const st = load();
  const agent = privateKeyToAccount(`0x${PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY!).toStringRaw()}` as Hex);
  const node = namehash(ENS_ROOT);
  const expiresAt = BigInt(Math.floor(Date.now() / 1000)) + 365n * DAY;
  const signature = await agent.signTypedData({ domain: { name: "ENS Name Owned Accounts", version: "1", chainId: sepolia.id }, types: consentTypes, primaryType: "Consent", message: { node, accountChainId: HEDERA_TESTNET, account: agent.address, expiresAt } });
  // ERC-7930 chain identifier for Hedera testnet with no address = its native asset, HBAR.
  const hbarOnHederaTestnet = "0x0001000002012800" as Hex;
  const kv: Record<string, Hex> = {
    [`accounts[${HEDERA_TESTNET}]`]: encodeAbiParameters([{ type: "address" }], [agent.address]),
    "accounts-chains": encodeAbiParameters([{ type: "uint256" }], [HEDERA_TESTNET]),
    [`accounts[${HEDERA_TESTNET}][${agent.address.toLowerCase()}]`]: encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]),
    "payment-preference": hbarOnHederaTestnet,
  };
  await send("agent accounts + payment preference (ENSIP-28/31)", { address: st.resolver, abi: resAbi, functionName: "multicall", args: [Object.entries(kv).map(([k, v]) => encodeFunctionData({ abi: resAbi, functionName: "setData", args: [dnsEncode(ENS_ROOT), k, v] }))] }, st);
  await verifyAccounts();
}
async function verifyAccounts() {
  const st = load();
  const listed = await readData(st.resolver, ENS_ROOT, `accounts[${HEDERA_TESTNET}]`);
  for (let i = 2; i < listed.length; i += 64) {
    const acct = getAddress(`0x${listed.slice(i + 24, i + 64)}`);
    const [exp, sig] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], await readData(st.resolver, ENS_ROOT, `accounts[${HEDERA_TESTNET}][${acct.toLowerCase()}]`));
    const ok = await verifyTypedData({ address: acct, domain: { name: "ENS Name Owned Accounts", version: "1", chainId: sepolia.id }, types: consentTypes, primaryType: "Consent", message: { node: namehash(ENS_ROOT), accountChainId: HEDERA_TESTNET, account: acct, expiresAt: exp }, signature: sig });
    console.log(`accounts[296]: ${acct} consent ${ok ? "VALID" : "INVALID"}, expires ${new Date(Number(exp) * 1000).toISOString().slice(0, 10)}`);
  }
  console.log("payment-preference:", await readData(st.resolver, ENS_ROOT, "payment-preference"), "(HBAR on Hedera testnet, ERC-7930)");
}
const run = { setup: () => setup(a ? Number(a) : 28), add: () => add(a, b), prune: () => prune(a, b ?? "pruned"), idle: () => idle(a?.startsWith("http") ? a : undefined, process.argv.includes("--yes")), proof: () => proof(a), status, "agent-records": agentRecords, "agent-accounts": agentAccounts, "verify-accounts": verifyAccounts }[cmd as string];
if (!run) {
  console.log("usage: setup [days] | add <label> <id> | prune <label> <why> | idle [base] [--yes] | proof <label> | status");
  process.exit(1);
}
await run();
