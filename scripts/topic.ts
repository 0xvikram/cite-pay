// Create the agent's public books: an HCS topic only the agent can write to.
// Usage: npm run topic   → prints HCS_TOPIC_ID to paste into .env
import "dotenv/config";
import { TopicCreateTransaction } from "@hashgraph/sdk";
import { makeClient, readHederaEnv, hashscan } from "../src/hedera/client.ts";

const h = readHederaEnv();
if (!h) throw new Error("set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY in .env");
const client = makeClient(h);
const resp = await new TopicCreateTransaction()
  .setTopicMemo("Cite & Pay — public books: every answer, who paid, which sources were paid and why")
  .setSubmitKey(h.key.publicKey)
  .setAdminKey(h.key.publicKey)
  .execute(client);
const topicId = (await resp.getReceipt(client)).topicId!.toString();
console.log(`HCS_TOPIC_ID=${topicId}`);
console.log(hashscan(h.network, "topic", topicId));
client.close();
