import type { Player, PotSlice } from './types';

function isPotEligible(player: Player): boolean {
  return player.status === 'active' || player.status === 'allin';
}

/**
 * Computes Main Pot and Side Pots from each player's totalContributed in the current hand.
 * Only `active` and `allin` players are eligible to win pot slices; chips contributed by
 * `folded` or `sitting_out` players remain as dead money in the pot.
 *
 * Invariant: whenever at least one live player has contributed, sum(pots.amount) === sum(totalContributed).
 */
export function calculateSidePots(players: Player[]): PotSlice[] {
  const contributors = players.filter((p) => p.totalContributed > 0);
  if (contributors.length === 0) return [];

  const allLive = players.filter(isPotEligible);
  if (allLive.length === 0) return [];

  const liveContributors = contributors.filter(isPotEligible);
  if (liveContributors.length === 0) {
    const deadMoney = contributors.reduce((sum, p) => sum + p.totalContributed, 0);
    return [
      {
        id: 'main',
        label: 'Main Pot',
        amount: deadMoney,
        eligiblePlayerIds: allLive.map((p) => p.id),
      },
    ];
  }

  const levelsSet = new Set<number>();
  for (const p of contributors) {
    levelsSet.add(p.totalContributed);
  }
  const levels = Array.from(levelsSet).sort((a, b) => a - b);

  const rawSlices: { amount: number; eligiblePlayerIds: string[] }[] = [];
  let prevLevel = 0;

  for (const level of levels) {
    const delta = level - prevLevel;
    if (delta <= 0) continue;

    let sliceAmount = 0;
    const eligible: string[] = [];

    for (const p of contributors) {
      if (p.totalContributed >= level) {
        sliceAmount += delta;
        if (isPotEligible(p)) {
          eligible.push(p.id);
        }
      } else if (p.totalContributed > prevLevel) {
        sliceAmount += p.totalContributed - prevLevel;
      }
    }

    if (sliceAmount > 0 && eligible.length > 0) {
      const prev = rawSlices[rawSlices.length - 1];
      if (
        prev &&
        prev.eligiblePlayerIds.length === eligible.length &&
        prev.eligiblePlayerIds.every((id, idx) => id === eligible[idx])
      ) {
        prev.amount += sliceAmount;
      } else {
        rawSlices.push({ amount: sliceAmount, eligiblePlayerIds: eligible });
      }
    } else if (sliceAmount > 0 && eligible.length === 0 && rawSlices.length > 0) {
      // Dead money above all live players folds into the highest live pot
      rawSlices[rawSlices.length - 1].amount += sliceAmount;
    }

    prevLevel = level;
  }

  return rawSlices.map((slice, idx) => ({
    id: idx === 0 ? 'main' : `side-${idx}`,
    label: idx === 0 ? 'Main Pot' : `Side Pot ${idx}`,
    amount: slice.amount,
    eligiblePlayerIds: slice.eligiblePlayerIds,
  }));
}

export function isContestedPot(pot: PotSlice): boolean {
  return pot.eligiblePlayerIds.length > 1;
}

/**
 * Distributes a pot among winners (supporting split/chop).
 * Odd chips are awarded one by one clockwise starting immediately left of the dealer button.
 */
export function splitPotAmount(
  potAmount: number,
  winnerIds: string[],
  players: Player[],
  dealerSeatIndex: number
): Map<string, number> {
  const payouts = new Map<string, number>();
  const uniqueWinners = Array.from(new Set(winnerIds));
  if (uniqueWinners.length === 0 || potAmount <= 0) return payouts;

  const baseShare = Math.floor(potAmount / uniqueWinners.length);
  let remainder = potAmount - baseShare * uniqueWinners.length;

  // Order winners clockwise starting immediately left of the dealer button
  const maxSeat = Math.max(1, ...players.map((p) => p.seatIndex + 1));
  const seatMap = new Map(players.map((p) => [p.id, p.seatIndex]));
  const orderedWinners = [...uniqueWinners].sort((a, b) => {
    const seatA = seatMap.get(a) ?? 0;
    const seatB = seatMap.get(b) ?? 0;
    const distA = (seatA - dealerSeatIndex - 1 + maxSeat * 2) % maxSeat;
    const distB = (seatB - dealerSeatIndex - 1 + maxSeat * 2) % maxSeat;
    return distA - distB;
  });

  for (const id of orderedWinners) {
    const bonus = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder--;
    payouts.set(id, baseShare + bonus);
  }

  return payouts;
}
