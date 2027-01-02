import {
  motion,
  useInView,
  useReducedMotion,
  useScroll,
  useSpring,
} from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { STAGE_SCENES, type StageScene } from '../data/content';
import { cn } from '../lib/utils';
import { DeviceFrame } from './DeviceFrame';

const KOWALSKI_EASE = [0.22, 1, 0.36, 1] as const;

interface SceneChapterProps {
  scene: StageScene;
  index: number;
  isActive: boolean;
  onEnter: (index: number) => void;
  reduceMotion: boolean;
}

function SceneChapter({
  scene,
  index,
  isActive,
  onEnter,
  reduceMotion,
}: SceneChapterProps) {
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref, {
    margin: '-45% 0px -45% 0px',
  });

  useEffect(() => {
    if (inView) {
      onEnter(index);
    }
  }, [inView, index, onEnter]);

  return (
    <motion.article
      ref={ref}
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.35, ease: KOWALSKI_EASE }}
      className={cn(
        'border-t border-border py-10 first:border-t-0 first:pt-2',
        'lg:flex lg:min-h-[calc(100dvh-4rem)] lg:flex-col lg:justify-center lg:border-t-0 lg:py-8 lg:transition-opacity lg:duration-300',
        isActive ? 'lg:opacity-100' : 'lg:opacity-35',
      )}
    >
      <div className="flex items-baseline gap-3">
        <span className="hp-tabular font-display text-sm font-semibold text-accent">
          0{index + 1}
        </span>
        <span className="text-sm font-semibold text-ink-secondary">
          {scene.title}
        </span>
      </div>

      <h3 className="hp-jp-display mt-3 text-xl font-bold leading-snug tracking-[-0.02em] text-ink sm:text-[1.4rem]">
        {scene.headline}
      </h3>

      <p className="mt-3 text-sm leading-[1.8] text-ink-secondary">
        {scene.description}
      </p>

      <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-ink marker:text-ink-muted">
        {scene.points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>

      <div className="mt-5">
        <a
          href={scene.ctaHref}
          className="inline-block rounded-xs text-sm font-semibold text-accent underline decoration-accent-border underline-offset-4 transition-colors hover:text-accent-hover hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {scene.ctaLabel}
        </a>
      </div>

      {/* Mobile & tablet inline dual-screen preview (no buttons, all screens visible on scroll) */}
      <div className="mt-7 grid grid-cols-2 gap-3 sm:gap-5 lg:hidden">
        {scene.variants.map((variant) => (
          <figure key={variant.id} className="m-0 flex flex-col items-center">
            <div className="w-full max-w-[200px]">
              <DeviceFrame elevated={false}>
                <img
                  src={variant.image}
                  alt={variant.alt}
                  width={540}
                  height={1169}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </DeviceFrame>
            </div>
            <figcaption className="mt-2.5 text-center text-xs font-medium text-ink-secondary">
              {variant.label}
            </figcaption>
          </figure>
        ))}
      </div>
    </motion.article>
  );
}

export function LiveStage() {
  const [activeIndex, setActiveIndex] = useState(0);
  const reduceMotion = useReducedMotion() ?? false;
  const trackRef = useRef<HTMLDivElement>(null);

  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ['start start', 'end end'],
  });
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 260,
    damping: 32,
    restDelta: 0.001,
  });

  const activeScene = STAGE_SCENES[activeIndex] ?? STAGE_SCENES[0];

  return (
    <section
      id="screens"
      aria-labelledby="screens-heading"
      className="scroll-mt-16 border-t border-border bg-bg"
    >
      <div className="mx-auto max-w-6xl px-5 py-12 sm:px-8 sm:py-14">
        <div className="max-w-2xl">
          <h2
            id="screens-heading"
            className="hp-jp-display text-2xl font-bold tracking-[-0.025em] text-ink sm:text-[2.1rem]"
          >
            ベットから精算まで、実際の画面
          </h2>
          <p className="mt-2.5 text-[15px] leading-relaxed text-ink-secondary">
            スクロールするだけで、4つの場面と卓の上での動きを順番に確認できます。
          </p>
        </div>

        <div
          ref={trackRef}
          className="relative mt-6 lg:mt-4 lg:grid lg:grid-cols-12 lg:items-start lg:gap-10"
        >
          {/* Left column: scrollable narrative steps (each fits comfortably within one viewport) */}
          <div className="lg:col-span-5">
            {STAGE_SCENES.map((scene, index) => (
              <SceneChapter
                key={scene.id}
                scene={scene}
                index={index}
                isActive={index === activeIndex}
                onEnter={setActiveIndex}
                reduceMotion={reduceMotion}
              />
            ))}
          </div>

          {/* Right column (desktop): sticky single-viewport stage showing both screens of the active scene */}
          <div className="hidden lg:sticky lg:top-16 lg:col-span-7 lg:flex lg:h-[calc(100dvh-4rem)] lg:flex-col lg:justify-center">
            <div className="hp-card-subtle relative flex flex-col justify-center rounded-xl border border-border bg-surface-subtle px-7 py-5">
              {/* Header row inside stage: current scene title + scroll progress bar */}
              <div className="mb-4 flex items-center justify-between gap-4">
                <div className="flex items-baseline gap-2.5">
                  <span className="hp-tabular font-display text-xs font-semibold text-accent">
                    0{activeIndex + 1} / 0{STAGE_SCENES.length}
                  </span>
                  <span className="text-sm font-semibold text-ink">
                    {activeScene.title}
                  </span>
                </div>

                <div
                  aria-hidden="true"
                  className="h-1 w-28 overflow-hidden rounded-full bg-border"
                >
                  <motion.div
                    className="h-full w-full origin-left bg-accent"
                    style={{
                      scaleX: reduceMotion ? scrollYProgress : smoothProgress,
                    }}
                  />
                </div>
              </div>

              {/* Persistent dual DeviceFrames — only inner screen images & captions crossfade (zero white flash) */}
              <div className="grid grid-cols-2 items-start gap-6">
                {[0, 1].map((slotIdx) => (
                  <figure
                    key={slotIdx}
                    className="m-0 flex flex-col items-center"
                  >
                    <div className="w-[min(224px,25dvh)]">
                      <DeviceFrame elevated={slotIdx === 0}>
                        <div className="relative h-full w-full">
                          {STAGE_SCENES.map((scene, sceneIdx) => {
                            const variant =
                              scene.variants[slotIdx] ?? scene.variants[0];
                            const isCurrent = sceneIdx === activeIndex;
                            return (
                              <motion.img
                                key={`${scene.id}-${variant.id}`}
                                src={variant.image}
                                alt={isCurrent ? variant.alt : ''}
                                aria-hidden={!isCurrent}
                                width={540}
                                height={1169}
                                loading="eager"
                                decoding="sync"
                                initial={false}
                                animate={{ opacity: isCurrent ? 1 : 0 }}
                                transition={
                                  reduceMotion
                                    ? { duration: 0 }
                                    : { duration: 0.28, ease: KOWALSKI_EASE }
                                }
                                className="absolute inset-0 h-full w-full object-cover"
                                style={{
                                  zIndex: isCurrent ? 2 : 1,
                                  pointerEvents: isCurrent ? 'auto' : 'none',
                                }}
                              />
                            );
                          })}
                        </div>
                      </DeviceFrame>
                    </div>

                    <figcaption className="mt-3 grid w-full text-center">
                      {STAGE_SCENES.map((scene, sceneIdx) => {
                        const variant =
                          scene.variants[slotIdx] ?? scene.variants[0];
                        const isCurrent = sceneIdx === activeIndex;
                        return (
                          <motion.div
                            key={`${scene.id}-${variant.id}-cap`}
                            aria-hidden={!isCurrent}
                            initial={false}
                            animate={{ opacity: isCurrent ? 1 : 0 }}
                            transition={
                              reduceMotion
                                ? { duration: 0 }
                                : { duration: 0.22, ease: KOWALSKI_EASE }
                            }
                            className="col-start-1 row-start-1"
                            style={{
                              pointerEvents: isCurrent ? 'auto' : 'none',
                            }}
                          >
                            <span className="block text-xs font-semibold text-ink">
                              {variant.label}
                            </span>
                            <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
                              {variant.caption}
                            </span>
                          </motion.div>
                        );
                      })}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

