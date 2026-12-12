import { Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from './lib/auth'
import LoginPage, { type Notice } from './pages/LoginPage'
import { pb } from './lib/pb'
import UpdatePasswordPage from './pages/UpdatePasswordPage'
import { useEffect, useState } from 'react'
import { markWelcomed, useMeId, useProfile } from './lib/profile'
import { useQueryClient } from '@tanstack/react-query'
import PendingPage from './pages/PendingPage'
import { showSplash, takeSignIn, whenSplashDone } from './lib/splash'
import { finishGoogle, GOOGLE_PARAMS, isGoogleReturn } from './lib/signin'
import HelpPage from './pages/HelpPage'
import PrivacyPage from './pages/PrivacyPage'
import { useTreeData, useTrees } from './lib/queries'
import WelcomeTour from './components/WelcomeTour'
import FindYourselfModal from './components/FindYourselfModal'
import { hasRequestedAdd, WELCOME_EVENT } from './lib/welcome'
import TreesPage from './pages/TreesPage'
import TreeLayout from './pages/TreeLayout'
import PeoplePage from './pages/PeoplePage'
import PersonPage from './pages/PersonPage'
import ChartPage from './pages/ChartPage'
import SourcesPage from './pages/SourcesPage'
import SourcePage from './pages/SourcePage'
import AboutPage from './pages/AboutPage'
import SupportPage from './pages/SupportPage'
import AdminPage from './pages/AdminPage'
import ContributePage from './pages/ContributePage'
import NewsPage from './pages/NewsPage'
import { stopNewsEmails } from './lib/news'
import { Toaster, toast } from './lib/toast'

/**
 * Links into the site:
 * - …/?reset=<token> (forgot password) shows the new-password page until it's saved or cancelled;
 * - …/?confirm=<token> (from emails sent before sign-up was simplified) is confirmed straight away; it's no longer needed to sign in;
 * - …/?code=…&state=… is Google sending someone back after "Continue with Google" (lib/signin.ts);
 * - …/?news-off=<user>.<key> is the "stop these emails" link in family news emails (works signed out).
 * The outcome becomes a notice on the sign-in page (and a toast for anyone already in).
 */
const handledConfirmations = new Set<string>() // React's dev double-run must not use a token twice
function useEmailLinks() {
  const [params, setParams] = useSearchParams()
  const [notice, setNotice] = useState<Notice | undefined>()
  const resetToken = params.get('reset')
  const confirmToken = params.get('confirm')
  const [google, setGoogle] = useState(() => isGoogleReturn(params) ? params.toString() : '')
  const newsOff = params.get('news-off')
  const qc = useQueryClient()
  useEffect(() => {
    if (!newsOff || handledConfirmations.has(newsOff)) return
    handledConfirmations.add(newsOff)
    const tell = (n: Notice) => { setNotice(n); toast(n.ok ? 'saved' : 'error', n.text) }
    stopNewsEmails(newsOff)
      .then(() => { tell({ text: 'You won’t get family news emails any more. You can switch them back on from the News page.', ok: true }); qc.invalidateQueries({ queryKey: ['profile'] }) })
      .catch(() => tell({ text: 'That link didn’t work. Sign in and use the switch on the News page instead.' }))
      .finally(() => setParams((p) => { p.delete('news-off'); return p }, { replace: true }))
  }, [newsOff, setParams, qc])
  useEffect(() => {
    if (!google || handledConfirmations.has(google)) return
    handledConfirmations.add(google)
    setParams((p) => { GOOGLE_PARAMS.forEach((k) => p.delete(k)); return p }, { replace: true })
    finishGoogle(new URLSearchParams(google))
      .catch((err: Error) => setNotice({ text: err.message }))
      .finally(() => setGoogle(''))
  }, [google, setParams])
  useEffect(() => {
    if (!confirmToken || handledConfirmations.has(confirmToken)) return
    handledConfirmations.add(confirmToken)
    const tell = (n: Notice) => { setNotice(n); toast(n.ok ? 'saved' : 'error', n.text) }
    pb.collection('users').confirmVerification(confirmToken)
      .then(() => tell({ text: 'Thanks, your email is confirmed.', ok: true }))
      .catch(() => tell({ text: 'That confirmation link is old or was already used. You don’t need it any more: just sign in.' }))
      .finally(() => setParams((p) => { p.delete('confirm'); return p }, { replace: true }))
  }, [confirmToken, setParams])
  const resetDone = (message: string) => {
    setParams((p) => { p.delete('reset'); return p }, { replace: true })
    setNotice(message ? { text: message, ok: true } : undefined)
  }
  return { resetToken, resetDone, notice, signingIn: !!google }
}

/** Plays the two-second splash when someone has just signed in with the form (not every time the site opens), once their account is approved. */
function useLoginSplash(ready: boolean) {
  useEffect(() => { if (ready && takeSignIn()) showSplash() }, [ready])
}

export default function App() {
  // Login is required. On this dev machine, VITE_DEV_EMAIL/PASSWORD in .env.local sign in automatically (see lib/auth.tsx).
  const { session, loading } = useAuth()
  const links = useEmailLinks()
  const profile = useProfile()
  const { pathname } = useLocation()
  const approved = !!session && !links.resetToken && profile.data?.status === 'approved'
  useLoginSplash(approved)
  if (links.resetToken) return <UpdatePasswordPage token={links.resetToken} onDone={links.resetDone} />
  if (links.signingIn) return <div className="flex h-full items-center justify-center text-ink-mute">Signing you in…</div>
  if (loading || (session && profile.isLoading)) return <div className="flex h-full items-center justify-center text-ink-mute">Loading…</div>
  // Help and Privacy are open to everyone: people who can't sign in, or are waiting for approval, need them most,
  // and Google's sign-in setup needs a public privacy page. (privacy.html on the live site, so allow a trailing slash.)
  const page = pathname.replace(/\/+$/, '').replace(/\.html$/, '')
  if ((page === '/help' || page === '/privacy') && (!session || (profile.data && profile.data.status !== 'approved'))) return page === '/help' ? <HelpPage /> : <PrivacyPage />
  if (!session) return <LoginPage notice={links.notice} />
  // Couldn't load the account (no connection, or the server is restarting): say so, rather than showing the "waiting for approval" page.
  if (!profile.data && profile.isError) return <CantConnect onRetry={() => profile.refetch()} busy={profile.isFetching} />
  if (profile.data?.status !== 'approved') return <PendingPage profile={profile.data ?? null} />
  return (
    <>
    <Toaster />
    <Welcome />
    <Routes>
      <Route path="/" element={<TreesPage />} />
      <Route path="/admin" element={<AdminPage />} />
      <Route path="/members" element={<Navigate to="/admin" replace />} />
      <Route path="/support" element={<SupportPage />} />
      <Route path="/review" element={<Navigate to="/admin" replace />} />
      <Route path="/contribute" element={<ContributePage />} />
      <Route path="/help" element={<HelpPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/privacy.html" element={<PrivacyPage />} />
      <Route path="/news" element={<NewsPage />} />
      <Route path="/news/:postId" element={<NewsPage />} />
      <Route path="/trees/:treeId" element={<TreeLayout />}>
        <Route index element={<Navigate to="chart" replace />} />
        <Route path="chart" element={<ChartPage />} />
        <Route path="chart/:personId" element={<ChartPage />} />
        <Route path="people" element={<PeoplePage />} />
        <Route path="people/:personId" element={<PersonPage />} />
        <Route path="sources" element={<SourcesPage />} />
        <Route path="sources/:sourceId" element={<SourcePage />} />
        <Route path="about" element={<AboutPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  )
}

/**
 * The welcome video: plays once per member, on their first sign-in (the account's welcomed_at
 * is empty), after the sign-in splash has gone. Closing or finishing it marks it seen on the server.
 * "Watch the welcome again" on the Contribute page replays it any time.
 * Waits for the tree to load so the first scene can say how many people are in it.
 */
function Welcome() {
  const { data: profile } = useProfile()
  const qc = useQueryClient()
  const meId = useMeId()
  const { data: trees } = useTrees()
  const treeId = trees?.[0]?.id ?? ''
  const { data } = useTreeData(treeId)
  const nav = useNavigate()
  const [stage, setStage] = useState<'none' | 'tour' | 'find'>('none')
  const [afterNav, setAfterNav] = useState<string | null>(null)
  const [isFirstRun, setIsFirstRun] = useState(false)
  const firstTime = !!profile && !profile.welcomed_at
  useEffect(() => {
    // A tick later, so the splash (started by App's own effect, which runs after this one) is already playing.
    const t = firstTime ? window.setTimeout(() => whenSplashDone().then(() => { setIsFirstRun(true); setStage('tour') }), 0) : undefined
    return () => window.clearTimeout(t)
  }, [firstTime])
  useEffect(() => {
    const replay = () => { setIsFirstRun(false); setAfterNav(null); setStage('tour') }
    window.addEventListener(WELCOME_EVENT, replay)
    return () => window.removeEventListener(WELCOME_EVENT, replay)
  }, [])
  if (stage === 'none' || !profile || (treeId && !data)) return null
  const finishTour = (dest: string | null) => {
    if (firstTime) markWelcomed().then(() => qc.invalidateQueries({ queryKey: ['profile'] })).catch(() => { /* plays again next sign-in; harmless */ })
    const shouldFind = isFirstRun && !profile.person_id && !hasRequestedAdd(profile.id) && !!treeId && !!data && data.people.length > 0
    if (shouldFind) {
      setAfterNav(dest)
      setStage('find')
    } else {
      setStage('none')
      if (dest) nav(dest)
    }
  }
  const finishFind = () => {
    const dest = afterNav
    setStage('none')
    setAfterNav(null)
    if (dest) nav(dest)
  }
  if (stage === 'find' && data) {
    return <FindYourselfModal treeId={treeId} data={data} profile={profile} firstTime onClose={finishFind} />
  }
  return <WelcomeTour data={data} meId={meId} role={profile.role} onClose={() => finishTour(null)} onStart={() => finishTour('/')} onOpenMap={treeId ? () => finishTour(`/trees/${treeId}/chart`) : null} />
}

/** Shown when the site can't reach the family tree server. Tries again by itself when the device comes back online. */
function CantConnect({ onRetry, busy }: { onRetry: () => void; busy: boolean }) {
  useEffect(() => {
    window.addEventListener('online', onRetry)
    return () => window.removeEventListener('online', onRetry)
  }, [onRetry])
  return (
    <div className="flex h-full items-center justify-center bg-paper p-4">
      <div role="alert" className="card w-full max-w-md space-y-4 text-center">
        <h1 className="text-2xl">Can’t reach the family tree right now</h1>
        <p className="text-ink-soft">Check your internet connection and try again. If it still doesn’t load, the site may be restarting; give it a minute.</p>
        <button className="btn-primary mx-auto" disabled={busy} onClick={onRetry}>{busy ? 'Trying…' : 'Try again'}</button>
      </div>
    </div>
  )
}
