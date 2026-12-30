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
    glide: 'raise',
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
      id="screens"
      aria-labelledby="screens-heading"
      className="border-t border-border bg-bg"
    >
      <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
        <div className="max-w-2xl">
          <h2
            id="screens-heading"
            className="hp-jp-display text-2xl font-bold tracking-[-0.025em] text-ink sm:text-[2.1rem]"
          >
            ベットから精算まで、実際の画面
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-secondary">
            4つの場面を切り替えて、卓の上での動きと計算の流れを確認できます。
          </p>
        </div>

        <Tabs
          value={activeSceneId}
          onValueChange={setActiveSceneId}
          className="hp-card-subtle mt-10 grid rounded-lg border border-border bg-surface lg:grid-cols-12"
        >
          {/* Left column: Radix Tabs + plain-language explanation */}
          <div className="flex flex-col justify-between border-b border-border p-5 sm:p-8 lg:col-span-6 lg:border-b-0 lg:border-r">
            <div>
              <TabsList
                aria-label="実際の画面を切り替え"
                className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-1"
              >
                {STAGE_SCENES.map((scene) => {
                  const isActive = scene.id === activeSceneId;
                  return (
                    <TabsTrigger
                      key={scene.id}
                      value={scene.id}
                      className={cn(
                        'px-4 py-3 text-left',
                        isActive ? 'text-ink' : 'text-ink-secondary hover:text-ink',
                      )}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="hp-stage-active-tab"
                          transition={
                            reduceMotion
                              ? { duration: 0 }
                              : { type: 'spring', stiffness: 420, damping: 36 }
                          }
                          className="absolute inset-0 rounded-lg border border-accent-border bg-accent-subtle"
                        />
                      )}
                      <div className="relative z-10">
                        <div className="text-[15px] font-semibold tracking-[-0.01em]">
                          {scene.title}
                        </div>
                        <p className="mt-0.5 text-xs text-ink-secondary">
                          {scene.summary}
                        </p>
                      </div>
                    </TabsTrigger>
                  );
                })}
              </TabsList>

              <div className="mt-7 border-t border-border pt-7">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={activeScene.id}
                    initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    transition={{ duration: 0.22, ease: KOWALSKI_EASE }}
                  >
                    <h3 className="hp-jp-display text-lg font-bold tracking-[-0.015em] text-ink sm:text-xl">
                      {activeScene.headline}
                    </h3>
                    <p className="mt-3 text-sm leading-[1.8] text-ink-secondary">
                      {activeScene.description}
                    </p>

                    <ul className="mt-5 list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink marker:text-ink-muted">
                      {activeScene.points.map((point) => (
                        <li key={point}>{point}</li>
                      ))}
                    </ul>

                    {activeScene.variants.length > 1 && (
                      <div
                        role="group"
                        aria-label="操作方向の切り替え"
                        className="mt-6 inline-flex rounded-lg border border-border bg-surface-subtle p-1"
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
                                'rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                                selected
                                  ? 'bg-accent text-accent-ink'
                                  : 'text-ink-secondary hover:text-ink',
                              )}
                            >
                              {variant.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>

            <div className="mt-8 border-t border-border pt-5">
              <a
                href={activeScene.ctaHref}
                className="inline-block text-sm font-semibold text-accent underline decoration-accent-border underline-offset-4 transition-colors hover:text-accent-hover hover:decoration-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-xs"
              >
                {activeScene.ctaLabel}
              </a>
            </div>
          </div>

          {/* Right column: Clean studio stage framing the real dark-green 3D app */}
          <figure className="m-0 flex flex-col items-center justify-center rounded-b-[7px] bg-surface-subtle px-6 py-10 sm:px-10 sm:py-14 lg:col-span-6 lg:rounded-b-none lg:rounded-r-[7px]">
            <div className="w-full max-w-[274px] sm:max-w-[290px]">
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
                    initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                    transition={{ duration: 0.24, ease: KOWALSKI_EASE }}
                    className="h-full w-full object-cover"
                  />
                </AnimatePresence>
              </DeviceFrame>
            </div>

            <figcaption className="mt-6 text-center text-xs text-ink-muted">
              {activeVariant.caption}
            </figcaption>

            <div aria-hidden="true" className="hidden">
              {STAGE_SCENES.flatMap((s) => s.variants).map((v) => (
                <img key={v.image} src={v.image} alt="" loading="eager" />
              ))}
            </div>
          </figure>
        </Tabs>
      </div>
    </section>
  );
}
