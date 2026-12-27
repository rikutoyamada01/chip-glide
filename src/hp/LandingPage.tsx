import { Menu } from 'lucide-react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { DeviceFrame } from './components/DeviceFrame';
import { LiveStage } from './components/LiveStage';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from './components/ui/accordion';
import { LinkButton } from './components/ui/button';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from './components/ui/sheet';
import { FAQ_ITEMS, HOW_TO_PLAY_STEPS, PLAYER_BENEFITS } from './data/content';

const KOWALSKI_EASE = [0.22, 1, 0.36, 1] as const;

const NAV_LINKS = [
  { href: '#screens', label: '画面を見る' },
  { href: '#reasons', label: '特長' },
  { href: '#how-to-play', label: '遊び方' },
  { href: '#faq', label: 'よくある質問' },
] as const;

export function LandingPage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const reduceMotion = useReducedMotion();

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-bg text-ink">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-accent-ink"
        >
          本文へスキップ
        </a>

        {/* Clean single-row header — typographic wordmark, no cartoon icon, no arrow spam */}
        <header className="sticky top-0 z-40 border-b border-border bg-bg/92 backdrop-blur-sm">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
            <a
              href="#top"
              className="font-display text-lg font-semibold tracking-[-0.02em] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-xs"
            >
              Chip Glide
            </a>

            <nav
              aria-label="メインナビゲーション"
              className="hidden items-center gap-7 md:flex"
            >
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="text-sm text-ink-secondary transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded-xs"
                >
                  {link.label}
                </a>
              ))}
            </nav>

            <div className="flex items-center gap-2.5">
              <LinkButton
                href="./app/"
                variant="primary"
                size="sm"
                className="hidden sm:inline-flex"
              >
                卓を開く
              </LinkButton>

              <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
                <SheetTrigger asChild>
                  <button
                    type="button"
                    aria-label="メニューを開く"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border bg-surface text-ink transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring md:hidden cursor-pointer"
                  >
                    <Menu className="h-5 w-5" strokeWidth={1.75} />
                  </button>
                </SheetTrigger>
                <SheetContent>
                  <SheetTitle className="sr-only">ナビゲーションメニュー</SheetTitle>
                  <SheetDescription className="sr-only">
                    各セクションとアプリ起動へのリンク
                  </SheetDescription>

                  <nav className="mt-6 flex flex-col divide-y divide-border">
                    {NAV_LINKS.map((link) => (
                      <SheetClose key={link.href} asChild>
                        <a
                          href={link.href}
                          className="py-4 text-base font-medium text-ink transition-colors hover:text-accent"
                        >
                          {link.label}
                        </a>
                      </SheetClose>
                    ))}
                  </nav>

                  <div className="mt-auto space-y-3 border-t border-border pt-6">
                    <LinkButton
                      href="./app/?mode=demo"
                      variant="primary"
                      size="md"
                      className="w-full"
                    >
                      4人デモ卓を触ってみる
                    </LinkButton>
                    <LinkButton
                      href="./app/?tab=host"
                      variant="secondary"
                      size="md"
                      className="w-full"
                    >
                      友達と卓を作る
                    </LinkButton>
                  </div>
                </SheetContent>
              </Sheet>
            </div>
          </div>
        </header>

        <main id="main-content">
          {/* Hero: Headline + one clear sentence + actions + real 3D app capture */}
          <section id="top" className="bg-bg">
            <div className="mx-auto max-w-6xl px-5 pb-16 pt-12 sm:px-8 sm:pb-24 sm:pt-16 lg:py-20">
              <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-10">
                <motion.div
                  initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.42, ease: KOWALSKI_EASE }}
                  className="lg:col-span-7"
                >
                  <h1 className="hp-jp-display text-[1.9rem] font-bold leading-[1.2] tracking-[-0.03em] text-ink sm:text-[3.1rem] lg:text-[3.45rem]">
                    トランプさえあれば、
                    <br />
                    スマホがチップになる。
                  </h1>

                  <p className="mt-6 max-w-[34rem] text-base leading-[1.85] text-ink-secondary sm:text-[17px]">
                    重いチップケースを持ち歩かなくても、テーブルにスマホを置くだけでポーカーを始められます。手元のチップを指で滑らせてベットやオールイン、面倒なポット計算から精算まで登録不要・無料で完結します。
                  </p>

                  <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <LinkButton href="./app/?mode=demo" variant="primary" size="lg">
                      4人デモ卓を触ってみる
                    </LinkButton>
                    <LinkButton href="./app/?tab=host" variant="secondary" size="lg">
                      友達と卓を作る
                    </LinkButton>
                  </div>

                  <dl className="mt-10 grid max-w-md grid-cols-3 gap-6 border-t border-border pt-6">
                    <div>
                      <dt className="text-xs text-ink-muted">料金</dt>
                      <dd className="hp-tabular mt-1 text-base font-semibold text-ink">
                        無料
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">登録・アプリ</dt>
                      <dd className="mt-1 text-base font-semibold text-ink">
                        不要
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-ink-muted">対応人数</dt>
                      <dd className="hp-tabular mt-1 text-base font-semibold text-ink">
                        2〜9人
                      </dd>
                    </div>
                  </dl>
                </motion.div>

                {/* Real app screenshot standing out crisply against warm stone paper */}
                <motion.div
                  initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5, delay: 0.08, ease: KOWALSKI_EASE }}
                  className="flex justify-center lg:col-span-5"
                >
                  <div className="relative flex w-full max-w-[400px] items-center justify-center">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-2 top-10 hidden w-[224px] rotate-[4deg] opacity-90 sm:block"
                    >
                      <DeviceFrame elevated={false}>
                        <img
                          src="./images/hp-settlement.webp"
                          alt=""
                          width={540}
                          height={1169}
                          loading="eager"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      </DeviceFrame>
                    </div>

                    <div className="relative z-10 w-full max-w-[266px] sm:-translate-x-8 sm:max-w-[280px]">
                      <DeviceFrame elevated>
                        <img
                          src="./images/hp-glide.webp"
                          alt="手元のチップを上に滑らせてレイズ額を選んでいる Chip Glide の実画面"
                          width={540}
                          height={1169}
                          loading="eager"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      </DeviceFrame>
                    </div>
                  </div>
                </motion.div>
              </div>
            </div>
          </section>

          {/* Interactive 4-scene real app showcase */}
          <LiveStage />

          {/* Player-centric benefits (change of paper, zero icon tiles, zero jargon) */}
          <section
            id="reasons"
            aria-labelledby="reasons-heading"
            className="border-t border-border bg-surface-subtle"
          >
            <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
              <div className="max-w-2xl">
                <h2
                  id="reasons-heading"
                  className="hp-jp-display text-2xl font-bold tracking-[-0.025em] text-ink sm:text-[2.1rem]"
                >
                  家でのポーカーが途中で止まらない工夫
                </h2>
                <p className="mt-3 text-[15px] leading-relaxed text-ink-secondary">
                  テーブルを囲んで遊ぶときにつまずきやすい場面を、あらかじめ潰してあります。
                </p>
              </div>

              <div className="mt-12 grid grid-cols-1 border-t border-border md:grid-cols-2">
                {PLAYER_BENEFITS.map((benefit, index) => (
                  <article
                    key={benefit.id}
                    className={[
                      'border-b border-border py-8',
                      index % 2 === 0 ? 'md:border-r md:pr-10' : 'md:pl-10',
                    ].join(' ')}
                  >
                    <h3 className="hp-jp-display text-lg font-bold leading-snug tracking-[-0.015em] text-ink">
                      {benefit.title}
                    </h3>
                    <p className="mt-3 max-w-[54ch] text-sm leading-[1.85] text-ink-secondary">
                      {benefit.body}
                    </p>
                  </article>
                ))}
              </div>
            </div>
          </section>

          {/* 3 genuine ordered steps */}
          <section
            id="how-to-play"
            aria-labelledby="how-to-play-heading"
            className="border-t border-border bg-bg"
          >
            <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
              <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div className="max-w-xl">
                  <h2
                    id="how-to-play-heading"
                    className="hp-jp-display text-2xl font-bold tracking-[-0.025em] text-ink sm:text-[2.1rem]"
                  >
                    始め方は3つだけ
                  </h2>
                  <p className="mt-3 text-[15px] leading-relaxed text-ink-secondary">
                    準備に時間をかけず、1分後には1ハンド目を配り始められます。
                  </p>
                </div>
                <LinkButton href="./app/?tab=host" variant="secondary" size="sm">
                  ホスト画面を開く
                </LinkButton>
              </div>

              <ol className="mt-12 grid grid-cols-1 divide-y divide-border border-y border-border md:grid-cols-3 md:divide-x md:divide-y-0">
                {HOW_TO_PLAY_STEPS.map((item) => (
                  <li
                    key={item.step}
                    className="py-8 md:px-8 md:first:pl-0 md:last:pr-0"
                  >
                    <span className="hp-tabular font-display text-3xl font-semibold text-accent">
                      {item.step}
                    </span>
                    <h3 className="hp-jp-display mt-3 text-lg font-bold tracking-[-0.015em] text-ink">
                      {item.title}
                    </h3>
                    <p className="mt-2.5 text-sm leading-[1.85] text-ink-secondary">
                      {item.body}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {/* Radix Accordion FAQ */}
          <section
            id="faq"
            aria-labelledby="faq-heading"
            className="border-t border-border bg-surface-subtle"
          >
            <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
              <div className="grid gap-10 lg:grid-cols-12">
                <div className="lg:col-span-4">
                  <h2
                    id="faq-heading"
                    className="hp-jp-display text-2xl font-bold tracking-[-0.025em] text-ink sm:text-[2rem]"
                  >
                    よくある質問
                  </h2>
                  <p className="mt-3 text-sm leading-relaxed text-ink-secondary">
                    遊ぶ前に気になりやすいポイントをまとめました。
                  </p>
                </div>

                <div className="border-t border-border lg:col-span-8">
                  <Accordion type="single" collapsible defaultValue={FAQ_ITEMS[0].id}>
                    {FAQ_ITEMS.map((item) => (
                      <AccordionItem key={item.id} value={item.id}>
                        <AccordionTrigger>{item.question}</AccordionTrigger>
                        <AccordionContent>{item.answer}</AccordionContent>
                      </AccordionItem>
                    ))}
                  </Accordion>
                </div>
              </div>
            </div>
          </section>

          {/* Closing focal band — change of paper to deep casino baize felt */}
          <section
            aria-labelledby="closing-cta-heading"
            className="bg-felt-deep text-felt-ink"
          >
            <div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 py-20 sm:px-8 sm:py-24 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-xl">
                <h2
                  id="closing-cta-heading"
                  className="hp-jp-display text-2xl font-bold leading-snug tracking-[-0.025em] text-felt-ink sm:text-3xl"
                >
                  まずは1人で、チップを滑らせてみませんか。
                </h2>
                <p className="mt-3 text-[15px] leading-relaxed text-felt-ink-muted">
                  4人デモ卓なら、今この場でベットから精算までの流れをすぐ試せます。
                </p>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row lg:shrink-0">
                <LinkButton
                  href="./app/?mode=demo"
                  variant="onFeltPrimary"
                  size="lg"
                >
                  4人デモ卓を開く
                </LinkButton>
                <LinkButton
                  href="./app/?tab=host"
                  variant="onFeltSecondary"
                  size="lg"
                >
                  友達と卓を作る
                </LinkButton>
              </div>
            </div>
          </section>
        </main>

        {/* Honest minimal footer — working destinations only */}
        <footer className="border-t border-border bg-bg">
          <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-8">
            <div>
              <p className="font-display text-base font-semibold tracking-[-0.02em] text-ink">
                Chip Glide
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                トランプと遊ぶためのポーカーチップアプリ
              </p>
            </div>

            <nav
              aria-label="フッターリンク"
              className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-ink-secondary"
            >
              <a href="./app/" className="transition-colors hover:text-ink">
                アプリを開く
              </a>
              <a
                href="./app/?mode=demo"
                className="transition-colors hover:text-ink"
              >
                4人デモ卓
              </a>
              <a
                href="./app/?tab=host"
                className="transition-colors hover:text-ink"
              >
                友達と卓を作る
              </a>
              <a
                href="https://github.com/rikutoyamada01/chip-glide"
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-ink"
              >
                GitHub
              </a>
            </nav>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
