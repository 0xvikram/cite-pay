// Create a TEST buyer account funded by the agent. It is a related party: list it in
// RELATED_ACCOUNTS so the books never count its payments as outside revenue.
import "dotenv/config";
import { AccountCreateTransaction, Hbar, PrivateKey } from "@hashgraph/sdk";
import { appendFileSync } from "node:fs";
import { makeClient, readHederaEnv } from "../src/hedera/client.ts";

const h = readHederaEnv()!;
const client = makeClient(h);
const key = PrivateKey.generateECDSA();
const resp = await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(Number(process.argv[2] ?? 10))).execute(client);
const id = (await resp.getReceipt(client)).accountId!.toString();
appendFileSync(".env", `\n# test buyer (related party, funded by the agent)\nBUYER_ACCOUNT_ID=${id}\nBUYER_PRIVATE_KEY=${key.toStringRaw()}\nRELATED_ACCOUNTS=${id}\n`);
console.log(`test buyer ${id} created and written to .env (key not printed)`);
client.close();
