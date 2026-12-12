import { useRef, type TouchEvent } from 'react'
import { Link } from 'react-router-dom'
import { X } from 'lucide-react'
import type { Graph } from '../lib/graph'
import type { Person } from '../lib/types'
import { fullName } from '../lib/dates'
import { useSignedUrl } from '../lib/queries'
import { useMeId } from '../lib/profile'
import { relationTo } from '../lib/kin'

/** Bottom-left spotlight card from the Kinfolk design: disc, name, born line, one-paragraph summary, brass/moss actions. */
export default function PersonSpotlight({ person: p, graph, treeId, onClose, onJump, onAddRelative, glass = false }: {
  person: Person; graph: Graph; treeId: string; onClose: () => void; onJump: (id: string) => void; onAddRelative?: () => void
  /** Frosted glass over the 3D tree, so the branches show softly through the card. */
  glass?: boolean
}) {
  const { data: photo } = useSignedUrl(p.photo_path, '480x0')
  const meId = useMeId()
  const relation = p.id === meId ? 'This is you' : relationTo(graph, meId, p)
  const parents = graph.parentsOf(p.id)
  const partners = (graph.familiesOfParent.get(p.id) ?? []).map((f) => graph.partnerOf(f, p.id)).filter((q): q is Person => !!q)
  const children = graph.childrenOf(p.id)
  const siblings = graph.siblingsOf(p.id)
  const initials = `${p.given_names[0] ?? ''}${p.surname[0] ?? ''}`.toUpperCase() || '?'

  const born = [p.birth_date ? `Born ${p.birth_date}` : null, p.birth_place].filter(Boolean).join(', ')
  const died = !p.is_living && (p.death_date || p.death_place) ? ['Died', p.death_date, p.death_place].filter(Boolean).join(' ').replace('Died ', 'Died ') : null

  // Relationship summary sentence, like "Married to Daniel Reyes, 2017. Two children. One brother."
  const bits: string[] = []
  const fams = graph.familiesOfParent.get(p.id) ?? []
  partners.forEach((q) => { const f = fams.find((f) => f.partner1_id === q.id || f.partner2_id === q.id); bits.push(`${f?.union_type === 'partnership' ? 'Partner of' : 'Married to'} ${fullName(q)}${f?.start_date ? `, ${f.start_date}` : ''}.`) })
  if (children.length) bits.push(`${count(children.length)} ${children.length === 1 ? 'child' : 'children'}.`)
  if (siblings.length) bits.push(`${count(siblings.length)} ${siblings.length === 1 ? 'sibling' : 'siblings'}.`)
  if (parents.length) bits.push(`${parents.length === 1 ? 'Child' : 'Child'} of ${parents.map(fullName).join(' and ')}.`)
  const summary = p.bio ? p.bio : bits.join(' ')

  const dragY = useRef<number | null>(null)
  const onSheetStart = (e: TouchEvent) => { if (e.touches.length === 1) dragY.current = e.touches[0].clientY }
  const onSheetEnd = (e: TouchEvent) => {
    if (dragY.current !== null && e.changedTouches.length === 1 && e.changedTouches[0].clientY - dragY.current > 60) onClose()
    dragY.current = null
  }

  const chip = (q: Person) => (
    <button key={q.id} className="min-h-9 rounded-full border border-line bg-paper px-3 py-1 text-[14px] hover:border-moss hover:bg-moss-light active:bg-moss-light sm:min-h-0 sm:px-2.5 sm:py-0.5 sm:text-[13px]" onClick={() => onJump(q.id)}>{fullName(q)}</button>
  )

  return (
    <aside className={`absolute inset-x-0 bottom-0 z-20 max-h-[65%] overflow-y-auto overscroll-contain rounded-t-2xl border p-4 pb-5 sm:p-5 ${glass ? 'border-white/80 bg-paper/80 backdrop-blur-xl backdrop-saturate-150' : 'border-line bg-white'} shadow-sheet sm:inset-x-auto sm:bottom-7 sm:left-8 sm:max-h-none sm:w-[300px] ${glass ? 'sm:rounded-2xl' : 'sm:rounded-md'} sm:shadow-card`} style={{ animation: 'riseIn .3s cubic-bezier(.2,.8,.2,1)' }}>
      <div className="-mt-2 mb-1 flex justify-center py-2 sm:hidden" onTouchStart={onSheetStart} onTouchEnd={onSheetEnd}>
        <div className="h-1 w-10 rounded-full bg-line" aria-hidden="true" />
      </div>
      <button onClick={onClose} className="absolute top-2 right-2 flex h-10 w-10 items-center justify-center rounded-full text-ink-mute hover:bg-paper active:bg-moss-light sm:h-8 sm:w-8" aria-label="Close"><X size={18} className="sm:h-3.5 sm:w-3.5" /></button>
      <div className="flex items-center gap-3 pr-8">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-moss text-[15px] text-cream">
          {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : initials}
        </span>
        <span className="grid gap-px">
          <span className="text-[18px] leading-tight text-ink">{fullName(p)}</span>
          {relation && <span className="text-[14px] italic text-brass">{relation.replace(/^your /, 'Your ')}</span>}
          <span className="text-[14px] italic text-ink-mute">{born || died || (p.is_living ? 'Living' : 'Dates unknown')}</span>
        </span>
      </div>
      {died && born && <p className="mt-1 text-[14px] italic text-ink-mute">{died}</p>}
      {summary && <p className="mt-3 line-clamp-5 text-[14px] leading-relaxed text-ink-soft">{summary}</p>}
      {(parents.length + partners.length + children.length + siblings.length) > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">{[...parents, ...partners, ...siblings, ...children].map(chip)}</div>
      )}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line pt-2.5 text-[16px] sm:pt-3 sm:text-[15px]">
        <Link to={`/trees/${treeId}/people/${p.id}`} className="inline-flex min-h-10 items-center text-brass underline-offset-4 hover:underline sm:min-h-0">Open profile</Link>
        {onAddRelative && <button className="inline-flex min-h-10 items-center text-moss hover:underline sm:min-h-0" onClick={onAddRelative}>Add or correct details</button>}
      </div>
    </aside>
  )
}

const count = (n: number) => ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'][n] ?? String(n)
