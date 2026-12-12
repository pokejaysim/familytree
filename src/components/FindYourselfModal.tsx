import { useMemo, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Plus, Send, UserRound } from 'lucide-react'
import Modal from './Modal'
import Avatar from './Avatar'
import PersonPicker, { personHint, searchableName } from './PersonPicker'
import { buildGraph } from '../lib/graph'
import { displayName, fullName, lifespan } from '../lib/dates'
import { newId, refreshAll, submitChanges, useClaimPerson, type Change } from '../lib/changes'
import { call, errorMessage, pb } from '../lib/pb'
import { toast } from '../lib/toast'
import { markRequestedAdd } from '../lib/welcome'
import type { TreeData } from '../lib/queries'
import type { Profile } from '../lib/profile'
import type { Person } from '../lib/types'

type Step = 'search' | 'confirm' | 'not-listed'
type RelKind = 'child' | 'partner' | 'sibling' | 'parent' | 'other'

const REL_LABELS: Record<RelKind, string> = {
  child: 'I’m their child',
  partner: 'I’m their spouse or partner',
  sibling: 'I’m their brother or sister',
  parent: 'I’m their parent',
  other: 'Other (I’ll explain below)',
}

const REL_WORDS: Record<Exclude<RelKind, 'other'>, string> = {
  child: 'a child',
  partner: 'a partner',
  sibling: 'a sibling',
  parent: 'a parent',
}

function splitName(raw: string): { given_names: string; surname: string } {
  const parts = raw.trim().split(/\s+/).filter(Boolean)
  if (parts.length <= 1) return { given_names: parts[0] ?? '', surname: '' }
  return { given_names: parts.slice(0, -1).join(' '), surname: parts[parts.length - 1] }
}

/**
 * First-login (and Getting started) modal that lets a member locate themselves on the tree and send a
 * "This is me" claim, OR tell us how they fit if they aren't on the tree yet. Admins still confirm
 * every link and every new-person suggestion on /admin.
 */
export default function FindYourselfModal({
  treeId, data, profile, firstTime = false, onClose,
}: {
  treeId: string
  data: TreeData
  profile: Profile
  firstTime?: boolean
  onClose: () => void
}) {
  const qc = useQueryClient()
  const claim = useClaimPerson()
  const graph = useMemo(() => buildGraph(data), [data])
  // Include anyone marked living plus anyone with no death date recorded (so living relatives whose checkbox wasn't ticked still appear).
  const candidates = useMemo(() => {
    const living = data.people.filter((p) => p.is_living || (!p.death_date && !p.death_date_sort))
    return living.length ? living : data.people
  }, [data.people])

  // Up to 3 quick suggestions based on the member's own account name.
  const likely = useMemo(() => {
    const words = (profile.name ?? '').toLowerCase().trim().split(/\s+/).filter((w) => w.length >= 2)
    if (words.length === 0) return []
    return candidates
      .map((p) => {
        const hay = searchableName(p)
        const score = words.reduce((s, w) => s + (hay.includes(w) ? 1 : 0), 0)
        return { p, score }
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || fullName(a.p).localeCompare(fullName(b.p)))
      .slice(0, 3)
      .map((x) => x.p)
  }, [candidates, profile.name])

  const [step, setStep] = useState<Step>('search')
  const [picked, setPicked] = useState<Person | null>(null)

  // "I'm not in the tree yet" form state
  const [myName, setMyName] = useState(profile.name ?? '')
  const [nickname, setNickname] = useState('')
  const [maidenName, setMaidenName] = useState('')
  const [relative, setRelative] = useState<Person | null>(null)
  const [pickingRelative, setPickingRelative] = useState(false)
  const [relKind, setRelKind] = useState<RelKind>('child')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const canEdit = profile.role === 'admin' || profile.role === 'editor'

  const confirmClaim = async () => {
    if (!picked) return
    try {
      await claim.mutateAsync(picked.id)
      onClose()
    } catch { /* toast shown by useClaimPerson */ }
  }

  const submitNotListed = async (e: FormEvent) => {
    e.preventDefault()
    setProblem(null)
    const trimmedName = myName.trim()
    const trimmedNick = nickname.trim()
    const trimmedMaiden = maidenName.trim()
    const trimmedNote = note.trim()
    if (!trimmedName) { setProblem('Please enter your name.'); return }
    const directRelation = !!relative && relKind !== 'other'
    if (!directRelation && trimmedNote.length < 5) {
      setProblem('Pick a relative you’re connected to above, or write a short line saying how you’re related.')
      return
    }
    setBusy(true)
    try {
      if (canEdit && relative && relKind !== 'other') {
        const { given_names, surname } = splitName(trimmedName)
        const mePersonId = newId()
        const changes: Change[] = [{
          table: 'people',
          op: 'insert',
          data: {
            id: mePersonId,
            given_names,
            surname,
            nickname: trimmedNick || null,
            maiden_name: trimmedMaiden || null,
            is_living: true,
          },
        }]
        const link = (family_id: string, person_id: string): Change => ({ table: 'family_children', op: 'insert', data: { family_id, person_id } })
        if (relKind === 'child') {
          let famId = (graph.familiesOfParent.get(relative.id) ?? [])[0]?.id
          if (!famId) {
            famId = newId()
            changes.push({ table: 'families', op: 'insert', data: { id: famId, partner1_id: relative.id } })
          }
          changes.push(link(famId, mePersonId))
        } else if (relKind === 'partner') {
          changes.push({ table: 'families', op: 'insert', data: { id: newId(), partner1_id: relative.id, partner2_id: mePersonId } })
        } else if (relKind === 'sibling') {
          let famId = (graph.familiesOfChild.get(relative.id) ?? [])[0]?.id
          if (!famId) {
            famId = newId()
            changes.push({ table: 'families', op: 'insert', data: { id: famId } }, link(famId, relative.id))
          }
          changes.push(link(famId, mePersonId))
        } else {
          // User is a parent of `relative`
          const parentFams = graph.familiesOfChild.get(relative.id) ?? []
          const open = parentFams.find((f) => !f.partner1_id || !f.partner2_id)
          if (open) {
            changes.push({ table: 'families', op: 'update', key: { id: open.id }, data: open.partner1_id ? { partner2_id: mePersonId } : { partner1_id: mePersonId } })
          } else {
            const famId = newId()
            changes.push({ table: 'families', op: 'insert', data: { id: famId, partner1_id: mePersonId } }, link(famId, relative.id))
          }
        }
        const suffix = `new member: ${profile.email}${trimmedNote ? ` — ${trimmedNote}` : ''}`
        const summary = `Add ${trimmedName} as ${REL_WORDS[relKind]} of ${fullName(relative)} (${suffix})`
        const res = await submitChanges(treeId, summary, mePersonId, changes)
        refreshAll(qc)
        if (res.status === 'approved') {
          await call(pb.send('/api/sft/claim', { method: 'POST', body: { person: mePersonId } })).catch(() => { /* admin can link manually if needed */ })
          await qc.invalidateQueries({ queryKey: ['profile'] })
          toast('saved', 'Added you to the tree', 'Your account is now linked to your profile.')
        } else {
          toast('review', 'Sent for review', 'We’ll add you to the tree and link your account once we’ve checked it.')
        }
      } else {
        const lines = [
          'I’m not in the tree yet — please add me and link my account.',
          `Name for the tree: ${trimmedName}`,
          ...(trimmedNick ? [`Nickname: ${trimmedNick}`] : []),
          ...(trimmedMaiden ? [`Maiden name: ${trimmedMaiden}`] : []),
          ...(relative ? [`Connected to: ${fullName(relative)}${relKind !== 'other' ? ` (${REL_LABELS[relKind]})` : ''}`] : []),
          ...(trimmedNote ? [`Details: ${trimmedNote}`] : []),
        ]
        await call(pb.send('/api/sft/contact', {
          method: 'POST',
          body: { name: trimmedName, email: profile.email, message: lines.join('\n'), website: '' },
        }))
        toast('saved', 'Sent to us', 'We’ll add you to the tree and link your account.')
      }
      markRequestedAdd(profile.id)
      onClose()
    } catch (err) {
      setProblem(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const title = step === 'confirm' ? 'Is this you?' : step === 'not-listed' ? 'Add yourself to the tree' : 'Find yourself in the tree'

  return (
    <Modal title={title} onClose={onClose}>
      {step === 'search' && (
        <div className="space-y-4">
          <p className="text-[15px] leading-relaxed text-ink-soft">
            {firstTime
              ? 'Link your account to your spot on the tree so the map opens on you and every page says how everyone is related to you.'
              : 'Search by your name, nickname or maiden name. Once we confirm it’s you, the map opens on you and every page shows how you’re related.'}
          </p>

          {likely.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[14px] text-ink-mute">Could one of these be you?</p>
              <ul className="divide-y divide-line rounded-md border border-line bg-paper">
                {likely.map((p) => {
                  const clue = personHint(graph, p)
                  return (
                    <li key={p.id}>
                      <button type="button" className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left hover:bg-moss-light" onClick={() => { setPicked(p); setStep('confirm') }}>
                        <Avatar person={p} size={34} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[16px] text-ink">{displayName(p)}</span>
                          {clue && <span className="block truncate text-[13px] text-ink-mute">{clue}</span>}
                        </span>
                        <span className="shrink-0 text-[14px] text-brass">That’s me</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          <div>
            {likely.length > 0 && <p className="mb-1.5 text-[14px] text-ink-mute">Or search everyone on the tree</p>}
            <PersonPicker
              people={candidates}
              placeholder="Type your name, nickname or maiden name"
              hint={(p) => personHint(graph, p)}
              autoFocus={likely.length === 0}
              onPick={(p) => { setPicked(p); setStep('confirm') }}
              empty="No matches yet. You might be listed under a maiden name or nickname, or not added to the tree yet."
            />
          </div>

          <div className="space-y-2 border-t border-line pt-3">
            <button type="button" className="btn-ghost min-h-11 w-full justify-center text-[15px]" onClick={() => { setProblem(null); setStep('not-listed') }}>
              <Plus size={16} /> I’m not in the tree yet
            </button>
            <button type="button" className="w-full py-1 text-center text-[14px] text-ink-mute underline-offset-4 hover:text-moss hover:underline" onClick={onClose}>
              Skip for now
            </button>
          </div>
        </div>
      )}

      {step === 'confirm' && picked && (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-md border border-line bg-paper p-4">
            <Avatar person={picked} size={52} />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-[19px] leading-tight text-ink">{displayName(picked)}</p>
              {lifespan(picked) && <p className="text-[14px] text-ink-mute">{lifespan(picked)}</p>}
              <FamilyClues person={picked} graph={graph} />
            </div>
          </div>
          <p className="text-[15px] leading-relaxed text-ink-soft">
            {profile.role === 'admin'
              ? 'This will link your account to this profile straight away.'
              : 'We’ll confirm it’s you on our end, usually within a day or two. Until then you can still explore the whole tree.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary min-h-11 flex-1 justify-center text-[16px]" disabled={claim.isPending} onClick={confirmClaim}>
              <Check size={16} /> {claim.isPending ? 'Saving…' : 'Yes, that’s me'}
            </button>
            <button type="button" className="btn-ghost min-h-11" disabled={claim.isPending} onClick={() => { setPicked(null); setStep('search') }}>
              <ArrowLeft size={15} /> Go back
            </button>
          </div>
        </div>
      )}

      {step === 'not-listed' && (
        <form onSubmit={submitNotListed} className="space-y-4">
          <p className="text-[15px] leading-relaxed text-ink-soft">
            No problem — lots of the family isn’t in the tree yet. Tell us where you fit and we’ll add you and link your account.
          </p>

          <label className="block">
            <span className="label">Your name (as you’d like it on the tree)</span>
            <input className="input" required maxLength={200} value={myName} onChange={(e) => setMyName(e.target.value)} placeholder="e.g. Jennifer Sim" autoFocus />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label">Nickname (optional)</span>
              <input className="input" maxLength={200} value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="What family call you" />
            </label>
            <label className="block">
              <span className="label">Maiden name (optional)</span>
              <input className="input" maxLength={200} value={maidenName} onChange={(e) => setMaidenName(e.target.value)} placeholder="If different" />
            </label>
          </div>

          <div className="space-y-2">
            <span className="label">Someone you’re connected to on the tree (optional)</span>
            {relative ? (
              <div className="space-y-2 rounded-md border border-line bg-paper p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[15px] text-ink">
                    <UserRound size={15} className="shrink-0 text-moss" />
                    <span className="font-medium">{displayName(relative)}</span>
                  </span>
                  <button type="button" className="text-[14px] text-brass underline underline-offset-2 hover:text-moss" onClick={() => { setRelative(null); setPickingRelative(true) }}>Change</button>
                </div>
                <label className="block">
                  <span className="label">How are you related to {fullName(relative)}?</span>
                  <select className="input" value={relKind} onChange={(e) => setRelKind(e.target.value as RelKind)}>
                    {(Object.keys(REL_LABELS) as RelKind[]).map((k) => <option key={k} value={k}>{REL_LABELS[k]}</option>)}
                  </select>
                </label>
              </div>
            ) : pickingRelative ? (
              <div className="space-y-2 rounded-md border border-line bg-paper p-3">
                <PersonPicker
                  people={data.people}
                  placeholder="Search for a parent, spouse, sibling or grandparent"
                  hint={(p) => personHint(graph, p)}
                  onPick={(p) => { setRelative(p); setPickingRelative(false) }}
                />
                <button type="button" className="text-[14px] text-ink-mute hover:underline" onClick={() => setPickingRelative(false)}>Cancel search</button>
              </div>
            ) : (
              <button type="button" className="btn-ghost w-full justify-center" onClick={() => setPickingRelative(true)}>
                Pick a parent, spouse, sibling or relative
              </button>
            )}
          </div>

          <label className="block">
            <span className="label">
              {relative && relKind !== 'other' ? 'Anything else to help us place you (optional)' : 'How are you connected to the family?'}
            </span>
            <textarea
              className="input min-h-20"
              maxLength={1000}
              required={!relative || relKind === 'other'}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Married to Uncle Ray’s son, or Bernard’s youngest grandchild"
            />
          </label>

          {problem && <p role="alert" className="text-[15px] text-danger">{problem}</p>}

          <div className="flex flex-wrap gap-2">
            <button className="btn-primary min-h-11 flex-1 justify-center text-[16px]" disabled={busy}>
              <Send size={15} /> {busy ? 'Sending…' : 'Send to us'}
            </button>
            <button type="button" className="btn-ghost min-h-11" disabled={busy} onClick={() => { setProblem(null); setStep('search') }}>
              <ArrowLeft size={15} /> Back
            </button>
          </div>
          <button type="button" className="w-full py-1 text-center text-[14px] text-ink-mute underline-offset-4 hover:text-moss hover:underline" onClick={onClose}>
            Skip for now
          </button>
        </form>
      )}
    </Modal>
  )
}

function FamilyClues({ person, graph }: { person: Person; graph: ReturnType<typeof buildGraph> }) {
  const parents = graph.parentsOf(person.id)
  const partners = (graph.familiesOfParent.get(person.id) ?? []).map((f) => graph.partnerOf(f, person.id)).filter((q): q is Person => !!q)
  const kids = graph.childrenOf(person.id)
  const lines: string[] = []
  if (parents.length) lines.push(`Parents: ${parents.map(fullName).join(' and ')}`)
  if (partners.length) lines.push(`Partner: ${partners.map(fullName).join(', ')}`)
  if (kids.length) lines.push(`Children: ${kids.slice(0, 3).map(fullName).join(', ')}${kids.length > 3 ? ` +${kids.length - 3} more` : ''}`)
  if (lines.length === 0) return null
  return (
    <ul className="space-y-0.5 pt-1 text-[14px] text-ink-soft">
      {lines.map((l) => <li key={l}>{l}</li>)}
    </ul>
  )
}
