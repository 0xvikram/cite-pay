// One answer, one transfer: debit the agent, credit every source it used, atomically.
// Either every source is paid or none is. The memo ties the transfer to the answer receipt.
import { AccountId, Hbar, HbarUnit, TransferTransaction, TopicMessageSubmitTransaction, type Client } from "@hashgraph/sdk";
import type { Split } from "../split.ts";

export interface PayoutResult {
  transactionId: string;
  status: string;
}

export const buildPayout = (from: string, split: Split, memo: string): TransferTransaction => {
  const tx = new TransferTransaction().setTransactionMemo(memo.slice(0, 100));
  let total = 0n;
  for (const p of split.payouts) {
    tx.addHbarTransfer(AccountId.fromString(p.account), Hbar.from(p.tinybars.toString(), HbarUnit.Tinybar));
    total += p.tinybars;
  }
  tx.addHbarTransfer(AccountId.fromString(from), Hbar.from((-total).toString(), HbarUnit.Tinybar));
  return tx;
};

export const sendPayout = async (client: Client, from: string, split: Split, memo: string): Promise<PayoutResult | null> => {
  if (split.payouts.length === 0) return null;
  const resp = await buildPayout(from, split, memo).execute(client);
  const receipt = await resp.getReceipt(client);
  return { transactionId: resp.transactionId.toString(), status: receipt.status.toString() };
};

// The public books. Every answer appends one line to the agent's HCS topic: what came in,
// what went out to whom, and why. Anyone can rebuild the P&L from the topic alone.
export const logToTopic = async (client: Client, topicId: string, entry: object): Promise<string> => {
  const msg = JSON.stringify(entry);
  const resp = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(msg).execute(client);
  await resp.getReceipt(client);
  return resp.transactionId.toString();
};
