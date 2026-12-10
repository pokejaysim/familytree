import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { BookMarked, CalendarDays, Camera, Check, GitFork, LifeBuoy, Newspaper, Pause, PenLine, Play, RotateCcw, Search, UserRound, Users, Volume2, VolumeX } from 'lucide-react'
import Avatar from './Avatar'
import { buildGraph, type Graph } from '../lib/graph'
import { foundersOf, generationsBelow, relationTo, WORDS } from '../lib/kin'
import { TREE } from '../lib/splash'
import treeMarkLight from '../assets/tree-mark-light.svg'
import music from '../assets/welcome-music.mp3'
import type { Person } from '../lib/types'
import type { TreeData } from '../lib/queries'

/**
 * The welcome for new members, played like a short launch video (about a minute): big words that arrive one
 * at a time, cut with close-ups of the site (the map, the People list, "This is me", adding something, where
 * things are). Built from the real tree, so it shows the family's own faces and names and, once a member is
 * linked, how people are related to them. Optional music (off until the member turns it on).
 * Plays once per member, on their first sign-in (App.tsx decides when); "Watch the welcome again" on the
 * Contribute and Help pages replays it. Speaks as "we", like the rest of the site.
 *
 * How it's drawn: every scene is laid out on a fixed canvas (960×540 on wide screens, 540×600 on phones) that
 * is scaled to fit. Movement that has to stay in step with the clock (the camera, the pointer, typing, the
 * count) is worked out from the time played, so Pause and the chapter bar are exact; the small reveals are
 * CSS animations in index.css (.wt-*). People who prefer reduced motion see each scene in its finished state.
 */
type Role = 'admin' | 'editor' | 'viewer'
interface Ctx {
  /** Milliseconds into this scene. */
  L: number
  wide: boolean
  graph: Graph | null
  me: Person | null
  role: Role
  founders: Person[]
  kids: Person[]
  grandkids: Person[]
  /** Which of `kids` the grandchildren belong to. */
  parentAt: number
  faces: Person[]
}
interface Beat { ms: number; chapter: number; shot?: boolean; draw: (c: Ctx) => ReactNode }

const CHAPTERS = [
  { title: 'Welcome', say: 'Welcome to the Sim Family Tree. Every family has a story, and ours began with Bernard’s family book.' },
  { title: 'The map', say: 'Everyone is on the map. Drag to move around, pinch or scroll to zoom, and tap anyone to open their page.' },
  { title: 'People', say: 'People is the whole family as a list. Search by name, then tap to open their page.' },
  { title: 'You', say: 'Find your name and tap This is me. Every page then says how that person is related to you.' },
  { title: 'Adding', say: 'Know a date, remember a story, or have an old photo? Add it on anyone’s page.' },
  { title: 'Where things are', say: 'Map, People and Sources are the family’s pages. News and Help are in the menu.' },
]

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2)
/** 0 → 1 between two moments of a scene, eased. */
const tw = (L: number, a: number, b: number) => ease((L - a) / (b - a))
/** A value that moves through keyframes [[ms, value], …]. */
const key = (L: number, ks: [number, number][]) => {
  if (L <= ks[0][0]) return ks[0][1]
  for (let i = 1; i < ks.length; i++) if (L <= ks[i][0]) return ks[i - 1][1] + (ks[i][1] - ks[i - 1][1]) * tw(L, ks[i - 1][0], ks[i][0])
  return ks[ks.length - 1][1]
}
const d = (ms: number) => ({ '--d': `${ms}ms` }) as CSSProperties
const first = (p: Person) => p.nickname || p.given_names.split(' ')[0]
const fullName = (p: Person) => [first(p), p.surname].filter(Boolean).join(' ')

export default function WelcomeTour({ data, meId, role, onClose, onStart, onOpenMap }: {
  data: TreeData | undefined
  meId: string | null
  role: Role
  onClose: () => void
  /** "Get started": close and go to the home page, where the Getting started card is. */
  onStart: () => void
  onOpenMap: (() => void) | null
}) {
  const graph = useMemo(() => (data ? buildGraph(data) : null), [data])
  const cast = useMemo(() => {
    const founders = graph ? foundersOf(graph) : []
    const kids = graph && founders[0] ? graph.childrenOf(founders[0].id).slice(0, 4) : []
    const parentAt = Math.max(0, kids.findIndex((k) => graph!.childrenOf(k.id).length > 0))
    const grandkids = graph && kids[parentAt] ? graph.childrenOf(kids[parentAt].id).slice(0, 3) : []
    const all = graph ? [...graph.people.values()] : []
    // Faces for the opening: the founders, then anyone with a portrait, then whoever is left.
    const faces = [...new Set([...founders, ...all.filter((p) => p.photo_path), ...kids, ...grandkids, ...all])].slice(0, 10)
    return { founders, kids, grandkids, parentAt, faces }
  }, [graph])
  const me = (meId && graph?.people.get(meId)) || null
  const beats = useMemo(() => script(graph, role, !!me), [graph, role, me])
  const starts = useMemo(() => beats.map((_, i) => beats.slice(0, i).reduce((a, b) => a + b.ms, 0)), [beats])
  const total = starts[starts.length - 1] + beats[beats.length - 1].ms

  const [t, setT] = useState(0) // milliseconds played
  const [paused, setPaused] = useState(false)
  const [sound, setSound] = useState(false)
  const done = t >= total
  const at = done ? beats.length - 1 : Math.max(0, starts.findLastIndex((s) => t >= s))
  const beat = beats[at]
  const chapter = beat.chapter
  const playBtn = useRef<HTMLButtonElement>(null)
  const endBtn = useRef<HTMLButtonElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const reduced = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, [])

  // The canvas is scaled to the picture's width; phones get the taller canvas.
  const stage = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = stage.current!
    const measure = () => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const wide = width >= 520
  const [W, H] = wide ? [960, 540] : [540, 600]

  // The clock. A hidden tab doesn't count (frames stop, and a long gap is clamped).
  useEffect(() => {
    if (paused || done) return
    let raf = 0
    let prev = performance.now()
    const tick = (now: number) => {
      // The first frame's time can be a touch earlier than when the clock started: never run backwards.
      const dt = Math.max(0, Math.min(now - prev, 100))
      prev = now
      setT((x) => Math.min(x + dt, total))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [paused, done, total])

  // The music: it stops with Pause and with a hidden tab, and is put in step with the picture only when it
  // starts or the member jumps. It is never nudged while playing: on phones each nudge is an audible gap.
  const now = useRef(0)
  now.current = t
  const cue = (ms: number) => { const a = audio.current; if (a && sound) a.currentTime = ms / 1000 }
  useEffect(() => {
    const a = audio.current
    if (!a) return
    const run = () => {
      if (!sound || paused || document.hidden) { a.pause(); return }
      if (a.paused) {
        a.currentTime = now.current / 1000
        a.play().catch(() => setSound(false))
      }
    }
    run()
    document.addEventListener('visibilitychange', run)
    return () => document.removeEventListener('visibilitychange', run)
  }, [sound, paused])

  const activeChapters = useMemo(() => CHAPTERS.map((c, i) => ({ ...c, id: i })).filter((c) => beats.some((b) => b.chapter === c.id)), [beats])
  const jump = (ch: number) => { const idx = beats.findIndex((b) => b.chapter === ch); if (idx < 0) return; const to = starts[idx]; setT(to); cue(to); setPaused(false) }
  const replay = () => { setT(0); cue(0); setPaused(false); playBtn.current?.focus() }
  useEffect(() => { playBtn.current?.focus() }, [])
  useEffect(() => { if (done) endBtn.current?.focus() }, [done])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') {
        const pos = activeChapters.findIndex((c) => c.id === chapter)
        if (pos >= 0 && pos < activeChapters.length - 1) jump(activeChapters[pos + 1].id)
      } else if (e.key === 'ArrowLeft') {
        const pos = activeChapters.findIndex((c) => c.id === chapter)
        const curStart = starts[beats.findIndex((b) => b.chapter === chapter)] ?? 0
        const targetPos = Math.max(0, pos - (t - curStart < 1500 ? 1 : 0))
        if (activeChapters[targetPos]) jump(activeChapters[targetPos].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
  const L = reduced ? beat.ms : t - starts[at]
  const last = at === beats.length - 1
  // Each scene dissolves into the next; close-ups also fade in (the word cards bring their own words in).
  const out = last || reduced ? 0 : tw(L, beat.ms - 280, beat.ms)
  const show = Math.min(beat.shot && !reduced ? tw(L, 0, 240) : 1, 1 - out)
  const ctx: Ctx = { L, wide, graph, me, role, ...cast }
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/50 p-4">
      <div role="dialog" aria-modal="true" aria-label="Welcome to the Sim Family Tree" className="wt-panel w-full max-w-3xl overflow-hidden rounded-xl bg-white shadow-sheet">
        {/* The picture. Tapping it pauses, like a video. */}
        <div ref={stage} className={`relative w-full overflow-hidden bg-paper ${wide ? 'aspect-video' : 'aspect-[9/10]'} ${paused ? 'wt-paused' : ''}`} onClick={() => !done && setPaused((p) => !p)}>
          {width > 0 && (
            <div key={at} aria-hidden="true" className="absolute top-0 left-0 origin-top-left" style={{ width: W, height: H, transform: `scale(${width / W})`, opacity: show, filter: out > 0 ? `blur(${out * 8}px)` : undefined }}>
              {beat.draw(ctx)}
            </div>
          )}
          {!sound && !done && at < 2 && (
            <button className="wt-in absolute top-3 right-3 flex min-h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3 text-[14px] text-ink shadow-float hover:bg-moss-light" style={d(900)} onClick={(e) => { e.stopPropagation(); setSound(true) }}>
              <Volume2 size={16} className="text-moss" /> Turn on music
            </button>
          )}
          {paused && !done && <span className="absolute inset-0 flex items-center justify-center bg-paper/40" aria-hidden="true"><span className="flex h-14 w-14 items-center justify-center rounded-full bg-moss/90 text-cream"><Play size={26} className="ml-1" /></span></span>}
          {done && (
            <div className="wt-in absolute inset-x-0 bottom-[14%] flex flex-col items-center gap-3 px-4">
              <button ref={endBtn} className="btn-primary min-h-11 px-6 text-[16px]" onClick={(e) => { e.stopPropagation(); onStart() }}>Get started</button>
              <div className="flex flex-wrap justify-center gap-2">
                {onOpenMap && <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); onOpenMap() }}>Open the map</button>}
                <button className="btn-ghost" onClick={(e) => { e.stopPropagation(); replay() }}><RotateCcw size={15} /> Watch again</button>
              </div>
              <p className="text-center text-[14px] text-ink-mute">You can watch this again any time from the home page.</p>
            </div>
          )}
        </div>

        {/* What each part says, read out by screen readers as it begins. */}
        <p key={chapter} aria-live="polite" className="sr-only">{CHAPTERS[chapter].say}</p>
        <audio ref={audio} src={music} preload="none" />

        <div className="flex items-center gap-2 border-t border-line px-3 py-2.5 sm:gap-3 sm:px-4">
          <button ref={playBtn} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-moss hover:bg-moss-light"
            aria-label={done ? 'Watch again' : paused ? 'Play' : 'Pause'} onClick={() => (done ? replay() : setPaused((p) => !p))}>
            {done ? <RotateCcw size={19} /> : paused ? <Play size={19} /> : <Pause size={19} />}
          </button>
          <div className="flex flex-1 gap-1 sm:gap-1.5">
            {activeChapters.map((c, idx) => {
              const firstBeat = beats.findIndex((b) => b.chapter === c.id)
              const from = starts[firstBeat]
              const len = beats.filter((b) => b.chapter === c.id).reduce((a, b) => a + b.ms, 0)
              const fill = len > 0 ? Math.max(0, Math.min(1, (t - from) / len)) : 0
              return (
                <button key={c.id} className="group flex h-10 flex-1 items-center" title={c.title} aria-label={`Part ${idx + 1}: ${c.title}`} aria-current={c.id === chapter ? 'step' : undefined} onClick={() => jump(c.id)}>
                  <span className="h-1.5 w-full overflow-hidden rounded-full bg-line group-hover:bg-field">
                    <span className="block h-full rounded-full bg-moss" style={{ width: `${fill * 100}%` }} />
                  </span>
                </button>
              )
            })}
          </div>
          <span className="hidden w-[4.5rem] shrink-0 text-right text-[13px] tabular-nums text-ink-mute sm:block" aria-hidden="true">{clock(t)} / {clock(total)}</span>
          <button className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-moss hover:bg-moss-light" aria-pressed={sound} aria-label="Music" title={sound ? 'Turn the music off' : 'Turn the music on'} onClick={() => setSound((s) => !s)}>
            {sound ? <Volume2 size={19} /> : <VolumeX size={19} />}
          </button>
          <button className="shrink-0 text-[15px] text-ink-mute underline underline-offset-4 hover:text-moss" onClick={onClose}>{done ? 'Close' : 'Skip'}</button>
        </div>
      </div>
    </div>
  )
}

/** The running order. Scenes that need the tree are left out when there isn't one yet. */
function script(graph: Graph | null, role: Role, linked: boolean): Beat[] {
  const out: Beat[] = [
    { ms: 2800, chapter: 0, draw: (c) => <Words c={c} lines={['Every family', 'has a story.']} dim={1} /> },
    { ms: 3800, chapter: 0, draw: (c) => <BookScene c={c} /> },
    { ms: 3200, chapter: 0, draw: (c) => <LogoScene c={c} /> },
  ]
  if (graph && graph.people.size > 0) out.push({ ms: 4600, chapter: 0, draw: (c) => <CountScene c={c} /> })
  out.push({ ms: 2600, chapter: 0, draw: (c) => <Words c={c} lines={['Here’s how to find', 'your way around.']} dim={2} /> })
  if (graph && graph.people.size > 0) {
    out.push(
      { ms: 1800, chapter: 1, draw: (c) => <Words c={c} lines={['Open the map']} /> },
      { ms: 7600, chapter: 1, shot: true, draw: (c) => <MapScene c={c} /> },
      { ms: 1800, chapter: 2, draw: (c) => <Words c={c} lines={['Find anyone']} /> },
      { ms: 6200, chapter: 2, shot: true, draw: (c) => <PeopleScene c={c} /> },
    )
  }
  out.push(
    { ms: 1900, chapter: 3, draw: (c) => <Words c={c} lines={linked ? ['You’re on', 'the map'] : ['Find yourself']} /> },
    { ms: 6000, chapter: 3, shot: true, draw: (c) => <YouScene c={c} /> },
    { ms: 1900, chapter: 4, draw: (c) => <Words c={c} lines={role === 'viewer' ? ['Know something', 'we’re missing?'] : ['Add what', 'you know']} /> },
    { ms: 6000, chapter: 4, shot: true, draw: (c) => <AddScene c={c} /> },
    { ms: 7000, chapter: 5, shot: true, draw: (c) => <AroundScene c={c} /> },
    { ms: 2600, chapter: 5, draw: (c) => <Words c={c} lines={['Welcome to', 'the family.']} dim={2} high /> },
  )
  return out
}

/** A card of big words that arrive one at a time. The last `dim` words are quieter, like an aside. */
function Words({ c, lines, dim = 0, high }: { c: Ctx; lines: string[]; dim?: number; high?: boolean }) {
  const count = lines.join(' ').split(' ').length
  let n = 0
  return (
    <div className={`flex h-full w-full flex-col items-center justify-center px-10 text-center font-medium tracking-tight text-ink ${high ? (c.wide ? 'pb-[30%]' : 'pb-[42%]') : ''}`} style={{ fontSize: c.wide ? 72 : 54, lineHeight: 1.08 }}>
      {lines.map((line, i) => (
        <div key={i}>
          {line.split(' ').map((w, j) => {
            const k = n++
            return <span key={j} className={`wt-word inline-block ${k >= count - dim ? 'text-ink-mute' : ''}`} style={{ ...d(120 + k * 130), marginRight: '.24em' }}>{w}</span>
          })}
        </div>
      ))}
    </div>
  )
}

/** "Ours began with a book", over the archive illustration. */
function BookScene({ c }: { c: Ctx }) {
  const up = tw(c.L, 500, 1800)
  return (
    <div className="relative h-full w-full">
      <div className="absolute inset-x-0 top-0 h-[52%]"><Words c={c} lines={['Ours began', 'with a book.']} dim={2} /></div>
      <img src={`${import.meta.env.BASE_URL}art/family-archive-640.webp`} alt="" className="art-fade absolute left-1/2 object-contain"
        style={{ width: c.wide ? 460 : 400, bottom: c.wide ? -40 : 10, opacity: up, transform: `translate(-50%, ${(1 - up) * 40}px) scale(${1 + c.L / 60000})` }} />
      <p className="wt-in absolute inset-x-0 text-center text-ink-soft" style={{ ...d(1700), top: c.wide ? '47%' : '44%', fontSize: c.wide ? 24 : 22 }}>Bernard’s family book, 2007</p>
    </div>
  )
}

/** The tree grows, then the name opens out beside it. */
function LogoScene({ c }: { c: Ctx }) {
  // The splash's tree, with its classes renamed to this tour's animations.
  const tree = TREE.replace(/class="leaf" style="--delay:(\d+)ms"/g, 'class="wt-leaf" style="--d:$1ms"').replace('class="trunk"', 'class="wt-trunk"')
  const open = tw(c.L, 1000, 1800)
  const size = c.wide ? 132 : 96
  return (
    <div className="flex h-full w-full flex-col items-center justify-center">
      <div className="flex items-center">
        <div style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: tree.replace('<svg ', `<svg width="${size}" height="${size}" `) }} />
        <div className="overflow-hidden whitespace-nowrap font-medium tracking-tight text-moss" style={{ fontSize: c.wide ? 68 : 44, maxWidth: open * 560, opacity: open, paddingLeft: open * 14 }}>Sim Family Tree</div>
      </div>
      <p className="wt-in mt-5 text-ink-soft" style={{ ...d(1900), fontSize: c.wide ? 28 : 24 }}>Everyone in the family, in one place.</p>
    </div>
  )
}

const RING_WIDE: [number, number, number][] = [[110, 96, 84], [288, 56, 60], [690, 52, 66], [856, 110, 80], [78, 300, 64], [222, 452, 76], [748, 456, 70], [884, 310, 60], [456, 484, 56], [560, 40, 52]]
const RING_PHONE: [number, number, number][] = [[78, 104, 76], [206, 58, 58], [342, 66, 64], [468, 118, 72], [70, 492, 66], [200, 540, 58], [338, 532, 62], [466, 482, 74]]

/** The count runs up to the size of the family, with its faces gathered round. */
function CountScene({ c }: { c: Ctx }) {
  const size = c.graph?.people.size ?? 0
  const gens = c.graph && c.founders[0] ? generationsBelow(c.graph, c.founders[0]) : 0
  const n = Math.round(size * (1 - Math.pow(1 - Math.min(1, Math.max(0, (c.L - 300) / 2200)), 3)))
  const ring = c.wide ? RING_WIDE : RING_PHONE
  return (
    <div className="relative h-full w-full">
      {c.faces.slice(0, ring.length).map((p, i) => {
        const [x, y, s] = ring[i]
        return (
          <div key={p.id} className="absolute" style={{ left: x - s / 2, top: y - s / 2, transform: `translateY(${Math.sin(c.L / 900 + i * 1.7) * 5}px)` }}>
            <div className="wt-pop rounded-full shadow-card" style={d(150 + i * 110)}><Avatar person={p} size={s} /></div>
          </div>
        )
      })}
      <div className="flex h-full w-full flex-col items-center justify-center text-center">
        {c.founders.length > 0 && <span className="wt-in rounded-full border border-line bg-white px-4 py-1 text-ink-soft" style={{ ...d(200), fontSize: c.wide ? 22 : 20 }}>Starting with {c.founders.map(first).join(' and ')}</span>}
        <span className="font-medium tabular-nums tracking-tight text-ink" style={{ fontSize: c.wide ? 168 : 136, lineHeight: 1.05 }}>{n}</span>
        <span className="wt-in text-ink-soft" style={{ ...d(500), fontSize: c.wide ? 34 : 28 }}>people{gens > 1 ? ` across ${WORDS[gens] ?? gens} generations` : ''}</span>
      </div>
    </div>
  )
}

/** A close-up: the picture in a frame with a line or two about it (beside it on wide screens, under it on phones). */
function Shot({ c, title, caption, children }: { c: Ctx; title: string; caption: ReactNode; children: ReactNode }) {
  const frame = <div className="relative h-[400px] w-[500px] shrink-0 overflow-hidden rounded-xl border border-line bg-white shadow-card">{children}</div>
  return c.wide ? (
    <div className="flex h-full w-full items-center justify-center gap-11 px-10">
      <div className="w-[330px]">
        <p className="font-medium tracking-tight text-moss" style={{ fontSize: 40, lineHeight: 1.1 }}>{title}</p>
        <div className="mt-4 text-ink-soft" style={{ fontSize: 25, lineHeight: 1.3, minHeight: 130 }}>{caption}</div>
      </div>
      {frame}
    </div>
  ) : (
    <div className="flex h-full w-full flex-col items-center justify-center gap-4 px-5">
      {frame}
      <div className="w-full text-center text-ink-soft" style={{ fontSize: 26, lineHeight: 1.25, minHeight: 100 }}>{caption}</div>
    </div>
  )
}

/** One line of a caption at a time: the one whose moment has come. */
function Lines({ L, lines }: { L: number; lines: [number, ReactNode][] }) {
  const i = Math.max(0, lines.findLastIndex(([from]) => L >= from))
  return <p key={i} className="wt-in">{lines[i][1]}</p>
}

/** The pointer, and the ring it leaves when it taps. */
function Pointer({ L, x, y, taps = [], held }: { L: number; x: number; y: number; taps?: number[]; held?: boolean }) {
  return (
    <>
      {taps.map((at) => {
        const k = (L - at) / 550
        return k > 0 && k < 1 ? <span key={at} className="absolute rounded-full bg-brass-light" style={{ left: x - 22, top: y - 22, width: 44, height: 44, opacity: 0.6 * (1 - k), transform: `scale(${0.3 + k})` }} /> : null
      })}
      <svg width="26" height="26" viewBox="0 0 24 24" className="absolute" style={{ left: x - 4, top: y - 3, transform: held ? 'scale(.86)' : undefined }}>
        <path d="M5 3l14 7.5-6.2 1.6L11 18.5z" className="fill-ink stroke-white" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </>
  )
}

const TINT = ['fill-sage', 'fill-honey', 'fill-clay']

/** The map: drag across it, zoom in, tap a card and their note comes up, as on the real one. */
function MapScene({ c }: { c: Ctx }) {
  const { L, founders, kids, grandkids, parentAt } = c
  const kidX = (i: number) => 250 + (i - (kids.length - 1) / 2) * 118
  const px = kids.length ? kidX(parentAt) : 250
  // The grandchildren sit under their parent, nudged sideways as a group if they'd run off the edge.
  const span = ((grandkids.length - 1) / 2) * 118
  const gx = Math.min(438 - span, Math.max(62 + span, px))
  const grandX = (i: number) => gx + (i - (grandkids.length - 1) / 2) * 118
  const who = grandkids[0] ?? kids[0] ?? founders[0]
  const [tx, ty] = grandkids[0] ? [grandX(0), 290] : kids[0] ? [kidX(0), 180] : [190, 60]
  // The camera: a look across (the drag), then in towards the person who gets tapped.
  const cx = key(L, [[900, 250], [1800, 318], [2700, 250], [3000, 250], [4700, tx]])
  const cy = key(L, [[3000, 165], [4700, ty]])
  const s = key(L, [[3000, 0.92], [4700, 1.5]])
  const chosen = L > 5500
  const card = (p: Person, x: number, y: number, gen: number, w = 104) => {
    const on = chosen && p.id === who?.id
    return (
      <g key={p.id}>
        <rect x={x - w / 2} y={y - 20} width={w} height={40} rx={7} className={on ? 'fill-moss stroke-moss' : 'fill-white stroke-line'} strokeWidth={1.25} />
        <circle cx={x - w / 2 + 20} cy={y} r={11} className={TINT[gen]} />
        <text x={x - w / 2 + 38} y={y + 5} fontSize={14} className={on ? 'fill-cream' : 'fill-ink'}>{first(p).slice(0, 9)}</text>
      </g>
    )
  }
  const lines = 'stroke-sage'
  const rel = who && (relationTo(c.graph!, c.me?.id, who) || (who.birth_date ? `born ${who.birth_date}` : 'Tap to open their page'))
  return (
    <Shot c={c} title="The map" caption={<Lines L={L} lines={[[0, 'Everyone is here. Drag to move around.'], [2900, 'Pinch or scroll to zoom in.'], [4900, 'Tap anyone to see who they are.']]} />}>
      <svg viewBox="0 0 500 400" className="h-full w-full bg-paper">
        <g transform={`translate(250 200) scale(${s}) translate(${-cx} ${-cy})`}>
          <g fill="none" strokeWidth={1.5} className={lines}>
            {founders.length > 1 && <line x1={190} y1={60} x2={310} y2={60} />}
            {kids.length > 0 && <path d={`M250 ${founders.length > 1 ? 60 : 80}V130M${kidX(0)} 130H${kidX(kids.length - 1)}${kids.map((_, i) => `M${kidX(i)} 130V160`).join('')}`} />}
            {grandkids.length > 0 && <path d={`M${px} 200V240M${grandX(0)} 240H${grandX(grandkids.length - 1)}${grandkids.map((_, i) => `M${grandX(i)} 240V270`).join('')}`} />}
          </g>
          {founders[0] && card(founders[0], founders.length > 1 ? 190 : 250, 60, 0, 112)}
          {founders[1] && card(founders[1], 310, 60, 0, 112)}
          {kids.map((p, i) => card(p, kidX(i), 180, 1))}
          {grandkids.map((p, i) => card(p, grandX(i), 290, 2))}
        </g>
      </svg>
      {chosen && who && (
        <div className="wt-in absolute bottom-3 left-3 flex items-center gap-3 rounded-lg border border-line bg-white py-2.5 pr-5 pl-3 shadow-card">
          <Avatar person={who} size={46} />
          <span><span className="block text-[19px] leading-tight text-ink">{fullName(who)}</span><span className="block text-[16px] italic text-brass">{rel}</span></span>
        </div>
      )}
      <Pointer L={L} held={L > 900 && L < 2700} taps={[5300]}
        x={key(L, [[200, 420], [900, 300], [1800, 236], [2700, 300], [4700, 330], [5200, 262]])}
        y={key(L, [[200, 350], [900, 230], [1800, 226], [2700, 230], [4700, 250], [5200, 212]])} />
    </Shot>
  )
}

/** The People list: a name is typed, the list narrows to it, and a tap opens that page. */
function PeopleScene({ c }: { c: Ctx }) {
  const { L, founders, kids, grandkids } = c
  const find = kids[1] ?? kids[0] ?? founders[0] ?? c.faces[0]
  const rows = [...new Set([founders[0], kids[0], find, grandkids[0], ...c.faces].filter((p): p is Person => !!p))].slice(0, 4)
  const at = rows.indexOf(find)
  const word = first(find)
  const typed = word.slice(0, Math.round(word.length * Math.min(1, Math.max(0, (L - 900) / 1300))))
  const gone = tw(L, 2500, 3000) // the other rows fold away
  const picked = L > 4500
  return (
    <Shot c={c} title="People" caption={<Lines L={L} lines={[[0, 'The whole family as a list, grouped like the book.'], [900, 'Search by name.'], [3300, 'Then tap to open their page.']]} />}>
      <div className="flex h-full flex-col px-6 pt-5">
        <p className="text-[26px] font-medium text-ink">People</p>
        <div className="mt-2.5 flex h-12 items-center gap-2.5 rounded border border-field px-3.5 text-[20px] text-ink">
          <Search size={20} className="text-ink-mute" />
          {typed ? <span>{typed}</span> : <span className="text-ink-mute">Search by name</span>}
          {L > 700 && L < 3000 && <span className="-ml-2 h-6 w-px bg-moss" style={{ opacity: Math.floor(L / 400) % 2 ? 0 : 1 }} />}
        </div>
        <div className="mt-3">
          {rows.map((p, i) => {
            const k = i === at ? 1 : 1 - gone
            const rel = relationTo(c.graph!, c.me?.id, p)
            return (
              <div key={p.id} className={`flex items-center gap-3 overflow-hidden rounded-md px-2.5 ${i === at && picked ? 'bg-moss-light' : ''}`} style={{ height: 62 * k, opacity: k }}>
                <Avatar person={p} size={42} />
                <span className="flex-1 truncate text-[20px] text-ink">{fullName(p)}</span>
                <span className="text-[17px] italic text-brass">{rel ?? (p.birth_date ? `born ${p.birth_date}` : '')}</span>
              </div>
            )
          })}
        </div>
      </div>
      <Pointer L={L} taps={[4400]} x={key(L, [[3200, 430], [4200, 210]])} y={key(L, [[3200, 350], [4200, 170]])} />
    </Shot>
  )
}

const ROLES = [/grand(father|mother|parent)$/, /(uncle|aunt)$/, /cousin$/]
const EXAMPLES = ['your grandmother', 'your aunt', 'your cousin']

/** Your card gets its brass "You" tag, then how three relatives are related to you. Real ones once you're linked. */
function YouScene({ c }: { c: Ctx }) {
  const { L, me, graph } = c
  const relatives = useMemo(() => {
    if (!me || !graph) return EXAMPLES.map((rel) => ({ rel, name: '' }))
    const rels = [...graph.people.values()].map((p) => ({ p, rel: relationTo(graph, me.id, p) }))
    // For each kind, the closest one: "your grandmother" before "your great-grandmother", "your cousin" before "your second cousin".
    return ROLES.map((re, i) => {
      const best = rels.filter((r) => r.rel && re.test(r.rel)).sort((a, b) => a.rel!.length - b.rel!.length)[0]
      return best ? { rel: best.rel!, name: first(best.p) } : { rel: EXAMPLES[i], name: '' }
    })
  }, [me, graph])
  // Not linked yet: the pointer taps "This is me" first.
  const tap = me ? -1 : 1700
  const you = me ? 500 : 2300
  const tag = (i: number, cls: string) => L > you + 500 + i * 250 && (
    <span className={`wt-in absolute w-[150px] text-center text-[19px] leading-tight ${cls}`}>
      {relatives[i].name && <span className="block text-ink">{relatives[i].name}</span>}
      <span className="italic text-brass">{relatives[i].rel}</span>
    </span>
  )
  return (
    <Shot c={c} title={me ? 'You’re on the map' : 'This is me'} caption={me
      ? <Lines L={L} lines={[[0, <>Your card is marked <b className="font-medium text-ink">You</b>.</>], [1900, 'Every page says how that person is related to you.']]} />
      : <Lines L={L} lines={[[0, <>Look yourself up and tap <b className="font-medium text-ink">This is me</b>.</>], [2400, 'Once we’ve confirmed it, the map starts from you.'], [4200, 'And every page says how that person is related to you.']]} />}>
      <div className="relative h-full w-full bg-paper">
        {tag(0, 'top-[52px] left-[175px]')}{tag(1, 'top-[176px] left-[8px]')}{tag(2, 'top-[176px] left-[342px]')}
        {L > you + 500 && (
          <svg viewBox="0 0 500 400" className="absolute inset-0 h-full w-full" fill="none">
            <path d="M250 112V150M160 198H178M322 198H340" pathLength={1} className="wt-draw stroke-sage" strokeWidth={1.5} />
          </svg>
        )}
        <div className="absolute top-[152px] left-1/2 w-[150px] -translate-x-1/2">
          <div className="wt-pop relative flex flex-col items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-3 shadow-card">
            {me ? <Avatar person={me} size={48} /> : <span className="flex h-12 w-12 items-center justify-center rounded-full bg-moss-light text-moss"><UserRound size={24} /></span>}
            <span className="max-w-full truncate text-[19px] text-ink">{me ? fullName(me) : 'Your name'}</span>
            {L > you && <span className="wt-pop absolute -top-3 -right-3 rounded-full bg-brass px-2.5 py-0.5 text-[15px] font-medium text-cream">You</span>}
          </div>
          {!me && L < you && <span className="wt-in mt-3 flex h-10 items-center justify-center rounded bg-moss text-[17px] font-medium text-cream" style={d(500)}>This is me</span>}
        </div>
      </div>
      {!me && <Pointer L={L} taps={[tap]} x={key(L, [[500, 420], [1500, 262]])} y={key(L, [[500, 360], [1500, 300]])} />}
    </Shot>
  )
}

/** The things relatives can add, one after another, then what happens to them. */
function AddScene({ c }: { c: Ctx }) {
  const { L, role } = c
  const [button, after] = role === 'viewer' ? ['Ask us to turn on adding', 'We’ll switch it on for you'] : role === 'admin' ? ['Save', 'Goes in straight away'] : ['Send for review', 'We look it over, then it goes in']
  const row = (from: number, icon: ReactNode, what: string, eg: string) => L > from && (
    <div className="wt-in flex items-center gap-3.5 rounded-lg border border-line bg-white px-4 py-3">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-moss-light text-moss">{icon}</span>
      <span><span className="block text-[21px] leading-tight text-ink">{what}</span><span className="block text-[17px] text-ink-mute">{eg}</span></span>
    </div>
  )
  const sent = L > 4300
  return (
    <Shot c={c} title={role === 'viewer' ? 'Just ask us' : 'Add what you know'} caption={role === 'viewer'
      ? <Lines L={L} lines={[[0, 'Your account can look around for now.'], [2600, 'If you’d like to add photos, dates or stories, ask us and we’ll turn that on.']]} />
      : <Lines L={L} lines={[[0, 'Know a date, remember a story, or have an old photo? Add it on anyone’s page.'], [3300, role === 'admin' ? 'Your changes go in straight away, and you can undo any of them.' : 'We look over every change first, so don’t worry about getting something wrong.']]} />}>
      <div className="flex h-full flex-col gap-2.5 bg-paper px-6 pt-6">
        {row(300, <Camera size={22} />, 'An old photo', 'From an album or a shoebox')}
        {row(1000, <CalendarDays size={22} />, 'A date or a place', 'Even a rough one, like “about 1950”')}
        {row(1700, <PenLine size={22} />, 'A story', 'How they met, what they were like')}
        {L > 2500 && (sent
          ? <p key="sent" className="wt-in mt-2 flex h-12 items-center justify-center gap-2 text-[20px] text-moss"><Check size={22} /> {after}</p>
          : <span key="send" className="wt-in mt-2 flex h-12 items-center justify-center self-center rounded bg-moss px-7 text-[19px] font-medium text-cream">{button}</span>)}
      </div>
      <Pointer L={L} taps={[4100]} x={key(L, [[2800, 440], [3900, 268]])} y={key(L, [[2800, 250], [3900, 348]])} />
    </Shot>
  )
}

const PLACES: [ReactNode, string, string][] = [
  [<GitFork size={22} />, 'Map', 'The whole family on one chart'],
  [<Users size={22} />, 'People', 'Everyone as a list, with search'],
  [<BookMarked size={22} />, 'Sources', 'Where each fact came from'],
  [<Newspaper size={22} />, 'News', 'What’s new in the family'],
  [<LifeBuoy size={22} />, 'Help', 'Stuck? Send us a message'],
]

/** Where things are: the site's header, and each place lit up in turn. */
function AroundScene({ c }: { c: Ctx }) {
  const on = Math.min(PLACES.length - 1, Math.max(0, Math.floor((c.L - 500) / 1250)))
  return (
    <Shot c={c} title="Where things are" caption={<Lines L={c.L} lines={[[0, c.wide ? 'Map, People and Sources are the tabs on the family’s pages.' : 'Map, People and Sources are the tabs along the bottom.'], [4200, c.wide ? 'News and Help are at the top of every page.' : 'News and Help are under Menu.']]} />}>
      <div className="flex h-full flex-col bg-paper">
        <div className="flex h-14 shrink-0 items-center gap-2.5 bg-moss px-5 text-[21px] font-medium text-cream"><img src={treeMarkLight} alt="" width={28} height={28} />Sim Family Tree</div>
        <div className="flex flex-1 flex-col justify-center gap-1.5 px-5">
          {PLACES.map(([icon, name, what], i) => (
            <div key={name} className={`flex items-center gap-3.5 rounded-lg border px-4 py-2 transition-colors duration-300 ${i === on ? 'border-brass-light bg-white shadow-float' : 'border-transparent'}`}>
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-300 ${i === on ? 'bg-moss text-cream' : 'bg-moss-light text-moss'}`}>{icon}</span>
              <span className="w-[92px] text-[21px] font-medium text-ink">{name}</span>
              <span className="text-[18px] text-ink-soft">{what}</span>
            </div>
          ))}
        </div>
      </div>
    </Shot>
  )
}
