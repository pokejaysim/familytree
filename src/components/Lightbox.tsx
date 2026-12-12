import { useEffect, useRef, type TouchEvent } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import type { Media } from '../lib/types'
import { useSignedUrl } from '../lib/queries'

/** Full-screen photo viewer for a person's gallery: swipe left/right (or down to close) on phones, arrows and keyboard on desktop. */
export default function Lightbox({ items, index, onIndex, onClose }: { items: Media[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const m = items[index]
  const { data: url } = useSignedUrl(m?.storage_path)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const prev = () => onIndex((index - 1 + items.length) % items.length)
  const next = () => onIndex((index + 1) % items.length)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowLeft') prev(); if (e.key === 'ArrowRight') next() }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  })
  if (!m) return null
  const isImg = m.mime_type?.startsWith('image/')
  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) { touch.current = null; return }
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
  }
  const onTouchEnd = (e: TouchEvent) => {
    if (!touch.current || e.changedTouches.length !== 1) return
    const dx = e.changedTouches[0].clientX - touch.current.x
    const dy = e.changedTouches[0].clientY - touch.current.y
    touch.current = null
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2 && items.length > 1) {
      if (dx < 0) next(); else prev()
    } else if (dy > 80 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      onClose()
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink/95 text-cream" onClick={onClose} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="flex items-center justify-between px-4 py-3 text-[15px]" style={{ paddingTop: 'calc(0.75rem + env(safe-area-inset-top))' }}>
        <span className="text-cream/70">{index + 1} of {items.length}</span>
        <button className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10 active:bg-white/20" onClick={onClose} aria-label="Close"><X size={22} /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-16" onClick={(e) => e.stopPropagation()}>
        {url && (isImg
          ? <img src={url} alt={m.caption ?? ''} className="max-h-full max-w-full select-none object-contain" style={{ imageRendering: 'auto' }} />
          : <a href={url} target="_blank" rel="noreferrer" className="btn-primary">Open document</a>)}
        {items.length > 1 && (<>
          <button className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 hover:bg-white/25 active:bg-white/30 sm:left-4" onClick={prev} aria-label="Previous"><ChevronLeft size={24} /></button>
          <button className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 hover:bg-white/25 active:bg-white/30 sm:right-4" onClick={next} aria-label="Next"><ChevronRight size={24} /></button>
        </>)}
      </div>
      {m.caption && <p className="px-6 py-4 text-center text-[15px] italic text-cream/80" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>{m.caption}</p>}
    </div>
  )
}
