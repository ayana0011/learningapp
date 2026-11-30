// お手伝いプログラムが、クラウドの同期ファイル（state.json）を直接書きかえるための処理。
// アプリ側（app/src/lib/extract.ts・words.ts・imageJobs.ts）と同じ決まりで動くようにしている。
import { randomUUID } from 'node:crypto'

/** 文字列から JSON を取り出す（説明文やコードブロックがあっても、最後の JSON らしいブロックを使う） */
export function findJson(text) {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]).filter((b) => /^\s*[{[]/.test(b))
  const src = blocks.length ? blocks[blocks.length - 1] : text
  const start = src.search(/[{[]/)
  if (start < 0) return null
  const open = src[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === open) depth++
    else if (c === close && --depth === 0) return src.slice(start, i + 1)
  }
  return null
}

const str = (v) => (typeof v === 'string' ? v.trim() : '')

/** 画像の解説の答えを読み取る → { items, note, errors } */
export function extractImageReply(text) {
  const raw = findJson(text)
  if (!raw) return { items: [], note: null, errors: ['JSON が見つかりませんでした'] }
  let data
  try { data = JSON.parse(raw) } catch (e) { return { items: [], note: null, errors: [`JSON の形が壊れています（${e.message}）`] } }
  const list = Array.isArray(data) ? data : data?.items
  const items = []
  const errors = []
  for (const [i, o] of (Array.isArray(list) ? list : []).entries()) {
    const k = str(o?.k)
    const j = str(o?.j)
    if (!k || !j) { errors.push(`${i + 1}件目: k か j がありません`); continue }
    const w = (Array.isArray(o.w) ? o.w : [])
      .map((x) => ({ k: str(x?.k), j: str(x?.j), p: str(x?.p), b: str(x?.b) || undefined }))
      .filter((x) => x.k)
    items.push({ k, j, p: str(o.p), t: typeof o.t === 'number' ? o.t : undefined, w })
  }
  const notes = Array.isArray(data?.notes) ? data.notes.map(str).filter(Boolean) : []
  const note = str(data?.text) || str(data?.ja) || notes.length ? { text: str(data?.text), ja: str(data?.ja), notes } : null
  return { items, note, errors }
}

export function wordKey(w) {
  return (w.b || w.base || w.k).replace(/[^가-힣a-zA-Z0-9]/g, '')
}

export function normalize(k) {
  return k.replace(/[\s.,!?。、…~"'“”]/g, '')
}

/**
 * 同期ファイルに、画像の解説の結果を書き込む（アプリの saveImageReply と同じ内容）。
 * state は同期ファイルそのもの（sources / decks / cards / words）。書きかえた件数を返す。
 */
export function applyImageResult(state, sourceUid, reply, now = Date.now()) {
  const source = state.sources.find((s) => s.uid === sourceUid)
  if (!source) throw new Error('画像の素材が見つかりません（消されたかもしれません）')
  const deck = state.decks.find((d) => d.sourceUid === sourceUid)
  if (!deck) throw new Error('画像のデッキが見つかりません')
  const { items, note } = reply

  if (note) {
    const lines = note.text.split('\n').map((t) => t.trim()).filter(Boolean).map((text) => ({ text }))
    Object.assign(source, { note, lines })
    Object.assign(deck, { range: [0, lines.length], updatedAt: now })
  }
  Object.assign(source, { aiStatus: 'done', aiError: undefined, updatedAt: now })

  // カード（すでに同じ文があれば足さない）
  const existing = new Set(state.cards.map((c) => normalize(c.k)))
  let order = Math.max(0, ...state.cards.filter((c) => c.deckUid === deck.uid).map((c) => c.order ?? 0))
  let added = 0
  for (const it of items) {
    if (existing.has(normalize(it.k))) continue
    existing.add(normalize(it.k))
    state.cards.push({ ...it, uid: randomUUID(), deckUid: deck.uid, order: ++order, due: 0, stage: 0, reps: 0, updatedAt: now })
    added++
  }

  // 単語（同じ辞書形があれば例文を足す）
  let words = 0
  for (const it of items) {
    for (const w of it.w) {
      const base = wordKey(w)
      if (!base) continue
      const ex = { sentence: it.k, ja: it.j, deckUid: deck.uid }
      const cur = state.words.find((x) => x.base === base)
      if (cur) {
        const examples = cur.examples.some((e) => e.sentence === ex.sentence) ? cur.examples : [...cur.examples, ex].slice(-5)
        Object.assign(cur, { j: cur.j || w.j || '', p: cur.p || w.p || '', examples, updatedAt: now })
      } else {
        state.words.push({ uid: randomUUID(), base, k: w.k, j: w.j || '', p: w.p || '', examples: [ex], createdAt: now, due: 0, stage: 0, reps: 0, updatedAt: now })
      }
      words++
    }
  }
  return { added, words }
}

/** アプリが保存し忘れていたとき用の、画像のプロンプト（アプリの buildImagePrompt と同じ内容） */
export function defaultImagePrompt(title) {
  return [
    '添付した画像に写っている韓国語を、日本語話者の学習者向けに解説し、暗記カードを作ってください。JSONだけを返してください（前置き・説明・コードブロック記号は不要）。',
    title ? `画像のメモ: ${title}` : '',
    '',
    '# やること',
    '1. text: 画像の韓国語をそのまま書き起こす（改行は \\n。韓国語以外の部分は省く）',
    '2. ja: 全体の自然な日本語訳',
    '3. notes: 学習者がつまずきそうな点の解説を3〜8個（文法・活用・略語・スラング・ネット用語・敬語のレベル・背景など。1項目1〜2文、日本語で）',
    '4. items: 覚えると役立つフレーズのカード（枚数の上限なし。覚える価値のある文は全部）。1カード＝意味のまとまった短い文',
    '   - p: 実際の発音を反映したカタカナ（単語の区切りに半角スペース）',
    '   - w: その文の内容語。助詞だけのものは入れない。b は辞書形（例: 바빠요→바쁘다）',
    '- 文字が読みにくい・切れている部分は文脈から推定し、notes にその旨を書く',
    '',
    '# 出力形式（項目名は短いまま）',
    '{"text":"画像の韓国語","ja":"全体の訳","notes":["解説"],"items":[{"k":"韓国語","j":"日本語訳","p":"カタカナ発音","w":[{"k":"単語","j":"意味","p":"カタカナ","b":"辞書形"}]}]}',
  ].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n')
}
