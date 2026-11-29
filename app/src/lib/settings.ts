import { useState } from 'react'

export interface Settings {
  front: 'ja' | 'ko'
  dropFillers: boolean
  newPerSession: number
  goalWords: number
  goalDays: number
  /** 目標を始めた日 (ms) */
  goalStart: number
}

const DEFAULTS: Settings = { front: 'ja', dropFillers: true, newPerSession: 0, goalWords: 1000, goalDays: 14, goalStart: 0 }
const KEY = 'phrase-flashcards-settings'

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}')
    // 以前の既定値（40枚まで）は「上限なし」に切り替える
    if (saved.newPerSession === 40) saved.newPerSession = 0
    return { ...DEFAULTS, ...saved }
  } catch {
    return DEFAULTS
  }
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [s, set] = useState(loadSettings)
  const update = (patch: Partial<Settings>) => {
    const next = { ...s, ...patch }
    set(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* 保存できなくても動く */ }
  }
  return [s, update]
}

// ---------- 韓国語の読み上げ（ブラウザ内蔵） ----------
let voices: SpeechSynthesisVoice[] = []
let current: SpeechSynthesisUtterance | null = null // 読み上げ中に消されて止まる Chrome の不具合を防ぐため持っておく
let warned = false

function loadVoices() {
  try { voices = window.speechSynthesis.getVoices() } catch { voices = [] }
}
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  loadVoices()
  window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices)
}

function koVoice(): SpeechSynthesisVoice | undefined {
  if (!voices.length) loadVoices()
  const ko = voices.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith('ko'))
  // 端末に入っている声（Yuna など）を優先。ネット経由の声は途中で止まることがある
  return ko.find((v) => v.localService) ?? ko[0]
}

/** 読み上げる。韓国語の声が見つからないときは false */
export function speakKo(text: string, rate = 0.9): boolean {
  if (!('speechSynthesis' in window)) return false
  const s = window.speechSynthesis
  const v = koVoice()
  if (!v && voices.length && !warned) {
    warned = true
    alert('この端末に韓国語の読み上げ音声が見つかりません。\niPhone: 設定 → アクセシビリティ → 読み上げコンテンツ → 声 → 韓国語\nMac: システム設定 → アクセシビリティ → 読み上げコンテンツ → システムの声 → 声を管理 → 韓国語')
  }
  // Chrome はしばらく使わないと「一時停止」のまま固まることがあるので解除する
  if (s.paused) s.resume()
  if (s.speaking || s.pending) s.cancel()
  const u = new SpeechSynthesisUtterance(text.replace(/[★☆]/g, '').trim())
  u.lang = 'ko-KR'
  u.rate = rate
  if (v) u.voice = v
  current = u
  u.onend = u.onerror = () => { if (current === u) current = null }
  s.speak(u)
  // cancel の直後の speak が無視されることがあるので、始まらなければもう一度
  setTimeout(() => {
    if (current === u && !s.speaking && !s.pending) { s.cancel(); s.speak(u) }
  }, 300)
  return !!v || !voices.length
}

export function youtubeAt(url: string | undefined, t: number | undefined): string | undefined {
  if (!url || t === undefined) return undefined
  try {
    const u = new URL(url)
    if (!/youtube\.com|youtu\.be/.test(u.hostname)) return undefined
    u.searchParams.set('t', `${Math.max(0, Math.floor(t) - 1)}s`)
    return u.toString()
  } catch {
    return undefined
  }
}

const DEVICE_KEY = 'phrase-flashcards-device'
let cachedDevice = ''
/** この端末の ID（学習記録を端末ごとに分けるため） */
export function deviceId(): string {
  if (cachedDevice) return cachedDevice
  try {
    cachedDevice = localStorage.getItem(DEVICE_KEY) || ''
    if (!cachedDevice) {
      cachedDevice = (/iPhone|iPad|Android/i.test(navigator.userAgent) ? 'phone-' : 'pc-') + Math.random().toString(36).slice(2, 8)
      localStorage.setItem(DEVICE_KEY, cachedDevice)
    }
  } catch {
    cachedDevice ||= 'dev-' + Math.random().toString(36).slice(2, 8)
  }
  return cachedDevice
}
