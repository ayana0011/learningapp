import { useEffect, useState } from 'react'
import { helperCloudLogin, helperCloudLogout, helperHealth, type HelperHealth } from '../lib/helper'
import { signIn, signOut, syncNow, useCloud } from '../lib/cloud'

function ago(t?: number) {
  if (!t) return 'まだ'
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'たった今'
  if (s < 3600) return `${Math.floor(s / 60)}分前`
  return new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** 設定画面のクラウド同期 */
export default function CloudPanel() {
  const cloud = useCloud()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  if (cloud.kind === 'off') return null

  if (cloud.kind === 'signed-out') {
    return (
      <section className="card space-y-3 text-sm">
        <h2 className="font-semibold">☁️ クラウド同期</h2>
        <p className="text-stone-500">ログインすると、パソコンとスマホのカード・単語・学習記録が自動で同じになります。この端末のデータはそのまま残り、クラウドの内容と合わさります。</p>
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setErr('')
            try { await signIn(email.trim(), password); setPassword('') } catch (ex) { setErr((ex as Error).message) } finally { setBusy(false) }
          }}
        >
          <input className="input" type="email" autoComplete="username" placeholder="メールアドレス" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <input className="input" type="password" autoComplete="current-password" placeholder="パスワード" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {err && <p className="text-amber-700 dark:text-amber-400">{err}</p>}
          <button className="btn-primary" disabled={busy}>{busy ? 'ログイン中…' : 'ログイン'}</button>
        </form>
      </section>
    )
  }

  return (
    <section className="card space-y-3 text-sm">
      <h2 className="font-semibold">☁️ クラウド同期</h2>
      <p>
        {cloud.email} でログイン中 ·{' '}
        {cloud.kind === 'syncing' ? <span className="text-stone-500">同期中…</span> : <span className="text-stone-500">最後の同期: {ago(cloud.lastSync)}</span>}
      </p>
      {cloud.kind === 'idle' && cloud.error && <p className="text-amber-700 dark:text-amber-400">⚠ {cloud.error}</p>}
      <p className="text-xs text-stone-500">アプリを開いたとき・カードを作ったり暗記したりしたとき・アプリから離れるときに、自動で同期します。</p>
      <div className="flex gap-2">
        <button className="btn-primary" disabled={cloud.kind === 'syncing'} onClick={() => syncNow()}>今すぐ同期</button>
        <button className="btn-ghost" onClick={() => { if (confirm('ログアウトしますか？（この端末のデータは残ります）')) signOut() }}>ログアウト</button>
      </div>
      <HelperCloud email={cloud.email} />
    </section>
  )
}

/** パソコンのお手伝いプログラムにもログインしてもらう（スマホの画像を、アプリを開いていなくても処理するため） */
function HelperCloud({ email }: { email: string }) {
  const [health, setHealth] = useState<HelperHealth | null | undefined>(undefined)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const refresh = () => helperHealth().then(setHealth)
  useEffect(() => { refresh() }, [])
  // スマホやお手伝いプログラムのないパソコンでは出さない
  if (!health || /iPhone|iPad|Android/i.test(navigator.userAgent)) return null
  const c = health.cloud
  return (
    <div className="space-y-2 border-t border-stone-200 pt-3 dark:border-stone-800">
      <h3 className="font-semibold">🤖 このパソコンのお手伝いプログラム</h3>
      {c?.loggedIn ? (
        <>
          <p>{c.email} でクラウドにつながっています。スマホで入れた画像は、アプリを開いていなくても1分以内に解説が作られます。</p>
          {c.lastError && <p className="text-amber-700 dark:text-amber-400">⚠ {c.lastError}</p>}
          <button className="btn-ghost" onClick={async () => { await helperCloudLogout(); refresh() }}>お手伝いプログラムのログインを外す</button>
        </>
      ) : (
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setErr('')
            try { await helperCloudLogin(email, password); setPassword(''); refresh() } catch (ex) { setErr((ex as Error).message) } finally { setBusy(false) }
          }}
        >
          <p className="text-stone-500">お手伝いプログラムもクラウドにログインすると、スマホで入れた画像を、アプリを開いていなくても自動で解説します。同じパスワードを入れてください（パスワードは保存されません）。</p>
          <input className="input" type="password" autoComplete="current-password" placeholder={`${email} のパスワード`} value={password} onChange={(e) => setPassword(e.target.value)} required />
          {err && <p className="text-amber-700 dark:text-amber-400">{err === 'Invalid login credentials' ? 'パスワードが違います' : err}</p>}
          <button className="btn-primary" disabled={busy}>{busy ? 'ログイン中…' : 'お手伝いプログラムもログイン'}</button>
        </form>
      )}
    </div>
  )
}

/** ヘッダーに出す小さな同期状態 */
export function CloudBadge() {
  const cloud = useCloud()
  if (cloud.kind === 'off' || cloud.kind === 'signed-out') return null
  const label = cloud.kind === 'syncing' ? '同期中' : cloud.error ? '同期エラー' : '同期済み'
  return (
    <button
      onClick={() => syncNow()}
      title={cloud.kind === 'idle' && cloud.error ? cloud.error : `最後の同期: ${ago(cloud.lastSync)}（押すと今すぐ同期）`}
      className={`rounded-full px-2 py-0.5 text-xs ${cloud.kind === 'idle' && cloud.error ? 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100' : 'bg-stone-200 text-stone-600 dark:bg-stone-800 dark:text-stone-300'}`}
    >
      ☁️ {label}
    </button>
  )
}
