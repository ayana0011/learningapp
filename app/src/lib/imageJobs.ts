import { useEffect } from 'react'
import { addGeneratedCards, addWord, db } from '../db/db'
import { helperHealth, helperGenerate } from './helper'
import { buildImagePrompt, extractImageReply, type ImageReply } from './image'
import { isLearned } from './srs'
import type { Deck, Source } from './types'

/** Claude の答え（画像の解説）をデッキに保存する */
export async function saveImageReply(deck: Deck, source: Source, reply: ImageReply, allWords = true) {
  const { items, note } = reply
  if (note) {
    const lines = note.text.split('\n').map((t) => t.trim()).filter(Boolean).map((text) => ({ text }))
    await db.sources.update(source.id!, { note, lines })
    await db.decks.update(deck.id!, { range: [0, lines.length] })
  }
  const r = await addGeneratedCards(deck.id!, items)
  let words = 0
  if (allWords) for (const it of items) for (const w of it.w) { await addWord(w, { sentence: it.k, ja: it.j, deckId: deck.id }); words++ }
  return { ...r, words }
}

/** 画像を Claude Code（お手伝いプログラム）で解説してカードにする */
export async function processImageSource(sourceId: number) {
  const source = await db.sources.get(sourceId)
  const deck = await db.decks.where('sourceId').equals(sourceId).first()
  if (!source?.image || !deck) return
  await db.sources.update(sourceId, { aiStatus: 'running', aiError: undefined })
  try {
    const known = (await db.cards.toArray()).filter(isLearned).map((c) => c.k)
    const text = await helperGenerate(source.aiPrompt || buildImagePrompt({ title: source.title, known }), source.image)
    const reply = extractImageReply(text)
    if (!reply.items.length && !reply.note) throw new Error(`解説を読み取れませんでした: ${reply.errors[0] ?? ''}`)
    await saveImageReply(deck, source, reply)
    await db.sources.update(sourceId, { aiStatus: 'done', aiError: undefined })
  } catch (e) {
    await db.sources.update(sourceId, { aiStatus: 'error', aiError: (e as Error).message })
  }
}

let busy = false
/** 解説待ちの画像を順番に処理する（お手伝いプログラムが動いているパソコンだけ） */
export async function runImageJobs() {
  if (busy || /iPhone|iPad|Android/i.test(navigator.userAgent)) return
  busy = true
  try {
    const pending = (await db.sources.where('kind').equals('image').toArray()).filter((s) => s.aiStatus === 'pending')
    if (!pending.length) return
    const health = await helperHealth()
    // お手伝いプログラムがクラウドに直接ログインしていれば、そちらが処理する（二重に作らない）
    if (!health || health.cloud?.loggedIn) return
    for (const s of pending) await processImageSource(s.id!)
  } finally {
    busy = false
  }
}

/** アプリ全体で1回だけ使う: 定期的に解説待ちの画像を探す */
export function useImageJobs() {
  useEffect(() => {
    if (/iPhone|iPad|Android/i.test(navigator.userAgent)) return
    runImageJobs()
    const t = setInterval(() => { if (document.visibilityState === 'visible') runImageJobs() }, 20000)
    return () => clearInterval(t)
  }, [])
}
