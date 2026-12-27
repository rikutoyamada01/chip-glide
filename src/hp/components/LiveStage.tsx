import { ArrowUpRight, Check } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { STAGE_SCENES } from '../data/content';
import { cn } from '../lib/utils';
import { DeviceFrame } from './DeviceFrame';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';

const KOWALSKI_EASE = [0.22, 1, 0.36, 1] as const;

export function LiveStage() {
  const [activeSceneId, setActiveSceneId] = useState(STAGE_SCENES[0].id);
  const [variantByScene, setVariantByScene] = useState<Record<string, string>>({
    'shift-lever': 'raise',
  });
  const reduceMotion = useReducedMotion();

  const activeScene =
    STAGE_SCENES.find((scene) => scene.id === activeSceneId) ?? STAGE_SCENES[0];
  const activeVariantId =
    variantByScene[activeScene.id] ?? activeScene.variants[0].id;
  const activeVariant =
    activeScene.variants.find((v) => v.id === activeVariantId) ??
    activeScene.variants[0];

  const handleVariantChange = (sceneId: string, variantId: string) => {
    setVariantByScene((prev) => ({ ...prev, [sceneId]: variantId }));
  };

  return (
    <section
      id="experience"
      aria-labelledby="experience-heading"
      className="border-t border-hairline bg-surface-0"
    >
      <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
        {/* Section header */}
        <div className="mb-12 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="font-mono text-xs font-medium tracking-[0.16em] text-gold uppercase">
              LIVE PRODUCT CAPTURE
            </p>
            <h2
              id="experience-heading"
              className="hp-jp-display mt-3 text-2xl font-bold tracking-[-0.025em] text-ink sm:text-4xl"
            >
              卓を開いてから精算まで、実機画面で確かめる。
            </h2>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-muted">
            すべて実際のアプリ画面を撮影したキャプチャです。4つの場面を切り替えて、操作感と計算の仕組みを確認できます。
          </p>
        </div>

        {/* Architectural split frame */}
        <Tabs
          value={activeSceneId}
          onValueChange={setActiveSceneId}
          className="grid overflow-hidden rounded-2xl border border-hairline bg-surface-0 lg:grid-cols-12"
        >
          {/* Left column: Radix Tabs selector + active detail panel */}
          <div className="flex flex-col justify-between border-b border-hairline p-5 sm:p-8 lg:col-span-6 lg:border-b-0 lg:border-r">
            <div>
              <TabsList
                aria-label="アプリ実機シーンの切替"
                className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-1"
              >
                {STAGE_SCENES.map((scene) => {
                  const isActive = scene.id === activeSceneId;
                  return (
                    <TabsTrigger
                      key={scene.id}
                      value={scene.id}
                      className={cn(
                        'group px-4 py-3.5 text-left',
                        isActive ? 'text-ink' : 'text-muted hover:text-ink',
                      )}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="hp-stage-active-pill"
                          transition={
                            reduceMotion
                              ? { duration: 0 }
                              : { type: 'spring', stiffness: 420, damping: 36 }
                          }
                          className="absolute inset-0 rounded-lg border border-[#2F5744] bg-surface-1"
                        />
                      )}
                      <div className="relative z-10 flex items-start gap-3.5">
                        <span
                          className={cn(
                            'hp-tabular mt-0.5 font-mono text-xs font-semibold transition-colors',
                            isActive ? 'text-gold' : 'text-muted/70 group-hover:text-muted',
                          )}
                        >
                          {scene.index}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[15px] font-semibold tracking-[-0.01em]">
                              {scene.title}
                            </span>
                            {isActive && (
                              <span className="h-1.5 w-1.5 rounded-full bg-gold" />
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-muted">
                            {scene.shortDesc}
                          </p>
                        </div>
                      </div>
                    </TabsTrigger>
                  );
                })}
              </TabsList>

              {/* Active scene editorial detail */}
              <div className="mt-7 border-t border-hairline pt-7">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={activeScene.id}
                    initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                    transition={{ duration: 0.24, ease: KOWALSKI_EASE }}
                  >
                    <h3 className="hp-jp-display text-lg font-bold tracking-[-0.02em] text-ink sm:text-xl">
                      {activeScene.headline}
                    </h3>
                    <p className="mt-3 text-sm leading-[1.8] text-muted">
                      {activeScene.description}
                    </p>

                    <ul className="mt-5 space-y-2.5">
                      {activeScene.bullets.map((item) => (
                        <li
                          key={item}
                          className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink/90"
                        >
                          <Check
                            className="mt-0.5 h-4 w-4 shrink-0 text-active"
                            strokeWidth={2}
                          />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>

                    {/* Sub-variant toggle (e.g., Shift Lever Raise vs Fold) */}
                    {activeScene.variants.length > 1 && (
                      <div className="mt-6">
                        <p className="mb-2 font-mono text-[11px] tracking-[0.1em] text-muted uppercase">
                          GESTURE PREVIEW
                        </p>
                        <div
                          role="group"
                          aria-label="操作方向のプレビュー切替"
                          className="inline-flex rounded-lg border border-hairline bg-surface-1 p-1"
                        >
                          {activeScene.variants.map((variant) => {
                            const selected = variant.id === activeVariant.id;
                            return (
                              <button
                                key={variant.id}
                                type="button"
                                aria-pressed={selected}
                                onClick={() =>
                                  handleVariantChange(activeScene.id, variant.id)
                                }
                                className={cn(
                                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold',
                                  selected
                                    ? 'bg-felt text-ink shadow-xs ring-1 ring-[#2E6F54]'
                                    : 'text-muted hover:text-ink',
                                )}
                              >
                                {variant.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>

            <div className="mt-8 border-t border-hairline pt-5">
              <a
                href={activeScene.ctaHref}
                className="group inline-flex items-center gap-1.5 text-sm font-semibold text-gold transition-colors hover:text-[#E6C15D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold rounded-xs"
              >
                <span>{activeScene.ctaLabel}</span>
                <ArrowUpRight
                  className="h-4 w-4 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  strokeWidth={2}
                />
              </a>
            </div>
          </div>

          {/* Right column: Precision felt stage & single hardware phone */}
          <div className="hp-felt-grain relative flex flex-col items-center justify-center bg-[#0B1D15] px-6 py-10 sm:px-10 sm:py-14 lg:col-span-6">
            {/* Subtle radial baize illumination */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_45%,rgba(15,61,43,0.72),transparent_72%)]"
            />

            {/* Architectural corner registration marks */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-5 top-5 h-3 w-3 border-l border-t border-hairline"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-5 top-5 h-3 w-3 border-r border-t border-hairline"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-5 left-5 h-3 w-3 border-b border-l border-hairline"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-5 right-5 h-3 w-3 border-b border-r border-hairline"
            />

            <div className="relative z-10 w-full max-w-[276px] sm:max-w-[292px]">
              <DeviceFrame>
                <AnimatePresence mode="wait" initial={false}>
                  <motion.img
                    key={`${activeScene.id}-${activeVariant.id}`}
                    src={activeVariant.image}
                    alt={activeVariant.alt}
                    width={540}
                    height={1169}
                    loading="eager"
                    decoding="async"
                    initial={
                      reduceMotion ? false : { opacity: 0, y: 10, scale: 0.99 }
                    }
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={
                      reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, y: -8, scale: 0.99 }
                    }
                    transition={{ duration: 0.28, ease: KOWALSKI_EASE }}
                    className="h-full w-full object-cover"
                  />
                </AnimatePresence>
              </DeviceFrame>
            </div>

            <div className="relative z-10 mt-6 flex items-center gap-3 font-mono text-[11px] tracking-[0.12em] text-muted">
              <span className="hp-tabular text-gold">{activeScene.index}/04</span>
              <span aria-hidden="true" className="text-hairline">|</span>
              <span>{activeVariant.captureCode}</span>
            </div>

            {/* Preload inactive small WebPs cleanly so tab switching has zero flash */}
            <div aria-hidden="true" className="hidden">
              {STAGE_SCENES.flatMap((s) => s.variants).map((v) => (
                <img key={v.image} src={v.image} alt="" loading="eager" />
              ))}
            </div>
          </div>
        </Tabs>
      </div>
    </section>
  );
}
