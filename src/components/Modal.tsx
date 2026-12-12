import { X } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'

/** Dialog: a bottom sheet with a sticky header on phones, and a centred modal on wider screens. */
export default function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 sm:items-start sm:overflow-y-auto sm:p-4 sm:pt-16" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:max-h-[85dvh] ${wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'} sm:rounded-lg`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line sm:hidden" aria-hidden="true" />
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5 sm:px-5 sm:py-3">
          <h2 className="min-w-0 truncate font-serif text-[20px] sm:text-lg">{title}</h2>
          <button onClick={onClose} className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-moss-light" aria-label="Close"><X size={20} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5" style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}>
          {children}
        </div>
      </div>
    </div>
  )
}
