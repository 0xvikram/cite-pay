// The agent's own Hedera account. Its key lives only in the server's environment and is
// never logged, returned, or passed to the model.
import { AccountId, Client, PrivateKey } from "@hashgraph/sdk";

export interface HederaEnv {
  network: "testnet" | "mainnet";
  accountId: string;
  key: PrivateKey;
  topicId?: string;
}

export const readHederaEnv = (env = process.env): HederaEnv | null => {
  const accountId = env.HEDERA_ACCOUNT_ID;
  const raw = env.HEDERA_PRIVATE_KEY;
  if (!accountId || !raw) return null;
  // Hedera Portal keys are ECDSA by default; set HEDERA_KEY_TYPE=ed25519 for the other kind.
  const key =
    (env.HEDERA_KEY_TYPE ?? "ecdsa").toLowerCase() === "ed25519"
      ? PrivateKey.fromStringED25519(raw)
      : PrivateKey.fromStringECDSA(raw);
  return {
    network: env.HEDERA_NETWORK === "mainnet" ? "mainnet" : "testnet",
    accountId,
    key,
    topicId: env.HCS_TOPIC_ID || undefined,
  };
};

export const makeClient = (h: HederaEnv): Client => {
  const c = h.network === "mainnet" ? Client.forMainnet() : Client.forTestnet();
  return c.setOperator(AccountId.fromString(h.accountId), h.key);
};

export const hashscan = (network: string, kind: "transaction" | "account" | "topic", id: string) =>
  `https://hashscan.io/${network}/${kind}/${id}`;
