import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { useSources } from '../lib/queries'
import { newId, useSubmit } from '../lib/changes'
import { useCanEdit, useSaveLabel } from '../lib/profile'
import Modal from '../components/Modal'
import SourceForm from '../components/SourceForm'
import EmptyState from '../components/EmptyState'
import SupportLine from '../components/SupportLine'

export default function SourcesPage() {
  const { treeId = '' } = useParams()
  const { data: sources, isLoading, error } = useSources(treeId)
  const create = useSubmit(treeId)
  const saveLabel = useSaveLabel()
  const [adding, setAdding] = useState(false)
  const canEdit = useCanEdit()
  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-serif text-2xl">Sources</h2>
          <p className="text-sm text-ink-mute">Letters, certificates, photos, interviews, books: anything a fact came from.</p>
        </div>
        {canEdit && <button className="btn-primary" onClick={() => setAdding(true)}><Plus size={16} /> Add source</button>}
      </div>
      {isLoading && <p className="text-ink-mute">Loading…</p>}
      {error && <p className="text-danger">Couldn’t load sources: {error.message}</p>}
      {sources?.length === 0 && <EmptyState art="family-archive" wide title="No sources yet." text="Add the family book, a letter, a certificate or a recorded interview, then cite it on the profiles it backs up." action={canEdit ? { label: 'Add a source', onClick: () => setAdding(true) } : undefined} />}
      <ul className="divide-y divide-line rounded-lg border border-line bg-white">
        {sources?.map((s) => (
          <li key={s.id}>
            <Link to={s.id} className="block px-4 py-2.5 hover:bg-moss-light/50">
              <div className="font-medium">{s.title}</div>
              <div className="text-sm text-ink-mute">{[s.author, s.publication, s.repository].filter(Boolean).join(', ')}</div>
            </Link>
          </li>
        ))}
      </ul>
      <SupportLine />
      {adding && (
        <Modal title="Add source" onClose={() => setAdding(false)}>
          <SourceForm submitting={create.isPending} submitLabel={saveLabel} onCancel={() => setAdding(false)} onSubmit={async (s) => { await create.mutateAsync({ summary: `Add the source "${s.title}"`, changes: [{ table: 'sources', op: 'insert', data: { ...s, id: newId() } }] }); setAdding(false) }} />
        </Modal>
      )}
    </div>
  )
}
