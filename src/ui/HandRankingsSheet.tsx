// deslop-ignore-file 15 — Playing card suit symbols (♠ ♥ ♦ ♣) are literal poker hand examples, not decorative emoji.
import { useEffect } from 'react';

interface CardSpec {
  rank: string;
  suit: '♠' | '♥' | '♦' | '♣';
  muted?: boolean;
}

interface HandRankingEntry {
  rank: number;
  nameJa: string;
  nameEn: string;
  summary: string;
  cards: CardSpec[];
}

const HAND_RANKINGS: ReadonlyArray<HandRankingEntry> = [
  {
    rank: 1,
    nameJa: 'ロイヤルフラッシュ',
    nameEn: 'Royal Flush',
    summary: '同じマークの 10・J・Q・K・A',
    cards: [
      { rank: 'A', suit: '♠' },
      { rank: 'K', suit: '♠' },
      { rank: 'Q', suit: '♠' },
      { rank: 'J', suit: '♠' },
      { rank: '10', suit: '♠' },
    ],
  },
  {
    rank: 2,
    nameJa: 'ストレートフラッシュ',
    nameEn: 'Straight Flush',
    summary: '同じマークで数字が5枚連続',
    cards: [
      { rank: '9', suit: '♥' },
      { rank: '8', suit: '♥' },
      { rank: '7', suit: '♥' },
      { rank: '6', suit: '♥' },
      { rank: '5', suit: '♥' },
    ],
  },
  {
    rank: 3,
    nameJa: 'フォーカード',
    nameEn: 'Four of a Kind',
    summary: '同じ数字が4枚',
    cards: [
      { rank: 'K', suit: '♠' },
      { rank: 'K', suit: '♥' },
      { rank: 'K', suit: '♦' },
      { rank: 'K', suit: '♣' },
      { rank: '7', suit: '♠', muted: true },
    ],
  },
  {
    rank: 4,
    nameJa: 'フルハウス',
    nameEn: 'Full House',
    summary: '同じ数字3枚＋別の同じ数字2枚',
    cards: [
      { rank: 'Q', suit: '♠' },
      { rank: 'Q', suit: '♥' },
      { rank: 'Q', suit: '♦' },
      { rank: '9', suit: '♣' },
      { rank: '9', suit: '♦' },
    ],
  },
  {
    rank: 5,
    nameJa: 'フラッシュ',
    nameEn: 'Flush',
    summary: '同じマークが5枚（順番は不問）',
    cards: [
      { rank: 'A', suit: '♦' },
      { rank: 'J', suit: '♦' },
      { rank: '8', suit: '♦' },
      { rank: '5', suit: '♦' },
      { rank: '2', suit: '♦' },
    ],
  },
  {
    rank: 6,
    nameJa: 'ストレート',
    nameEn: 'Straight',
    summary: 'マーク問わず数字が5枚連続',
    cards: [
      { rank: '10', suit: '♣' },
      { rank: '9', suit: '♦' },
      { rank: '8', suit: '♥' },
      { rank: '7', suit: '♠' },
      { rank: '6', suit: '♣' },
    ],
  },
  {
    rank: 7,
    nameJa: 'スリーカード',
    nameEn: 'Three of a Kind',
    summary: '同じ数字が3枚',
    cards: [
      { rank: 'J', suit: '♠' },
      { rank: 'J', suit: '♥' },
      { rank: 'J', suit: '♦' },
      { rank: '8', suit: '♣', muted: true },
      { rank: '4', suit: '♠', muted: true },
    ],
  },
  {
    rank: 8,
    nameJa: 'ツーペア',
    nameEn: 'Two Pair',
    summary: '同じ数字のペアが2組',
    cards: [
      { rank: 'A', suit: '♠' },
      { rank: 'A', suit: '♦' },
      { rank: '7', suit: '♥' },
      { rank: '7', suit: '♣' },
      { rank: 'K', suit: '♠', muted: true },
    ],
  },
  {
    rank: 9,
    nameJa: 'ワンペア',
    nameEn: 'One Pair',
    summary: '同じ数字が2枚',
    cards: [
      { rank: '10', suit: '♠' },
      { rank: '10', suit: '♥' },
      { rank: 'A', suit: '♦', muted: true },
      { rank: '9', suit: '♣', muted: true },
      { rank: '3', suit: '♠', muted: true },
    ],
  },
  {
    rank: 10,
    nameJa: 'ハイカード',
    nameEn: 'High Card',
    summary: '役なし（一番強いカードで勝負）',
    cards: [
      { rank: 'A', suit: '♠' },
      { rank: 'Q', suit: '♦', muted: true },
      { rank: '9', suit: '♣', muted: true },
      { rank: '6', suit: '♥', muted: true },
      { rank: '2', suit: '♠', muted: true },
    ],
  },
];

interface HandRankingsSheetProps {
  open: boolean;
  onClose: () => void;
}

export function HandRankingsSheet({ open, onClose }: HandRankingsSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="sheet-backdrop hand-rankings-backdrop"
      onClick={onClose}
      data-testid="hand-rankings-backdrop"
    >
      <div
        className="board-sheet hand-rankings-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="役の強さ早見表"
        onClick={(e) => e.stopPropagation()}
        data-testid="hand-rankings-sheet"
      >
        <div className="sheet-head">
          <h3>役の強さ早見表（強い順）</h3>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="早見表を閉じる"
            data-testid="btn-close-hand-rankings"
          >
            ✕
          </button>
        </div>

        <ol className="hand-rankings-list">
          {HAND_RANKINGS.map((hand) => (
            <li key={hand.rank} className="hand-rank-row">
              <span className="hand-rank-num tabular">{hand.rank}</span>
              <div className="hand-rank-info">
                <div className="hand-rank-title">
                  <strong>{hand.nameJa}</strong>
                  <span className="hand-rank-en">{hand.nameEn}</span>
                </div>
                <p className="hand-rank-desc">{hand.summary}</p>
              </div>
              <div className="hand-rank-cards" aria-hidden="true">
                {hand.cards.map((card, i) => {
                  const isRed = card.suit === '♥' || card.suit === '♦';
                  return (
                    <span
                      key={`${hand.rank}-${i}`}
                      className={`mini-card tabular ${isRed ? 'is-red' : 'is-black'} ${
                        card.muted ? 'is-dimmed' : ''
                      }`}
                    >
                      <span className="mini-card-rank">{card.rank}</span>
                      <span className="mini-card-suit">{card.suit}</span>
                    </span>
                  );
                })}
              </div>
            </li>
          ))}
        </ol>

        <p className="hand-rankings-footnote">
          手札2枚＋場の5枚から最強の5枚で勝負。同じ役は数字の強さ（A最強）で決まります。
        </p>
      </div>
    </div>
  );
}
