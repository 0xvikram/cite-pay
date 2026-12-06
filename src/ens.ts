// ENSv2 on Sepolia: every paid source is a name under sources.<root>, e.g.
// oracle7.sources.citepay.eth. Its records say how to read it and where its money goes:
//   cite.payto  Hedera account its credit is paid to          (set by us)
//   cite.price  read price in tinybars                        (set by the SOURCE, nobody else)
//   cite.spec   JSON: label, method, routes, topics, operator (set by us)
//   url         its x402 endpoint                             (set by us)
// Each source has its own resolver, because on the ENSv2 PermissionedResolver an edit right is
// scoped to a record key: one shared resolver would let a source re-price every other source.
// Addresses: docs.ens.domains/learn/deployments, checked on-chain 5 Dec 2026.
import { createPublicClient, fallback, http, keccak256, parseAbi, toHex, type Address, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

export const NET = {
  rootRegistry: "0xb458d6a3a77919449d03e7a6903c26827c1ec43f",
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4",
  ethRegistrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3",
  factory: "0xda70306c98e97ece36f997a21368e53298572991",
  userRegistryImpl: "0x9bd8a88719068d09ecee662f36c0e3856708366a",
  resolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c",
  universalResolver: "0x24e1d8e068620b647ca097f961a61055f4f42d72",
  usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
} as const satisfies Record<string, Address>;

export const ENS_ROOT = process.env.ENS_ROOT ?? "citepay.eth";
export const SOURCES_NAME = `sources.${ENS_ROOT}`;
export const KEY = { payto: "cite.payto", price: "cite.price", spec: "cite.spec", url: "url", list: "cite.sources", pruned: "cite.pruned" } as const;
export const ZERO: Address = "0x0000000000000000000000000000000000000000";

export const publicClient = (): PublicClient =>
  createPublicClient({
    chain: sepolia,
    transport: process.env.SEPOLIA_RPC_URL
      ? http(process.env.SEPOLIA_RPC_URL)
      : fallback([http("https://ethereum-sepolia-rpc.publicnode.com"), http("https://sepolia.gateway.tenderly.co"), http("https://eth-sepolia.api.onfinality.io/public")]),
  }) as PublicClient;

export const regAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants)",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)",
  "function unregister(uint256 anyId)",
  "function getState(uint256 anyId) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function getSubregistry(string label) view returns (address)",
  "function getResolver(string label) view returns (address)",
]);
export const resAbi = parseAbi([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function setText(bytes name, string key, string value)",
  "function setData(bytes name, string key, bytes value)",
  "function resolve(bytes name, bytes data) view returns (bytes)",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function multicall(bytes[] data) returns (bytes[] results)",
]);
export const factoryAbi = parseAbi(["function deployProxy(address implementation, uint256 salt, bytes data) returns (address)"]);
export const registrarAbi = parseAbi([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function commit(bytes32 commitment)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256)",
]);

// Every role and its admin variant (EAC: one role per nybble, admin roles in the high half).
export const ALL_ROLES = (() => {
  let m = 0n;
  for (let i = 0n; i < 32n; i++) m |= (1n << (4n * i)) | (1n << (4n * i + 128n));
  return m;
})();

export const labelId = (label: string) => BigInt(keccak256(toHex(label)));

export const dnsEncode = (name: string): `0x${string}` => {
  const out: number[] = [];
  for (const p of name.split(".").filter(Boolean)) {
    const b = Buffer.from(p, "utf8");
    if (b.length > 63) throw new Error("label too long: " + p);
    out.push(b.length, ...b);
  }
  out.push(0);
  return `0x${Buffer.from(out).toString("hex")}`;
};

// Walk ENSv2 from the root to the registry holding a name's children.
export const findRegistry = async (pub: PublicClient, name: string): Promise<Address> => {
  let registry: Address = NET.rootRegistry;
  for (const label of name.split(".").reverse()) {
    registry = (await pub.readContract({ address: registry, abi: regAbi, functionName: "getSubregistry", args: [label] })) as Address;
    if (registry === ZERO) return ZERO;
  }
  return registry;
};

export const text = (pub: PublicClient, name: string, key: string) =>
  pub.getEnsText({ name, key, universalResolverAddress: NET.universalResolver }).catch(() => null);

export interface EnsSource {
  label: string;
  name: string;
  payTo: string;
  readPriceTinybars: bigint | undefined;
  endpoint: string;
  spec: { label: string; method: "GET" | "POST"; url?: string; routes?: { match: string; url: string }[]; topics: string[]; operator: string; pick?: string[]; relevant?: string };
}

// The live list: labels named in cite.sources on sources.<root>, each confirmed REGISTERED and
// unexpired in the registry (a pruned name can still hold stale records, so records alone are
// not trusted), then read through the Universal Resolver like any ENS client would.
export const readEnsSources = async (pub = publicClient()): Promise<EnsSource[]> => {
  const registry = await findRegistry(pub, SOURCES_NAME);
  if (registry === ZERO) return [];
  const labels = ((await text(pub, SOURCES_NAME, KEY.list)) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const out = await Promise.all(
    labels.map(async (label): Promise<EnsSource | null> => {
      const st = await pub.readContract({ address: registry, abi: regAbi, functionName: "getState", args: [labelId(label)] });
      if (st.status !== 2 || st.expiry <= now) return null;
      const name = `${label}.${SOURCES_NAME}`;
      const [payTo, price, spec, endpoint] = await Promise.all([KEY.payto, KEY.price, KEY.spec, KEY.url].map((k) => text(pub, name, k)));
      if (!payTo || !spec) return null;
      try {
        return { label, name, payTo, readPriceTinybars: price && /^\d+$/.test(price) ? BigInt(price) : undefined, endpoint: endpoint ?? "", spec: JSON.parse(spec) };
      } catch {
        return null;
      }
    }),
  );
  return out.filter((x): x is EnsSource => x !== null);
};
