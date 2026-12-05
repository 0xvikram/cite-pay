// Turn credit shares into exact tinybar amounts for one Hedera transfer.
//
// The asker paid `fee`. The house keeps `houseCut` of it; the rest is the sources' pool,
// split by share. Integer tinybars only, the parts always add up to the fee exactly
// (rounding dust goes to the house), and a Hedera CryptoTransfer carries at most 10
// accounts, so at most 9 sources plus the house can be paid in one transaction.

export const MAX_PAYEES = 9;

export interface Payout {
  id: string;
  account: string; // Hedera account id, e.g. 0.0.12345
  tinybars: bigint;
  share: number;
}

export interface Split {
  fee: bigint;
  house: bigint;
  pool: bigint;
  payouts: Payout[];
  // Nobody was credited (e.g. the answer said "I don't know"): the pool stays with the
  // house and is marked refundable rather than silently kept.
  unassigned: bigint;
}

export const splitFee = (
  fee: bigint,
  shares: Record<string, number>,
  accounts: Record<string, string>,
  houseCut = 0.4,
): Split => {
  if (fee <= 0n) throw new Error("fee must be positive");
  if (houseCut < 0 || houseCut >= 1) throw new Error("houseCut must be in [0, 1)");
  const ranked = Object.entries(shares)
    .filter(([id, s]) => s > 0 && accounts[id])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_PAYEES);

  const pool = fee - BigInt(Math.round(Number(fee) * houseCut));
  if (ranked.length === 0) return { fee, house: fee - pool, pool, payouts: [], unassigned: pool };

  const total = ranked.reduce((a, [, s]) => a + s, 0); // renormalise after the payee cap
  const payouts: Payout[] = ranked.map(([id, s]) => ({
    id,
    account: accounts[id],
    share: s / total,
    tinybars: BigInt(Math.floor((Number(pool) * s) / total)),
  }));
  const paid = payouts.reduce((a, p) => a + p.tinybars, 0n);
  const nonZero = payouts.filter((p) => p.tinybars > 0n);
  return { fee, house: fee - paid, pool, payouts: nonZero, unassigned: 0n };
};
