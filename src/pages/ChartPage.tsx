import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowDownFromLine, ArrowRightFromLine, BookOpen, ArrowUpToLine, ChevronsDownUp, ChevronsUpDown, GitFork, Minus, Plus, Search, TreeDeciduous, UserRound, X } from 'lucide-react'
import { useTree, useTreeData } from '../lib/queries'
import { buildGraph } from '../lib/graph'
import TreeCanvas, { type LayoutInfo, type Orient, type TreeCanvasHandle } from '../components/TreeCanvas'
import PersonSpotlight from '../components/PersonSpotlight'
import PersonPicker, { personHint } from '../components/PersonPicker'
import Modal from '../components/Modal'
import { useCanEdit, useIsAdmin, useMeId } from '../lib/profile'
import EmptyState from '../components/EmptyState'
import IntroPane from '../components/IntroPane'
import BotanicalBackdrop from '../components/BotanicalBackdrop'
import { toast } from '../lib/toast'
import { fullName } from '../lib/dates'

// The 3D tree (and Three.js with it) downloads only when someone opens it.
const TreeCanvas3D = lazy(() => import('../components/TreeCanvas3D'))
type View = 'map' | '3d'

export default function ChartPage() {
  const { treeId = '', personId } = useParams()
  const nav = useNavigate()
  const { data, error } = useTreeData(treeId)
  const { data: tree } = useTree(treeId)
  const graph = useMemo(() => (data ? buildGraph(data) : null), [data])
  const canvas = useRef<TreeCanvasHandle | null>(null)
  const [picking, setPicking] = useState(false)
  const [info, setInfo] = useState<LayoutInfo>({ generations: 0, people: 0, collapsed: 0 })
  const [introOpen, setIntroOpen] = useState(false)
  // Map orientation: the book's top-down chart on wide screens; generations flowing left to right (siblings stacked) on phones. Remembered per device once chosen.
  const [orient, setOrient] = useState<Orient>(() => {
    try { const s = localStorage.getItem('sft-orient'); if (s === 'down' || s === 'right') return s } catch { /* ignore */ }
    return window.innerHeight > window.innerWidth ? 'right' : 'down' // a screen held upright (phones, tablets in portrait) gets the tall shape
  })
  // Map or 3D tree, remembered per device. Everyone starts on the map.
  const [view, setViewState] = useState<View>(() => { try { return localStorage.getItem('sft-view') === '3d' ? '3d' : 'map' } catch { return 'map' } })
  // A one-time note by the switch, so relatives notice the 3D tree. Gone once they open it or close the note.
  const [intro, setIntro] = useState(() => { try { return !localStorage.getItem('sft-3d-intro') } catch { return false } })
  const closeIntro = () => { setIntro(false); try { localStorage.setItem('sft-3d-intro', '1') } catch { /* ignore */ } }
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem('sft-view', v) } catch { /* ignore */ } if (v === '3d') closeIntro() }
  const fail3d = (reason: 'webgl' | 'empty') => {
    setView('map')
    toast('error', 'Back to the map', reason === 'webgl' ? 'This device or browser can’t show the 3D tree.' : 'The 3D tree grows from the founding couple, and there isn’t one in this tree yet.')
  }
  const offTree = (id: string) => {
    const p = graph?.people.get(id)
    setView('map')
    toast('review', p ? `${fullName(p)} is on the map` : 'Shown on the map', 'The 3D tree shows the founders’ line, so this relative appears on the map instead.')
  }
  const turn = () => { const next: Orient = orient === 'down' ? 'right' : 'down'; setOrient(next); try { localStorage.setItem('sft-orient', next) } catch { /* ignore */ } }

  // The foreword opens from the note on the map (and the home page's Getting started card); it no longer pops up by itself.
  const selected = personId && graph ? graph.people.get(personId) ?? null : null
  const canEdit = useCanEdit()
  const isAdmin = useIsAdmin()
  const myId = useMeId()
  const meId = myId && graph?.people.has(myId) ? myId : null

  // Also on switching views, so the selected person stays in sight in the view just opened.
  useEffect(() => { if (personId && graph) requestAnimationFrame(() => canvas.current?.zoomTo(personId)) }, [personId, graph, view])

  const select = (id: string | null) => nav(id ? `/trees/${treeId}/chart/${id}` : `/trees/${treeId}/chart`, { replace: true })

  if (error) return <p className="p-6 text-danger">Couldn’t load the map: {error.message}</p>
  if (!data || !graph) return <p className="p-6 text-ink-mute">Loading…</p>
  if (data.people.length === 0)
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-md">
          <EmptyState art="first-branch" title="No one on the map yet." text="Add the first person, and the map grows as you add their parents, partners and children." action={canEdit ? { label: 'Add your first relative', onClick: () => nav(`/trees/${treeId}/people`) } : undefined} />
        </div>
      </div>
    )

  const words = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
  const ctl = 'flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center hover:bg-paper active:bg-moss-light'

  return (
    <div className="relative h-full overflow-hidden bg-paper">
      <style>{`@keyframes riseIn { from { transform: translateY(12px); opacity: 0 } to { transform: none; opacity: 1 } }`}</style>
      {view === 'map' && <BotanicalBackdrop variant="map" />}
      {view === '3d'
        ? <Suspense fallback={<p className="flex h-full items-center justify-center italic text-ink-mute">Growing the tree…</p>}>
            <TreeCanvas3D graph={graph} selectedId={selected?.id ?? null} meId={meId} onSelect={select} handleRef={canvas} onLayout={setInfo} onFail={fail3d} onMissing={offTree} />
          </Suspense>
        : <TreeCanvas graph={graph} treeId={treeId} orient={orient} selectedId={selected?.id ?? null} meId={meId} startId={personId ? null : meId} onSelect={select} handleRef={canvas} onLayout={setInfo} />}

      {/* Title block + Preface stacked together so they never collide on narrow phones */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 flex max-w-[calc(100vw-200px)] flex-col items-start gap-2 sm:top-5 sm:left-6 sm:max-w-[60%]">
        <div className="grid max-w-full gap-0.5 rounded-md bg-paper/95 px-2 py-1">
          <h1 className="truncate text-[19px] leading-tight text-ink sm:text-[24px]">{tree?.name ?? ''}</h1>
          <p className="text-[13px] leading-snug text-ink-mute sm:text-[15px]">{info.people} {info.people === 1 ? 'person' : 'people'} across {(words[info.generations] ?? String(info.generations)).toLowerCase()} generation{info.generations === 1 ? '' : 's'}</p>
        </div>
        {(tree?.intro || tree?.foreword) && (
          <button onClick={() => setIntroOpen(true)} className="pointer-events-auto flex min-h-10 items-center gap-2 rounded border border-line bg-white px-3 py-1.5 text-left shadow-float transition-colors hover:border-moss active:bg-moss-light sm:px-4 sm:py-3">
            <BookOpen size={17} className="shrink-0 text-moss" />
            <span className="grid gap-0.5 leading-tight">
              <span className="text-[15px] sm:text-[16px]">{tree.foreword && tree.intro ? 'Foreword & Preface' : tree.foreword ? (tree.foreword_title || 'Foreword') : (tree.intro_title || 'Introduction')}</span>
              {[tree.foreword_byline, tree.intro_byline].filter(Boolean).map((b) => <span key={b} className="hidden text-[14px] italic text-ink-mute sm:block">{b}</span>)}
            </span>
            <span className="ml-2 hidden text-[15px] text-brass sm:inline">Read</span>
          </button>
        )}
      </div>

      {/* The view switch (flat map or 3D tree, always labelled) and Find */}
      <div className="absolute top-3 right-3 sm:top-6 sm:right-8 z-10">
        <div className="flex items-center gap-2">
          <div role="radiogroup" aria-label="Show the family as" className="flex rounded-full border border-moss/40 bg-white p-1 shadow-float">
            {([['map', 'Flat map', 'Map', <GitFork key="i" size={16} />], ['3d', '3D tree', '3D', <TreeDeciduous key="i" size={16} />]] as const).map(([v, label, short, icon]) => (
              <button key={v} role="radio" aria-checked={view === v} aria-label={label} title={v === '3d' ? 'See the family as a tree you can turn' : 'See the family as a flat chart'} onClick={() => { if (view !== v) setView(v) }}
                className={`flex min-h-9 items-center gap-1.5 rounded-full px-2.5 text-[15px] transition-colors sm:min-h-8 sm:px-3.5 ${view === v ? 'bg-moss text-cream' : 'text-ink hover:bg-moss-light'}`}>
                {icon}<span className="sm:hidden">{short}</span><span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>
          <button className="flex h-11 w-11 sm:h-10 sm:w-[240px] items-center justify-center sm:justify-start gap-2 rounded-full border border-line bg-white sm:px-4 text-[14px] italic text-ink-mute hover:border-moss" onClick={() => setPicking(true)} aria-label="Find a relative">
            <Search size={15} /> <span className="hidden sm:inline">Find a relative</span>
          </button>
        </div>
      </div>

      {intro && view === 'map' && !selected && (
        <div className="absolute inset-x-3 bottom-16 z-10 rounded-md border border-brass-light bg-white p-3 pr-9 text-[14px] leading-snug text-ink-soft shadow-card sm:inset-x-auto sm:top-[76px] sm:right-[280px] sm:bottom-auto sm:w-[260px]">
          <span className="absolute -top-1.5 right-8 hidden h-3 w-3 rotate-45 border-t border-l border-brass-light bg-white sm:block" aria-hidden="true" />
          <span className="text-ink">New: the 3D tree.</span> Tap <span className="font-medium text-moss">3D</span><span className="hidden font-medium text-moss sm:inline"> tree</span> at the top to see the family grow from the founders, and <span className="font-medium text-moss">Map</span> to come back to this chart.
          <button onClick={closeIntro} className="absolute top-1.5 right-1.5 rounded-full p-1.5 text-ink-mute hover:bg-paper" aria-label="Close this note"><X size={14} /></button>
        </div>
      )}

      <p className="pointer-events-none absolute bottom-6 left-1/2 z-10 hidden -translate-x-1/2 rounded bg-paper/95 px-2 py-0.5 text-[14px] italic text-ink-mute sm:block">{view === '3d' ? 'Drag to turn the tree, scroll to zoom, and select anyone to see them. Flat map, at the top, goes back to the chart.' : 'Drag to move around, scroll to zoom, and fold a branch with the − under a couple.'}</p>

      {/* Zoom controls, above the minimap */}
      <div className={`absolute right-3 bottom-3 sm:right-8 ${view === '3d' ? 'sm:bottom-7' : 'sm:bottom-[160px]'} z-10 flex overflow-hidden rounded border border-line bg-white text-ink shadow-float ${selected ? "hidden sm:flex" : ""}`}>
        {view === 'map' && <>
        <button className={`${ctl} border-r border-line`} title={orient === 'down' ? 'Turn the map: generations left to right' : 'Turn the map: generations top to bottom'} onClick={() => { select(null); turn() }}>{orient === 'down' ? <ArrowRightFromLine size={16} /> : <ArrowDownFromLine size={16} />}</button>
        {info.collapsed > 0
          ? <button className={`${ctl} border-r border-line`} title={`Unfold all branches (${info.collapsed} folded)`} onClick={() => { select(null); canvas.current?.expandAll() }}><ChevronsUpDown size={16} /></button>
          : <button className={`${ctl} border-r border-line`} title="Fold every branch below the first generation" onClick={() => { select(null); canvas.current?.collapseAll() }}><ChevronsDownUp size={16} /></button>}
        </>}
        {meId && <button className={`${ctl} border-r border-line`} title="Show me on the map" aria-label="Show me on the map" onClick={() => { select(null); if (orient === 'down') canvas.current?.zoomTo(meId, window.innerWidth < 640 ? 0.8 : 0.85, 0.62); else canvas.current?.zoomTo(meId, 0.8, 0.4, undefined, Math.max(0.5, 1 - 80 / window.innerWidth)) }}><UserRound size={16} className="text-brass" /></button>}
        <button className={`${ctl} border-r border-line`} title={view === '3d' ? 'See the whole tree' : 'Go to the top of the tree'} aria-label={view === '3d' ? 'See the whole tree' : 'Go to the top of the tree'} onClick={() => { select(null); canvas.current?.fit() }}><ArrowUpToLine size={16} className="text-moss" /></button>
        <button className={`${ctl} border-r border-line`} title="Zoom out" onClick={() => canvas.current?.zoomBy(1 / 1.4)}><Minus size={16} /></button>
        <button className={ctl} title="Zoom in" onClick={() => canvas.current?.zoomBy(1.4)}><Plus size={16} /></button>
      </div>

      {selected && (
        <PersonSpotlight person={selected} graph={graph} treeId={treeId} onClose={() => select(null)} onJump={select} onAddRelative={canEdit ? () => nav(`/trees/${treeId}/people/${selected.id}`) : undefined} glass={view === '3d'} />
      )}
      {introOpen && tree && <IntroPane tree={tree} canEdit={isAdmin} onClose={() => setIntroOpen(false)} />}
      {picking && (
        <Modal title="Find a relative" onClose={() => setPicking(false)}>
          <PersonPicker people={data.people} hint={(p) => personHint(graph, p)} onPick={(p) => { setPicking(false); select(p.id) }} />
        </Modal>
      )}
    </div>
  )
}
