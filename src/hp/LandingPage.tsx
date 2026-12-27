import {
  ArrowRight,
  ArrowUpRight,
  Cpu,
  Menu,
  Play,
  Radio,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {
  MotionConfig,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import { useRef, useState } from 'react';
import { BrandMark } from './components/BrandMark';
import { DeviceFrame } from './components/DeviceFrame';
import { LiveStage } from './components/LiveStage';
import { StatementBand } from './components/StatementBand';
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
import {
  ARCHITECTURE_FEATURES,
  type ArchitectureFeature,
  CHIP_DENOMINATIONS,
  FAQ_ITEMS,
  FLOW_STEPS,
} from './data/content';

const KOWALSKI_EASE = [0.22, 1, 0.36, 1] as const;

const NAV_LINKS = [
  { href: '#experience', label: '実機体験' },
  { href: '#architecture', label: '設計仕様' },
  { href: '#flow', label: '遊び方' },
  { href: '#faq', label: 'FAQ' },
] as const;

function FeatureIcon({ kind }: { kind: ArchitectureFeature['icon'] }) {
  const props = { className: 'h-4 w-4 text-gold', strokeWidth: 1.75 };
  switch (kind) {
    case 'cpu':
      return <Cpu {...props} />;
    case 'shield':
      return <ShieldCheck {...props} />;
    case 'radio':
      return <Radio {...props} />;
    case 'smartphone':
      return <Smartphone {...props} />;
  }
}

function HeroVisual() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: stageRef,
    offset: ['start start', 'end start'],
  });

  const frontY = useTransform(scrollYProgress, [0, 1], [0, -24]);
  const backY = useTransform(scrollYProgress, [0, 1], [0, 26]);

  return (
    <div
      ref={stageRef}
      className="relative mx-auto flex w-full max-w-[440px] items-center justify-center pt-4 lg:pt-0"
    >
      {/* Recessed secondary device (desktop / tablet only) for physical depth */}
      <motion.div
        aria-hidden="true"
        style={{ y: reduceMotion ? 0 : backY }}
        initial={reduceMotion ? false : { opacity: 0, x: 18, rotate: 5 }}
        animate={{ opacity: 0.84, x: 0, rotate: 4 }}
        transition={{ duration: 0.65, delay: 0.16, ease: KOWALSKI_EASE }}
        className="pointer-events-none absolute -right-2 top-12 hidden w-[238px] sm:block lg:-right-4 xl:-right-6"
      >
        <DeviceFrame elevated={false}>
          <img
            src="./images/hp-settlement.webp"
            alt=""
            width={540}
            height={1169}
            loading="eager"
            decoding="async"
            className="h-full w-full object-cover brightness-90"
          />
        </DeviceFrame>
      </motion.div>

      {/* Primary foreground hardware phone */}
      <motion.div
        style={{ y: reduceMotion ? 0 : frontY }}
        initial={reduceMotion ? false : { opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, delay: 0.08, ease: KOWALSKI_EASE }}
        className="relative z-10 w-full max-w-[268px] sm:-translate-x-10 sm:max-w-[286px]"
      >
        <DeviceFrame elevated>
          <img
            src="./images/hp-glide.webp"
            alt="Chip Glideの3Dポーカーテーブル画面。手元のクレイチップを上に滑らせてレイズ額を調整している様子"
            width={540}
            height={1169}
            loading="eager"
            decoding="async"
            className="h-full w-full object-cover"
          />
        </DeviceFrame>
      </motion.div>
    </div>
  );
}

export function LandingPage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-surface-0 text-ink">
        {/* Skip link for keyboard navigation */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-gold focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#08120D]"
        >
          本文へスキップ
        </a>

        {/* Minimal Sticky Navigation */}
        <header className="sticky top-0 z-40 border-b border-hairline bg-surface-0/88 backdrop-blur-md">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-8">
            <a
              href="#top"
              className="flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold rounded-md"
            >
              <BrandMark />
              <span className="font-display text-[15px] font-semibold tracking-[0.14em] text-ink">
                CHIP GLIDE
              </span>
            </a>

            <nav aria-label="メインナビゲーション" className="hidden items-center gap-7 md:flex">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="text-sm font-medium text-muted transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold rounded-xs"
                >
                  {link.label}
                </a>
              ))}
            </nav>

            <div className="flex items-center gap-2.5">
              <LinkButton href="./app/" variant="primary" size="sm" className="hidden sm:inline-flex">
                <span>卓を開く</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} />
              </LinkButton>

              {/* Mobile Radix Sheet trigger */}
              <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
                <SheetTrigger asChild>
                  <button
                    type="button"
                    aria-label="メニューを開く"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-hairline bg-surface-1 text-ink transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold md:hidden cursor-pointer"
                  >
                    <Menu className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </SheetTrigger>
                <SheetContent>
                  <SheetTitle className="sr-only">ナビゲーションメニュー</SheetTitle>
                  <SheetDescription className="sr-only">
                    Chip Glide の各セクションとアプリ起動へのリンク
                  </SheetDescription>

                  <nav className="mt-6 flex flex-col divide-y divide-hairline">
                    {NAV_LINKS.map((link) => (
                      <SheetClose key={link.href} asChild>
                        <a
                          href={link.href}
                          className="py-4 text-base font-medium text-ink transition-colors hover:text-gold"
                        >
                          {link.label}
                        </a>
                      </SheetClose>
                    ))}
                  </nav>

                  <div className="mt-auto space-y-3 border-t border-hairline pt-6">
                    <LinkButton href="./app/?mode=demo" variant="primary" size="md" className="w-full">
                      <Play className="h-4 w-4 fill-current" />
                      <span>4人デモ卓を触る</span>
                    </LinkButton>
                    <LinkButton href="./app/?tab=host" variant="secondary" size="md" className="w-full">
                      <span>ホスト卓を作る</span>
                      <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
                    </LinkButton>
                  </div>
                </SheetContent>
              </Sheet>
            </div>
          </div>
        </header>

        <main id="main-content">
          {/* Editorial Asymmetric Hero */}
          <section
            id="top"
            className="hp-hero-backdrop hp-felt-grain relative overflow-hidden"
          >
            <div className="relative z-10 mx-auto max-w-6xl px-5 pb-20 pt-14 sm:px-8 sm:pb-28 sm:pt-20 lg:py-24">
              <div className="grid items-center gap-14 lg:grid-cols-12 lg:gap-10">
                {/* Left editorial copy */}
                <motion.div
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.48, ease: KOWALSKI_EASE }}
                  className="lg:col-span-7"
                >
                  <p className="font-mono text-xs font-medium tracking-[0.16em] text-gold uppercase">
                    SERVERLESS 3D POKER CHIPS · WEB APP
                  </p>

                  <h1 className="hp-jp-display mt-5 text-[2.45rem] font-bold leading-[1.12] tracking-[-0.03em] text-ink sm:text-[3.4rem] lg:text-[3.85rem]">
                    物理チップを、
                    <br />
                    手のひらに。
                  </h1>

                  <p className="mt-6 max-w-[33rem] text-[15px] leading-[1.85] text-muted sm:text-base">
                    スマホをテーブルに平置きするだけ。手元の3Dクレイチップを滑らせてレイズ・オールイン、サイドポット自動分割から試合中のSB/BB変更、最終精算までブラウザひとつで完結します。
                  </p>

                  <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <LinkButton href="./app/?mode=demo" variant="primary" size="lg">
                      <Play className="h-4 w-4 fill-current" />
                      <span>4人デモ卓を今すぐ触る</span>
                    </LinkButton>
                    <LinkButton href="./app/?tab=host" variant="secondary" size="lg">
                      <span>ホストとして卓を作る</span>
                      <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                    </LinkButton>
                  </div>

                  {/* Factual hairline spec ledger */}
                  <dl className="mt-11 grid grid-cols-3 gap-4 border-t border-hairline pt-6 sm:gap-8">
                    <div>
                      <dt className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
                        PRICE
                      </dt>
                      <dd className="hp-tabular mt-1.5 font-display text-xl font-semibold text-ink sm:text-2xl">
                        ¥0
                      </dd>
                      <dd className="mt-0.5 text-xs text-muted">登録不要・無料</dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
                        PHYSICS
                      </dt>
                      <dd className="hp-tabular mt-1.5 font-display text-xl font-semibold text-ink sm:text-2xl">
                        3.4 KB
                      </dd>
                      <dd className="mt-0.5 text-xs text-muted">C/WASM 剛体</dd>
                    </div>
                    <div>
                      <dt className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
                        NETWORK
                      </dt>
                      <dd className="hp-tabular mt-1.5 font-display text-xl font-semibold text-ink sm:text-2xl">
                        P2P
                      </dd>
                      <dd className="mt-0.5 text-xs text-muted">端末直結同期</dd>
                    </div>
                  </dl>

                  {/* Authentic color-blind-safe 5-chip denomination line from DESIGN.md */}
                  <div className="mt-8 flex flex-wrap items-center gap-3">
                    <span className="font-mono text-[11px] tracking-[0.12em] text-muted uppercase">
                      CLAY DENOMINATIONS
                    </span>
                    <div className="flex items-center gap-2" aria-label="3Dクレイチップの5額面（5, 25, 100, 500, 1000）">
                      {CHIP_DENOMINATIONS.map((chip) => (
                        <span
                          key={chip.value}
                          style={{
                            backgroundColor: chip.bg,
                            color: chip.text,
                            boxShadow: `inset 0 0 0 2px ${chip.bg}, inset 0 0 0 3.5px ${chip.ring}66`,
                          }}
                          className="hp-tabular inline-flex h-8 w-8 items-center justify-center rounded-full font-mono text-[10px] font-bold ring-1 ring-black/50"
                        >
                          {chip.label}
                        </span>
                      ))}
                    </div>
                  </div>
                </motion.div>

                {/* Right dual-phone hardware composition */}
                <div className="lg:col-span-5">
                  <HeroVisual />
                </div>
              </div>
            </div>
          </section>

          {/* Interactive 4-Scene Live Product Stage (Radix Tabs + Motion layoutId) */}
          <LiveStage />

          {/* Full-Bleed Classic Green Felt Statement */}
          <StatementBand />

          {/* Architectural 2x2 Hairline Engineering Matrix */}
          <section
            id="architecture"
            aria-labelledby="architecture-heading"
            className="border-t border-hairline bg-surface-0"
          >
            <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
              <div className="max-w-2xl">
                <p className="font-mono text-xs font-medium tracking-[0.16em] text-gold uppercase">
                  ENGINEERING ARCHITECTURE
                </p>
                <h2
                  id="architecture-heading"
                  className="hp-jp-display mt-3 text-2xl font-bold tracking-[-0.025em] text-ink sm:text-4xl"
                >
                  ホームゲームの現場で壊れないための設計。
                </h2>
              </div>

              <div className="mt-12 grid grid-cols-1 border-l border-t border-hairline md:grid-cols-2">
                {ARCHITECTURE_FEATURES.map((feature) => (
                  <article
                    key={feature.id}
                    className="border-b border-r border-hairline bg-surface-0 p-7 transition-colors duration-200 hover:bg-surface-1/60 sm:p-9"
                  >
                    <div className="flex items-center justify-between gap-4">
                      <span className="hp-tabular font-mono text-[11px] font-medium tracking-[0.12em] text-muted">
                        {feature.spec}
                      </span>
                      <span className="flex h-8 w-8 items-center justify-center rounded-md border border-hairline bg-surface-1">
                        <FeatureIcon kind={feature.icon} />
                      </span>
                    </div>

                    <h3 className="hp-jp-display mt-6 text-lg font-bold tracking-[-0.015em] text-ink sm:text-xl">
                      {feature.title}
                    </h3>
                    <p className="mt-3 text-sm leading-[1.85] text-muted">
                      {feature.body}
                    </p>
                  </article>
                ))}
              </div>
            </div>
          </section>

          {/* 3-Step Horizontal Flow */}
          <section
            id="flow"
            aria-labelledby="flow-heading"
            className="border-t border-hairline bg-surface-1/40"
          >
            <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
              <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div>
                  <p className="font-mono text-xs font-medium tracking-[0.16em] text-gold uppercase">
                    HOW TO PLAY
                  </p>
                  <h2
                    id="flow-heading"
                    className="hp-jp-display mt-3 text-2xl font-bold tracking-[-0.025em] text-ink sm:text-4xl"
                  >
                    3ステップで、すぐ1ハンド目が始まる。
                  </h2>
                </div>
                <LinkButton href="./app/?tab=host" variant="secondary" size="sm">
                  <span>ホスト画面を開く</span>
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                </LinkButton>
              </div>

              <ol className="mt-12 grid grid-cols-1 divide-y divide-hairline border-y border-hairline md:grid-cols-3 md:divide-x md:divide-y-0">
                {FLOW_STEPS.map((item) => (
                  <li key={item.step} className="py-8 md:px-8 md:first:pl-0 md:last:pr-0">
                    <span className="hp-tabular font-mono text-xs font-semibold tracking-[0.16em] text-gold">
                      STEP {item.step}
                    </span>
                    <h3 className="hp-jp-display mt-3 text-xl font-bold tracking-[-0.02em] text-ink">
                      {item.title}
                    </h3>
                    <p className="mt-3 text-sm leading-[1.85] text-muted">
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
            className="border-t border-hairline bg-surface-0"
          >
            <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
              <div className="grid gap-12 lg:grid-cols-12">
                <div className="lg:col-span-4">
                  <p className="font-mono text-xs font-medium tracking-[0.16em] text-gold uppercase">
                    FAQ
                  </p>
                  <h2
                    id="faq-heading"
                    className="hp-jp-display mt-3 text-2xl font-bold tracking-[-0.025em] text-ink sm:text-3xl"
                  >
                    よくある質問
                  </h2>
                  <p className="mt-4 text-sm leading-relaxed text-muted">
                    実際のプレイ環境やプライバシー設計について、よくある疑問をまとめています。
                  </p>
                  <div className="mt-6">
                    <a
                      href="https://github.com/rikutoyamada01/chip-glide"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-gold transition-colors hover:text-[#E6C15D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold rounded-xs"
                    >
                      <span>GitHub リポジトリを見る</span>
                      <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                    </a>
                  </div>
                </div>

                <div className="border-t border-hairline lg:col-span-8">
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

          {/* Final Felt Closing CTA */}
          <section
            aria-labelledby="closing-cta-heading"
            className="border-t border-hairline bg-surface-0"
          >
            <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-24">
              <div className="hp-felt-grain relative overflow-hidden rounded-2xl border border-[#285B45] bg-felt px-6 py-12 sm:px-12 sm:py-16">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_80%_at_90%_20%,rgba(217,174,67,0.12),transparent_60%),radial-gradient(ellipse_80%_90%_at_15%_100%,rgba(6,20,14,0.65),transparent_70%)]"
                />

                <div className="relative z-10 flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
                  <div className="max-w-xl">
                    <p className="font-mono text-xs font-medium tracking-[0.16em] text-gold uppercase">
                      READY TO DEAL
                    </p>
                    <h2
                      id="closing-cta-heading"
                      className="hp-jp-display mt-3 text-2xl font-bold leading-snug tracking-[-0.025em] text-ink sm:text-3xl"
                    >
                      次のポーカーナイトに、
                      <br className="hidden sm:inline" />
                      重いチップケースはいらない。
                    </h2>
                    <p className="mt-3 text-sm leading-relaxed text-ink/80 sm:text-[15px]">
                      1人でも4人デモ卓ですぐに3Dチップのスワイプ感触を試せます。
                    </p>
                  </div>

                  <div className="flex flex-col gap-3 sm:flex-row lg:shrink-0">
                    <LinkButton href="./app/?mode=demo" variant="primary" size="lg">
                      <Play className="h-4 w-4 fill-current" />
                      <span>4人デモ卓を触る</span>
                    </LinkButton>
                    <LinkButton href="./app/?tab=host" variant="secondary" size="lg">
                      <span>ホスト卓を作る</span>
                      <ArrowUpRight className="h-4 w-4" strokeWidth={1.75} />
                    </LinkButton>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>

        {/* Minimal Honest Footer — only functional destinations */}
        <footer className="border-t border-hairline bg-surface-0">
          <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-8">
            <div className="flex items-center gap-3">
              <BrandMark className="h-6 w-6" />
              <div>
                <p className="font-display text-xs font-semibold tracking-[0.14em] text-ink">
                  CHIP GLIDE
                </p>
                <p className="text-xs text-muted">
                  物理チップ不要の3DポーカーチップWebアプリ
                </p>
              </div>
            </div>

            <nav aria-label="フッターリンク" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted">
              <a href="./app/" className="transition-colors hover:text-ink">
                アプリを開く
              </a>
              <a href="./app/?mode=demo" className="transition-colors hover:text-ink">
                4人デモ卓
              </a>
              <a href="./app/?tab=host" className="transition-colors hover:text-ink">
                ホスト卓を作る
              </a>
              <a
                href="https://github.com/rikutoyamada01/chip-glide"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 transition-colors hover:text-ink"
              >
                <span>GitHub</span>
                <ArrowUpRight className="h-3 w-3" strokeWidth={1.75} />
              </a>
            </nav>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
