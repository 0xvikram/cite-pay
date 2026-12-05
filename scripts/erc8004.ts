// Register Cite & Pay in the ERC-8004 IdentityRegistry on Hedera testnet (chain 296), signed by the
// agent's own Hedera ECDSA key (HEDERA_PRIVATE_KEY, never printed). The agentURI points at the
// registration file the site serves; the agent id is saved to erc8004.json.
//   npx tsx scripts/erc8004.ts register     (once)
//   npx tsx scripts/erc8004.ts show
import "dotenv/config";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbi, parseEventLogs, type Hex } from "viem";
import { hederaTestnet } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { PrivateKey } from "@hashgraph/sdk";

export const IDENTITY_REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
// ERC-7930 interoperable address of the registry: version 1, eip155, chain 296 (0x0128), 20-byte address.
export const REGISTRY_7930 = "0x00010000020128148004a818bfb912233c491871b3d84c89a494bd9e";
const URI = process.env.AGENT_URI ?? "https://cite-pay.vercel.app/.well-known/agent-registration.json";
const OUT = new URL("../erc8004.json", import.meta.url);

const abi = parseAbi([
  "function register(string agentURI) returns (uint256)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);
const transport = http(process.env.HEDERA_RPC_URL ?? "https://testnet.hashio.io/api");
const pub = createPublicClient({ chain: hederaTestnet, transport });

const [cmd] = process.argv.slice(2);
if (cmd === "register") {
  if (existsSync(OUT)) throw new Error("erc8004.json exists: already registered");
  const raw = PrivateKey.fromStringECDSA(process.env.HEDERA_PRIVATE_KEY!).toStringRaw();
  const account = privateKeyToAccount(`0x${raw}` as Hex);
  const wallet = createWalletClient({ account, chain: hederaTestnet, transport });
  const { request } = await pub.simulateContract({ account, address: IDENTITY_REGISTRY, abi, functionName: "register", args: [URI] });
  const hash = await wallet.writeContract(request);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error("register reverted: " + hash);
  const ev = parseEventLogs({ abi, logs: r.logs, eventName: "Registered" })[0];
  const out = { chain: "eip155:296", registry: IDENTITY_REGISTRY, registry7930: REGISTRY_7930, agentId: ev.args.agentId.toString(), owner: account.address, agentURI: URI, tx: hash, hashscan: `https://hashscan.io/testnet/transaction/${hash}` };
  writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify(out, null, 2));
} else if (cmd === "show") {
  const s = JSON.parse(readFileSync(OUT, "utf8"));
  const id = BigInt(s.agentId);
  console.log({ agentId: s.agentId, owner: await pub.readContract({ address: IDENTITY_REGISTRY, abi, functionName: "ownerOf", args: [id] }), uri: await pub.readContract({ address: IDENTITY_REGISTRY, abi, functionName: "tokenURI", args: [id] }) });
} else {
  console.log("usage: register | show");
}
