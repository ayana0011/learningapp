export type SourceKind = 'youtube' | 'live' | 'image' | 'other'

/** 字幕1行。t は元動画での秒数（不明なら undefined） */
export interface Line {
  t?: number
  end?: number
  text: string
  /** 併記されていた訳（tblfan の日本語訳など）。参考情報 */
  ja?: string
  /** 拡張でブックマークした行 */
  star?: boolean
}

export interface SyncMeta {
  /** 端末をまたいで同じものを見分ける ID */
  uid?: string
  /** 最後に変更した時刻 (ms)。同期で新しい方を残す */
  updatedAt?: number
}

export interface Source extends SyncMeta {
  id?: number
  title: string
  url?: string
  kind: SourceKind
  artist?: string
  lines: Line[]
  createdAt: number
  /** 画像から作った場合の画像（縮小した JPEG） */
  image?: Blob
  /** 画像の解説 */
  note?: ImageNote
  /** 画像の解説を Claude で作る状態（スマホで入れた画像はパソコンが作る） */
  aiStatus?: 'pending' | 'running' | 'done' | 'error'
  aiError?: string
  /** 解説を作るときのプロンプト（スマホで入れたとき、パソコンのお手伝いプログラムが使う） */
  aiPrompt?: string
}

export interface ImageNote {
  /** 画像に書かれている韓国語（書き起こし） */
  text: string
  /** 全体の日本語訳 */
  ja: string
  /** 文法・表現・背景の解説 */
  notes: string[]
}

export interface Word {
  k: string
  j: string
  p: string
  b?: string
}

/** AI が返すフレーズ（短い項目名で出力量を節約） */
export interface GeneratedItem {
  k: string
  j: string
  p: string
  t?: number
  w: Word[]
}

export interface Deck extends SyncMeta {
  id?: number
  sourceId: number
  title: string
  /** 使った行の範囲 [start, end)（lines の index） */
  range: [number, number]
  createdAt: number
}

export interface Review {
  /** 次に出す時刻 (ms) */
  due: number
  /** 間隔の段階 0=未学習 */
  stage: number
  reps: number
  lastResult?: Grade
}

export type Grade = 'again' | 'ok' | 'good'

export interface PhraseCard extends Review, SyncMeta {
  id?: number
  deckId: number
  order: number
  k: string
  j: string
  p: string
  t?: number
  w: Word[]
}

export interface StudyLog {
  id?: number
  day: string // YYYY-MM-DD
  /** どの端末の記録か（端末ごとに分けて持ち、合計して表示する） */
  device?: string
  seconds: number
  reviewed: number
  learned: number
}

/** 単語デッキに入る例文 */
export interface WordExample {
  sentence: string
  ja?: string
  deckId?: number
}

/** 単語デッキのカード（辞書形 base で1枚にまとめる） */
export interface WordCard extends Review, SyncMeta {
  id?: number
  base: string
  k: string
  j: string
  p: string
  examples: WordExample[]
  createdAt: number
}

/** 削除の記録（同期で消したものが復活しないように） */
export interface Tombstone {
  id?: number
  uid: string
  table: 'sources' | 'decks' | 'cards' | 'words'
  at: number
}
