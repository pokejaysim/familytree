import { useMemo, useState, type ReactNode } from 'react'
import type { Graph } from '../lib/graph'
import type { Person } from '../lib/types'
import { displayName, fullName, lifespan } from '../lib/dates'

/** All searchable text for a person: given names, surname, maiden name and nickname. */
export function searchableName(p: Pick<Person, 'given_names' | 'surname' | 'maiden_name' | 'nickname'>): string {
  return [fullName(p), p.maiden_name ?? '', p.nickname ?? ''].join(' ').toLowerCase()
}

/** True when every word in `query` matches somewhere in the person's name, maiden name or nickname. */
export function matchesPerson(p: Pick<Person, 'given_names' | 'surname' | 'maiden_name' | 'nickname'>, query: string): boolean {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const hay = searchableName(p)
  return tokens.every((tok) => hay.includes(tok))
}

/** A short family clue to tell people with similar names apart ("Child of …", "Married to …", "Parent of …"). */
export function personHint(graph: Graph | null | undefined, p: Person): string | null {
  if (!graph) return null
  const parents = graph.parentsOf(p.id)
  if (parents.length) return `Child of ${parents.map(fullName).join(' and ')}`
  const fams = graph.familiesOfParent.get(p.id) ?? []
  const partner = fams.map((f) => ({ f, q: graph.partnerOf(f, p.id) })).find((x) => x.q)
  if (partner?.q) return `${partner.f.union_type === 'partnership' ? 'Partner of' : 'Married to'} ${fullName(partner.q)}`
  const kids = graph.childrenOf(p.id)
  if (kids.length) return `Parent of ${kids.slice(0, 2).map(fullName).join(' and ')}${kids.length > 2 ? '…' : ''}`
  return null
}

/** Search-and-pick an existing person (matching given names, surname, maiden name and nickname), or create a new one inline. */
export default function PersonPicker({
  people, exclude = [], onPick, onCreateNew, placeholder = 'Search by name, nickname or maiden name…', hint, empty, autoFocus = true,
}: {
  people: Person[]
  exclude?: string[]
  onPick: (p: Person) => void
  onCreateNew?: () => void
  placeholder?: string
  hint?: (p: Person) => string | null
  empty?: ReactNode
  autoFocus?: boolean
}) {
  const [q, setQ] = useState('')
  const results = useMemo(() => {
    const ex = new Set(exclude)
    return people
      .filter((p) => !ex.has(p.id) && matchesPerson(p, q))
      .sort((a, b) => fullName(a).localeCompare(fullName(b)))
      .slice(0, 14)
  }, [people, q, exclude])
  return (
    <div className="space-y-2">
      <input className="input" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus} />
      <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line bg-white">
        {results.map((p) => {
          const clue = hint?.(p)
          return (
            <li key={p.id}>
              <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-[15px] hover:bg-moss-light" onClick={() => onPick(p)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink">{displayName(p)}</span>
                  {clue && <span className="block truncate text-[13px] text-ink-mute">{clue}</span>}
                </span>
                <span className="shrink-0 text-[14px] text-ink-mute">{lifespan(p)}</span>
              </button>
            </li>
          )
        })}
        {results.length === 0 && (
          <li className="px-3 py-3 text-[14px] text-ink-mute">{empty ?? 'No matches. Try a nickname, maiden name, or part of a name.'}</li>
        )}
      </ul>
      {onCreateNew && <button type="button" className="btn-ghost w-full justify-center" onClick={onCreateNew}>+ Create new person</button>}
    </div>
  )
}
