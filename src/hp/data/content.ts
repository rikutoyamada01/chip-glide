export interface StageVariant {
  id: string;
  label: string;
  image: string;
  alt: string;
  caption: string;
}

export interface StageScene {
  id: string;
  title: string;
  summary: string;
  headline: string;
  description: string;
  points: string[];
  ctaLabel: string;
  ctaHref: string;
  variants: StageVariant[];
}

export const STAGE_SCENES: StageScene[] = [
  {
    id: 'glide',
    title: '指で滑らせる操作',
    summary: '上へ滑らせてレイズ、左でフォールド',
    headline: '数字を打つ代わりに、手元のチップを直接滑らせる。',
    description:
      'テーブルにスマホを平置きしたまま、手元のチップを長押しして上へ動かせばレイズやオールイン、左へ動かせばフォールド。ボタン連打ではなく、チップを出す感覚で遊べます。',
    points: [
      '上に滑らせる量に合わせて、場に出るチップの束がそのまま増減する',
      '左に滑らせたときだけフォールド確認が出て、うっかり降りを防げる',
      'チップが重なる音と手応えで、画面を見続けなくても操作が分かる',
    ],
    ctaLabel: '4人デモ卓で操作を試す',
    ctaHref: './app/?mode=demo',
    variants: [
      {
        id: 'raise',
        label: 'レイズ・オールイン',
        image: './images/hp-glide.webp',
        alt: '手元のチップを上に滑らせてレイズ額を選んでいる実際のアプリ画面',
        caption: 'チップを上に滑らせてレイズ額を調整している画面',
      },
      {
        id: 'fold',
        label: 'フォールド',
        image: './images/hp-fold.webp',
        alt: '手元のチップを左に滑らせてフォールド確認をしている実際のアプリ画面',
        caption: '左へ滑らせてフォールド確認を出している画面',
      },
    ],
  },
  {
    id: 'side-pots',
    title: 'オールインのポット分け',
    summary: '3人以上の勝負でもメインとサイドを自動計算',
    headline: '複数人がオールインしても、計算で手が止まらない。',
    description:
      '持ち点が少ない人が絡むオールインでも、メインポットとサイドポットを自動で分けます。ショーダウンでは各ポットの勝者をタップするだけで、そのまま次のハンドへ進めます。',
    points: [
      'メインポットからサイドポットまで、権利のある人だけを並べて表示',
      '引き分けで割り切れない端数チップもルールどおりに配分',
      '勝者が1人だけの余剰チップは自動で返却される',
    ],
    ctaLabel: '4人デモ卓で対局を回す',
    ctaHref: './app/?mode=demo',
    variants: [
      {
        id: 'showdown',
        label: 'ショーダウン画面',
        image: './images/hp-showdown.webp',
        alt: 'メインポットと複数のサイドポットが自動で分かれ勝者を選べる画面',
        caption: 'メインポットとサイドポットが自動分割されたショーダウン画面',
      },
    ],
  },
  {
    id: 'host-control',
    title: '試合中の変更とやり直し',
    summary: 'ブラインド変更、1手戻す、途中参加やリバイ',
    headline: '「今の1手をやり直したい」「ブラインドを上げたい」にその場で対応。',
    description:
      '友達とのゲームでよく起きる誤操作や途中合流も、ホストの管理メニューから卓を解散せずに処理できます。ブラインド変更は次のハンド予約も即時反映も選べます。',
    points: [
      '「1手戻す」で直前のベットやフォールドを盤面ごと巻き戻せる',
      '試合の途中でブラインド（SB/BB）を予約変更・即時変更できる',
      '途中参加・離席・リバイもチップ合計を崩さずに反映',
    ],
    ctaLabel: 'ホストとして卓を作る',
    ctaHref: './app/?tab=host',
    variants: [
      {
        id: 'drawer',
        label: '管理メニュー',
        image: './images/hp-drawer.webp',
        alt: '試合中のブラインド変更や1手戻す操作ができる管理メニュー画面',
        caption: '1手戻すやブラインド変更をまとめた管理メニュー画面',
      },
    ],
  },
  {
    id: 'settlement',
    title: '終わったらすぐ精算',
    summary: 'チップ合計の検算と、最小回数のやり取り表',
    headline: 'ゲーム終了を押した瞬間に、誰が誰にいくら渡すかが決まる。',
    description:
      '最初に入れたチップとリバイ分を含めて合計が一致しているかを自動で確かめ、全員の増減と「最小何回で精算が終わるか」のルートを一覧で出します。',
    points: [
      '全員の増減と、卓全体のチップ総数が一致しているかを自動で確認',
      '誰から誰へいくら渡せば最短で終わるかを自動で整理',
      '結果をそのまま共有して、すぐ次のゲームを始められる',
    ],
    ctaLabel: '4人デモ卓で精算まで試す',
    ctaHref: './app/?mode=demo',
    variants: [
      {
        id: 'settlement-view',
        label: '最終精算画面',
        image: './images/hp-settlement.webp',
        alt: '総チップ一致の確認と各プレイヤーの収支および精算ルートが表示された画面',
        caption: '総チップ一致の確認と精算ルートが出た終了画面',
      },
    ],
  },
];

export interface PlayerBenefit {
  id: string;
  title: string;
  body: string;
}

export const PLAYER_BENEFITS: PlayerBenefit[] = [
  {
    id: 'battery-and-screen',
    title: 'テーブルに置きっぱなしでも、画面が消えにくく電池が減りにくい',
    body: 'チップが動いていない間は描画を止めて省電力で動き、プレイ中はスマホの画面が自動で暗くなりにくい設計です。長時間のホームゲームでも充電を気にせず遊べます。',
  },
  {
    id: 'chip-conservation',
    title: '1手戻しても途中参加しても、チップの合計が1枚も狂わない',
    body: 'ベット、やり直し、ハンド中止、リバイのたびに卓全体のチップ総数をチェックします。最後になって「計算が合わない」とやり直す手間がありません。',
  },
  {
    id: 'instant-join',
    title: '登録なし、その場の音か4桁の番号ですぐ集まれる',
    body: 'アカウント作成もアプリのインストールも不要です。ホストがブラウザで卓を作ったら、同じテーブルにいる友達は音か4桁の番号ですぐ着席できます。',
  },
  {
    id: 'private-and-resilient',
    title: '名前も勝敗も外に残らず、別アプリを開いても戻れる',
    body: '卓の進行はその場のスマホ同士だけで完結するため、名前や記録が外部に残ることはありません。通知を見て別の画面に切り替えても、元の卓へ戻って続けられます。',
  },
];

export const HOW_TO_PLAY_STEPS = [
  {
    step: '1',
    title: 'ホストが卓を作る',
    body: 'トランプを1組用意したら、ホストがブラウザで初期チップとブラインドを決めて卓を開きます。',
  },
  {
    step: '2',
    title: '友達が音か番号で着席する',
    body: '参加者は同じページを開き、近くのスマホが鳴らす音か4桁の番号で合流します。',
  },
  {
    step: '3',
    title: 'チップを滑らせて、終わったら精算する',
    body: 'カードは手元で配り、賭けとポット計算だけをスマホに任せます。終わりに精算表が自動で出ます。',
  },
] as const;

export const FAQ_ITEMS = [
  {
    id: 'faq-install',
    question: 'アカウント登録やアプリインストールは必要ですか？',
    answer:
      'どちらも不要です。ブラウザからそのまま開いて無料で遊べます。ホーム画面に追加すると全画面で使いやすくなります。',
  },
  {
    id: 'faq-cards',
    question: 'トランプは必要ですか？',
    answer:
      'はい。手元のリアルなトランプで遊ぶためのチップ専用アプリです。手札や場のカードを入力する必要はなく、チップのやり取りとポット計算だけを担います。',
  },
  {
    id: 'faq-blinds',
    question: '試合の途中でブラインドを変えたり、途中参加やリバイはできますか？',
    answer:
      'できます。ホストの管理メニューから次のハンド予約または即時反映でブラインドを変更でき、途中参加・離席・リバイもチップ合計を保ったまま反映されます。',
  },
  {
    id: 'faq-undo',
    question: '間違えて操作してしまったとき、1手戻せますか？',
    answer:
      'ホスト端末の管理メニューやショーダウン画面から、いつでも「1手戻す」やハンド中止によるチップ返却ができます。',
  },
  {
    id: 'faq-safari',
    question: 'スマホの画面が消えたり、途中で別アプリを開いたりしても大丈夫ですか？',
    answer:
      'プレイ中は画面が消えにくい仕組みと自動保存を備えています。通知確認などで一瞬別の画面へ移っても、元の卓の状態を保ったまま再開できます。',
  },
  {
    id: 'faq-privacy',
    question: 'プレイヤー名やゲームの記録はどこかに保存されますか？',
    answer:
      '外部のサーバーには保存されません。遊んでいる人たちの端末同士で直接やり取りするため、ニックネームや勝敗の記録が外に残らない設計です。',
  },
] as const;
