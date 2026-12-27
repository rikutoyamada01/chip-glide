import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { useRef } from 'react';

const LINES = [
  'トランプだけ用意すればいい。',
  'チップの重みも、複雑なサイドポットも、',
  '最後の精算まで、この1枚のフェルトで完結する。',
] as const;

export function StatementBand() {
  const containerRef = useRef<HTMLElement | null>(null);
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start 0.85', 'end 0.45'],
  });

  const line0Opacity = useTransform(scrollYProgress, [0, 0.35], [0.35, 1]);
  const line1Opacity = useTransform(scrollYProgress, [0.22, 0.62], [0.28, 1]);
  const line2Opacity = useTransform(scrollYProgress, [0.46, 0.88], [0.24, 1]);
  const opacities = [line0Opacity, line1Opacity, line2Opacity];

  return (
    <section
      ref={containerRef}
      aria-label="Chip Glide の設計思想"
      className="hp-felt-grain relative overflow-hidden border-t border-hairline bg-felt"
    >
      {/* Vignette to preserve classic baize depth without artificial neon */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_90%_80%_at_50%_50%,transparent_20%,rgba(6,22,15,0.68)_100%)]"
      />

      <div className="relative z-10 mx-auto max-w-5xl px-5 py-24 sm:px-8 sm:py-32">
        <p className="font-mono text-xs font-medium tracking-[0.18em] text-gold uppercase">
          TABLE PHILOSOPHY
        </p>

        <div className="hp-jp-display mt-6 space-y-2 text-2xl font-bold leading-[1.45] tracking-[-0.025em] text-ink sm:text-4xl lg:text-[2.65rem]">
          {LINES.map((line, index) => (
            <motion.p
              key={line}
              style={{ opacity: reduceMotion ? 1 : opacities[index] }}
              className={index === 2 ? 'text-gold' : 'text-ink'}
            >
              {line}
            </motion.p>
          ))}
        </div>
      </div>
    </section>
  );
}
