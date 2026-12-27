export interface StageVariant {
  id: string;
  label: string;
  image: string;
  alt: string;
  captureCode: string;
}

export interface StageScene {
  id: string;
  index: string;
  title: string;
  shortDesc: string;
  headline: string;
  description: string;
  bullets: string[];
  ctaLabel: string;
  ctaHref: string;
  variants: StageVariant[];
}

export const CHIP_DENOMINATIONS = [
  { value: 5, label: '5', bg: '#C9332B', ring: '#F4B4B0', text: '#FFFFFF' },
  { value: 25, label: '25', bg: '#1E7E4E', ring: '#9FE0BE', text: '#FFFFFF' },
  { value: 100, label: '100', bg: '#1F2328', ring: '#A8B3BE', text: '#F2F0E8' },
  { value: 500, label: '500', bg: '#6E359B', ring: '#D4B0F0', text: '#FFFFFF' },
  { value: 1000, label: '1K', bg: '#E0A82E', ring: '#FFF0C2', text: '#091510' },
] as const;

export const STAGE_SCENES: StageScene[] = [
  {
    id: 'shift-lever',
    index: '01',
    title: 'シフトレバー操作',
    shortDesc: '上へ滑らせてレイズ、左でフォールド',
    headline: 'ボタン連打ではなく、手元のチップを直接滑らせる。',
    description:
      '手元の3Dクレイチップを長押しするとシフトレバーが起動。上へ押し上げればBB刻みでレイズ・オールイン、左へ滑らせればフォールド確認まで指一本で完結します。',
    bullets: [
      '上方向ドラッグで額面ごとの3Dチップ塔がリアルタイムに増減',
      '左方向ドラッグ＋スライム演出で誤フォールドを防止',
      'Web Audio の衝突音＋80ms ヒットストップで物理的な手応えを再現',
    ],
    ctaLabel: '4人デモ卓でスワイプを試す',
    ctaHref: './app/?mode=demo',
    variants: [
      {
        id: 'raise',
        label: '上へ：レイズ / オールイン',
        image: './images/hp-glide.webp',
        alt: '手元の3Dクレイチップを上に長押しスライドしてレイズ額を調整しているChip Glideの実画面',
        captureCode: 'SCENE 01A · SHIFT LEVER RAISE',
      },
      {
        id: 'fold',
        label: '左へ：フォールド確認',
        image: './images/hp-fold.webp',
        alt: '手元の3Dチップを左へ滑らせてフォールド確認状態になっているChip Glideの実画面',
        captureCode: 'SCENE 01B · SHIFT LEVER FOLD',
      },
    ],
  },
  {
    id: 'side-pots',
    index: '02',
    title: 'サイドポット自動分割',
    shortDesc: 'マルチウェイ・オールインも迷わない',
    headline: '3人以上のオールインでも、ポット分割と配分は全自動。',
    description:
      'ショートスタックが絡む複雑なオールインでも、メインポットとサイドポット1〜3を厳密に自動計算。単独参加の余剰チップは自動で返却・確定されます。',
    bullets: [
      'ポットごとの対象プレイヤーだけを提示し、勝者タップで即配分',
      'チョップ（引き分け）時の端数チップはディーラー左隣ルールで厳密処理',
      '全アクションを通じて卓全体の総チップ保存則を検証',
    ],
    ctaLabel: '4人デモ卓で卓を回す',
    ctaHref: './app/?mode=demo',
    variants: [
      {
        id: 'showdown',
        label: 'マルチウェイ・ショーダウン',
        image: './images/hp-showdown.webp',
        alt: 'メインポットとサイドポット1から3まで自動分割され勝者を選択するショーダウン画面',
        captureCode: 'SCENE 02 · MULTI-WAY SIDE POTS',
      },
    ],
  },
  {
    id: 'host-control',
    index: '03',
    title: '試合中SB/BB・Undo',
    shortDesc: '現場の「ちょっと待って」に即対応',
    headline: 'ブラインド変更、1手戻す、途中参加を卓を止めずに実行。',
    description:
      'ホームゲームで必ず起きる「今の手をやり直したい」「そろそろブラインドを上げたい」「途中から1人加えたい」をホスト管理メニューから安全に操作できます。',
    bullets: [
      'SB/BB を「次のハンド予約」または「即時反映」で試合中に変更',
      '1手戻す（Undo）とハンド中止は3Dチップの塔まで完全に巻き戻し同期',
      '途中参加・離席・リバイもすべてチップ総量チェック付きで処理',
    ],
    ctaLabel: 'ホスト卓を作成してみる',
    ctaHref: './app/?tab=host',
    variants: [
      {
        id: 'drawer',
        label: 'ホスト管理メニュー',
        image: './images/hp-drawer.webp',
        alt: '試合中のSB/BB予約変更や1手戻す操作を行えるホスト管理ドロワーの実画面',
        captureCode: 'SCENE 03 · HOST CONTROL DRAWER',
      },
    ],
  },
  {
    id: 'settlement',
    index: '04',
    title: '最小送金精算',
    shortDesc: '総チップ一致検証と最小送金ルート',
    headline: 'ゲーム終了ボタンを押した瞬間に、全員の精算が終わる。',
    description:
      'バイイン＋リバイ合計と最終スタックの総和を自動検算し、「総チップ一致 ✓」を確認した上で、誰が誰にいくら渡せば最小回数で終わるかを算出します。',
    bullets: [
      'プレイヤー別の初期額・リバイ・最終スタック・純損益を等幅数字で一覧化',
      '支払い回数を最小化する送金ルートを自動計算し、割り勘計算をゼロに',
      '精算表をそのまま共有し、すぐ次の卓へ移行可能',
    ],
    ctaLabel: '4人デモ卓で精算まで体験',
    ctaHref: './app/?mode=demo',
    variants: [
      {
        id: 'settlement-view',
        label: '最終精算レポート',
        image: './images/hp-settlement.webp',
        alt: '総チップ一致確認と各プレイヤーの収支および最小送金ルートが表示された精算画面',
        captureCode: 'SCENE 04 · VERIFIED SETTLEMENT',
      },
    ],
  },
];

export interface ArchitectureFeature {
  id: string;
  spec: string;
  title: string;
  body: string;
  icon: 'cpu' | 'shield' | 'radio' | 'smartphone';
}

export const ARCHITECTURE_FEATURES: ArchitectureFeature[] = [
  {
    id: 'wasm-3d',
    spec: '3.4 KB C/WASM · 0% IDLE GPU',
    title: '1ドローコール3D物理と静止時GPU停止',
    body: '最大256枚の3Dクレイチップを単一の InstancedMesh と3.4KBのC/WASM剛体演算で制御。チップが静止したフレームで描画ループを完全停止し、長時間のホームゲームでも発熱と電池消費を抑えます。',
    icon: 'cpu',
  },
  {
    id: 'pure-engine',
    spec: 'PURE REDUCER · 1,500-STEP FUZZ',
    title: 'チップが1枚も増減しない決定論エンジン',
    body: 'NLHEの進行・サイドポット・Undo・途中参加・SB/BB変更をすべて副作用ゼロの純粋リデューサに集約。1,500ステップのランダム対局ファズテストで総チップ保存則と状態不変条件を検証しています。',
    icon: 'shield',
  },
  {
    id: 'serverless-p2p',
    spec: '9-BYTE BINARY · SONIC CHIME',
    title: 'サーバーレスP2P同期と音波ペアリング',
    body: '卓の合流は4桁ルームコードに加えて、端末同士が聞き取る音波チャイム（FSK）でも実行可能。操作は9バイトの軽量バイナリでWebRTC直結同期され、プレイヤー名や戦績を外部サーバーへ保存しません。',
    icon: 'radio',
  },
  {
    id: 'safari-resilient',
    spec: 'WAKE LOCK · LOCAL SNAPSHOT',
    title: 'iPhone Safari 平置き運用に耐える設計',
    body: 'Screen Wake Lock API によるスリープ抑止と、ホスト状態のローカル自動保存・復帰スナップショットを内蔵。通知確認でアプリを切り替えても、卓のスタックと履歴を失わずに再開できます。',
    icon: 'smartphone',
  },
];

export const FLOW_STEPS = [
  {
    step: '01',
    title: '卓を開く',
    body: 'ホストがブラウザで初期スタックとSB/BBを決めて卓を作成。アカウント登録もアプリインストールも不要です。',
  },
  {
    step: '02',
    title: '音波・コードで着席',
    body: '参加者は同じURLを開き、音波チャイムか4桁コードで即着席。人数が揃えばディーラーボタンを配って開始します。',
  },
  {
    step: '03',
    title: '滑らせて、精算まで',
    body: 'トランプを配り、チップはスマホを長押しスライドするだけ。終わったら「ゲーム終了」で最小送金ルートを自動計算します。',
  },
] as const;

export const FAQ_ITEMS = [
  {
    id: 'faq-install',
    question: 'アカウント登録やアプリインストールは必要ですか？',
    answer:
      'どちらも不要です。ブラウザからそのまま開いてすぐ遊べます。ホーム画面に追加すればフルスクリーンでも使えます。',
  },
  {
    id: 'faq-cards',
    question: 'トランプは必要ですか？',
    answer:
      'はい。Chip Glideはリアルなトランプで遊ぶホームゲーム向けの3Dチップ専用アプリです。手札やボードの情報は入力不要で、チップのやり取りとポット計算だけを担います。',
  },
  {
    id: 'faq-blinds',
    question: '試合の途中でSBやBBを変更したり、途中参加やリバイはできますか？',
    answer:
      'できます。卓の管理メニューからSBとBBを次のハンド予約または即時反映で変更でき、途中参加・離席・リバイもすべてチップ保存則を保ったまま処理されます。',
  },
  {
    id: 'faq-undo',
    question: '誤操作してしまった場合、1手戻せますか？',
    answer:
      'ホスト端末の管理メニューまたはショーダウン画面から、1手戻す操作およびハンド中止によるチップ返却がいつでも可能です。',
  },
  {
    id: 'faq-safari',
    question: 'iPhoneのSafariで画面が消えたり裏回りしたりしても大丈夫ですか？',
    answer:
      'Screen Wake Lock APIによるスリープ抑止と、ホスト状態のローカル自動保存およびスナップショット復元により、ブラウザ復帰時も卓の状態を維持できます。',
  },
  {
    id: 'faq-privacy',
    question: 'プレイヤー名やゲーム履歴は外部サーバーに保存されますか？',
    answer:
      '保存されません。ゲーム進行は端末間P2Pで完結し、個人情報やプレイヤー名・ルームコードを外部送信しない設計です。',
  },
] as const;
