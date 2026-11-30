// お手伝いプログラムがクラウド（Supabase）を直接見て、スマホで入れた「解説待ち」の画像を処理する。
// ログインはアプリの設定画面から一度だけ（パスワードは保存せず、Supabase からもらった鍵だけを保存する）。
import { readFile, writeFile, mkdir, chmod, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyImageResult, defaultImagePrompt, extractImageReply } from './cardlib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SESSION_FILE = join(homedir(), '.config', 'phrase-helper', 'session.json')
const BUCKET = 'sync'
const STALE_MS = 15 * 60 * 1000 // 「作成中」のまま止まったものは15分でやり直す

/** 接続先はアプリの設定（app/src/config.ts）から読む */
async function config() {
  const src = await readFile(join(HERE, '..', 'app', 'src', 'config.ts'), 'utf8')
  const url = src.match(/SUPABASE_URL\s*=\s*'([^']*)'/)?.[1]
  const key = src.match(/SUPABASE_ANON_KEY\s*=\s*'([^']*)'/)?.[1]
  if (!url || !key) throw new Error('クラウドの接続先が設定されていません')
  return { url, key }
}

let session = null // { access_token, refresh_token, expires_at, user: { id, email } }

async function loadSession() {
  try { session = JSON.parse(await readFile(SESSION_FILE, 'utf8')) } catch { session = null }
  return session
}

async function saveSession(s) {
  session = s
  await mkdir(dirname(SESSION_FILE), { recursive: true })
  await writeFile(SESSION_FILE, JSON.stringify(s), { mode: 0o600 })
  await chmod(SESSION_FILE, 0o600)
}

function fromAuth(data) {
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at ?? Math.floor(Date.now() / 1000) + (data.expires_in ?? 3600),
    user: { id: data.user?.id, email: data.user?.email },
  }
}

async function auth(path, body) {
  const { url, key } = await config()
  const r = await fetch(`${url}/auth/v1/token?grant_type=${path}`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error_description || data.msg || data.message || `ログインに失敗しました (${r.status})`)
  return data
}

/** お手伝いプログラム用にログインする（アプリとは別のログインとして持つ） */
export async function cloudLogin(email, password) {
  const data = await auth('password', { email, password })
  await saveSession(fromAuth(data))
  return { email: session.user.email }
}

export async function cloudLogout() {
  session = null
  await rm(SESSION_FILE, { force: true })
}

export async function cloudStatus() {
  if (!session) await loadSession()
  return session ? { loggedIn: true, email: session.user.email, lastRun, lastError } : { loggedIn: false }
}

async function token() {
  if (!session) await loadSession()
  if (!session) return null
  if (session.expires_at - 60 < Date.now() / 1000) {
    try {
      await saveSession(fromAuth(await auth('refresh_token', { refresh_token: session.refresh_token })))
    } catch (e) {
      // 鍵が無効になった（ログアウトされた等）
      await cloudLogout()
      throw new Error(`クラウドのログインが切れました。アプリの設定からもう一度ログインしてください（${e.message}）`)
    }
  }
  return session.access_token
}

async function storage(method, path, body, contentType) {
  const { url, key } = await config()
  const t = await token()
  const r = await fetch(`${url}/storage/v1/object/${method === 'GET' ? 'authenticated/' : ''}${BUCKET}/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${t}`, ...(body ? { 'Content-Type': contentType, 'x-upsert': 'true', 'cache-control': 'max-age=0' } : {}) },
    body,
  })
  if (method === 'GET' && r.status === 400) {
    const d = await r.clone().json().catch(() => ({}))
    if (d.code === 'NoSuchKey' || d.statusCode === '404') return null
  }
  if (!r.ok) throw new Error(`クラウドの読み書きに失敗 (${r.status}): ${(await r.text()).slice(0, 200)}`)
  return r
}

async function readState(uid) {
  const r = await storage('GET', `${uid}/state.json`)
  return r ? await r.json() : null
}

async function writeState(uid, state) {
  await storage('POST', `${uid}/state.json`, JSON.stringify(state), 'application/json')
}

let lastRun = null
let lastError = null
let running = false

/**
 * 解説待ちの画像を1つずつ処理する。
 * generate(prompt, imageDataUrl) は Claude Code を呼ぶ関数（server.mjs から渡す）
 */
export async function processPending(generate, log = console.log) {
  if (running) return
  running = true
  try {
    if (!(await token())) return
    const uid = session.user.id
    for (;;) {
      const state = await readState(uid)
      if (!state) break
      const now = Date.now()
      const job = state.sources.find((s) => s.kind === 'image' && (s.aiStatus === 'pending' || (s.aiStatus === 'running' && now - (s.updatedAt ?? 0) > STALE_MS)))
      if (!job) break

      // 作成中にしておく（スマホに「作っています」と出る）
      Object.assign(job, { aiStatus: 'running', aiError: undefined, updatedAt: now })
      await writeState(uid, state)
      log(`… ${new Date().toLocaleTimeString()} スマホの画像「${job.title}」の解説を作っています`)

      let result
      try {
        const img = await storage('GET', `${uid}/images/${job.uid}.jpg`)
        if (!img) throw new Error('画像がまだクラウドに上がっていません')
        const dataUrl = `data:image/jpeg;base64,${Buffer.from(await img.arrayBuffer()).toString('base64')}`
        const text = (await generate(job.aiPrompt || defaultImagePrompt(job.title), dataUrl)).text
        result = extractImageReply(text)
        if (!result.items.length && !result.note) throw new Error(`解説を読み取れませんでした: ${result.errors[0] ?? ''}`)
      } catch (e) {
        // 失敗を書き込む（画像がまだ上がっていないだけなら、待ちに戻す）
        const fresh = (await readState(uid)) ?? state
        const s = fresh.sources.find((x) => x.uid === job.uid)
        const notYet = /まだクラウドに上がっていません/.test(e.message)
        if (s) Object.assign(s, notYet ? { aiStatus: 'pending', updatedAt: Date.now() } : { aiStatus: 'error', aiError: e.message, updatedAt: Date.now() })
        await writeState(uid, fresh)
        log(`✗ ${new Date().toLocaleTimeString()} ${e.message}`)
        if (notYet) break
        continue
      }
      // 処理している間にほかの端末が書いた分を消さないよう、読み直してから書き込む
      const fresh = (await readState(uid)) ?? state
      const r = applyImageResult(fresh, job.uid, result)
      await writeState(uid, fresh)
      log(`✓ ${new Date().toLocaleTimeString()} スマホの画像「${job.title}」→ カード ${r.added} 枚・単語 ${r.words} 語`)
    }
    lastRun = Date.now()
    lastError = null
  } catch (e) {
    lastError = e.message
    log(`✗ ${new Date().toLocaleTimeString()} ${e.message}`)
  } finally {
    running = false
  }
}
