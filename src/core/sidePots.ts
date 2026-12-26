import type { Player, PotSlice } from './types';

/**
 * Computes Main Pot and Side Pots from each player's totalContributed in the current hand.
 * Folded players' chips stay in the pot, but folded players are not eligible to win.
 */
export function calculateSidePots(players: Player[]): PotSlice[] {
  const contributors = players.filter((p) => p.totalContributed > 0);
  if (contributors.length === 0) return [];

  // Collect distinct positive contribution levels from non-folded players (plus max level)
  const levelsSet = new Set<number>();
  for (const p of contributors) {
    if (p.status !== 'folded' || p.totalContributed > 0) {
      levelsSet.add(p.totalContributed);
    }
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
        if (p.status !== 'folded') {
          eligible.push(p.id);
        }
      } else if (p.totalContributed > prevLevel) {
        sliceAmount += p.totalContributed - prevLevel;
      }
    }

    if (sliceAmount > 0 && eligible.length > 0) {
      // Merge consecutive slices that have the exact same eligible players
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

/**
 * Distributes a pot among winners (supporting split/chop).
 * Odd chips are awarded one by one clockwise starting left of the dealer button.
 */
export function splitPotAmount(
  potAmount: number,
  winnerIds: string[],
  players: Player[],
  dealerSeatIndex: number
): Map<string, number> {
  const payouts = new Map<string, number>();
  if (winnerIds.length === 0 || potAmount <= 0) return payouts;

  const baseShare = Math.floor(potAmount / winnerIds.length);
  let remainder = potAmount - baseShare * winnerIds.length;

  // Order winners clockwise starting immediately left of the dealer button
  const maxSeat = Math.max(1, ...players.map((p) => p.seatIndex + 1));
  const seatMap = new Map(players.map((p) => [p.id, p.seatIndex]));
  const orderedWinners = [...winnerIds].sort((a, b) => {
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
