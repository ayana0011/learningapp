import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../config'
import { db, exportSync, importSync, onLocalChange, withoutChangeEvents, type SyncFile } from '../db/db'

/**
 * Supabase を使った自動同期。
 * クラウドには「同期ファイル（画像なし）」1つと、画像を1枚ずつ置く:
 *   sync/<ユーザーID>/state.json
 *   sync/<ユーザーID>/images/<素材の uid>.jpg
 * 同期 = クラウドの state.json を手元と合わせる → 合わせた結果を書き戻す（新しい方が残る）
 */
const BUCKET = 'sync'

export const cloudConfigured = !!(SUPABASE_URL && SUPABASE_ANON_KEY)
let client: SupabaseClient | null = null
export function supabase(): SupabaseClient {
  if (!client) client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  return client
}

export type CloudState =
  | { kind: 'off' }
  | { kind: 'signed-out' }
  | { kind: 'idle'; email: string; lastSync?: number; error?: string }
  | { kind: 'syncing'; email: string; lastSync?: number }

let state: CloudState = cloudConfigured ? { kind: 'signed-out' } : { kind: 'off' }
const listeners = new Set<(s: CloudState) => void>()
function setState(s: CloudState) { state = s; listeners.forEach((fn) => fn(s)) }
export function useCloud(): CloudState {
  const [s, set] = useState(state)
  useEffect(() => { listeners.add(set); set(state); return () => { listeners.delete(set) } }, [])
  return s
}

const LAST_KEY = 'phrase-flashcards-last-sync'
function lastSync(): number | undefined {
  try { return Number(localStorage.getItem(LAST_KEY)) || undefined } catch { return undefined }
}

let session: Session | null = null

export async function signIn(email: string, password: string) {
  const { error } = await supabase().auth.signInWithPassword({ email, password })
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'メールアドレスかパスワードが違います' : error.message)
}

export async function signOut() {
  await supabase().auth.signOut()
}

async function download(path: string): Promise<Blob | null> {
  const { data, error } = await supabase().storage.from(BUCKET).download(path)
  if (!error) return data
  // ダウンロードの失敗は中身が {} になることがあるので、元の返事を読んで理由を確かめる
  let detail: { code?: string; error?: string; message?: string; statusCode?: string } = {}
  const original = (error as { originalError?: unknown }).originalError
  if (original instanceof Response) {
    try { detail = await original.clone().json() } catch { /* 本文なし */ }
  }
  const text = [detail.code, detail.error, detail.message, error.message].filter(Boolean).join(' ')
  // まだファイルがない（初回）
  if (/NoSuchKey|not.?found|Object not found/i.test(text) || detail.statusCode === '404') return null
  throw new Error(`ダウンロードに失敗: ${detail.message || error.message || '不明なエラー'}`)
}

async function upload(path: string, body: Blob, contentType: string) {
  const { error } = await supabase().storage.from(BUCKET).upload(path, body, { upsert: true, contentType, cacheControl: '0' })
  if (error) throw new Error(`アップロードに失敗: ${error.message}`)
}

let running: Promise<void> | null = null
let again = false

/** 今すぐ同期（同期中に呼ばれたら、終わったあとにもう一度） */
export function syncNow(): Promise<void> {
  if (!session) return Promise.resolve()
  if (running) { again = true; return running }
  running = (async () => {
    do {
      again = false
      await syncOnce()
    } while (again)
  })().finally(() => { running = null })
  return running
}

async function syncOnce() {
  if (!session) return
  const email = session.user.email ?? ''
  const uid = session.user.id
  setState({ kind: 'syncing', email, lastSync: lastSync() })
  try {
    // 1. クラウドの内容を手元に合わせる
    const remote = await download(`${uid}/state.json`)
    let remoteFile: SyncFile | null = null
    if (remote) {
      remoteFile = JSON.parse(await remote.text()) as SyncFile
      await withoutChangeEvents(() => importSync(remoteFile!))
    }
    // 2. 手元にない画像をクラウドから取ってくる
    const { data: listed } = await supabase().storage.from(BUCKET).list(`${uid}/images`, { limit: 10000 })
    const cloudImages = new Set((listed ?? []).map((f) => f.name.replace(/\.jpg$/, '')))
    for (const s of await db.sources.toArray()) {
      if (s.image || !s.uid || !cloudImages.has(s.uid)) continue
      const blob = await download(`${uid}/images/${s.uid}.jpg`)
      // 画像を入れるだけなので更新時刻は変えない
      if (blob) await withoutChangeEvents(() => db.sources.update(s.id!, { image: blob, updatedAt: s.updatedAt }))
    }
    // 3. 手元にしかない画像を上げる
    for (const s of await db.sources.toArray()) {
      if (s.image && s.uid && !cloudImages.has(s.uid)) await upload(`${uid}/images/${s.uid}.jpg`, s.image, 'image/jpeg')
    }
    // 4. 合わせた結果を書き戻す
    const merged = await exportSync({ images: false })
    await upload(`${uid}/state.json`, new Blob([JSON.stringify(merged)], { type: 'application/json' }), 'application/json')
    const now = Date.now()
    try { localStorage.setItem(LAST_KEY, String(now)) } catch { /* 記録できなくても同期はできている */ }
    setState({ kind: 'idle', email, lastSync: now })
  } catch (e) {
    setState({ kind: 'idle', email, lastSync: lastSync(), error: (e as Error).message })
  }
}

let started = false
/** アプリ起動時に1回呼ぶ。ログイン状態を見て、自動で同期する */
export function startCloudSync() {
  if (!cloudConfigured || started) return
  started = true
  const sb = supabase()
  sb.auth.getSession().then(({ data }) => {
    session = data.session
    if (session) { setState({ kind: 'idle', email: session.user.email ?? '', lastSync: lastSync() }); syncNow() }
  })
  sb.auth.onAuthStateChange((_ev, s) => {
    const was = session
    session = s
    if (!s) { setState({ kind: 'signed-out' }); return }
    if (!was) { setState({ kind: 'idle', email: s.user.email ?? '', lastSync: lastSync() }); syncNow() }
  })

  // 手元で変更があったら少し待ってから同期
  let timer = 0
  onLocalChange(() => {
    clearTimeout(timer)
    timer = window.setTimeout(() => syncNow(), 4000)
  })
  // アプリに戻ってきたとき・離れるときにも同期
  document.addEventListener('visibilitychange', () => { syncNow() })
  window.addEventListener('online', () => syncNow())
  // 開きっぱなしでも、ほかの端末の変更を取り込む
  setInterval(() => { if (document.visibilityState === 'visible') syncNow() }, 3 * 60 * 1000)
}
