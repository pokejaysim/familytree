/**
 * Soft watercolour banana-tree & foliage backdrop anchored to the right edge of the paper.
 * Uses multiply blending so its ivory parchment merges seamlessly into --color-paper (#FAF8F3),
 * plus a gentle left-side parchment wash so headings, links and map lines stay easy to read
 * across desktop, iPad and phones.
 */
export default function BotanicalBackdrop({ variant }: { variant: 'home' | 'map' | 'login' }) {
  const src = `${import.meta.env.BASE_URL}art/botanical-backdrop.jpg`
  const imgClass = {
    home: 'opacity-45 sm:opacity-60 lg:opacity-75',
    map: 'opacity-[0.22] sm:opacity-[0.28]',
    login: 'opacity-40 sm:opacity-55',
  }[variant]
  const veilClass = {
    home: 'bg-gradient-to-r from-paper/90 via-paper/50 to-transparent sm:from-paper/75 sm:via-paper/25 lg:from-paper/55 lg:via-paper/10',
    map: 'bg-gradient-to-r from-paper/60 via-paper/20 to-transparent',
    login: 'bg-gradient-to-r from-paper/75 via-paper/35 to-transparent lg:from-paper/55 lg:via-paper/15',
  }[variant]

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden select-none">
      <img
        src={src}
        alt=""
        decoding="async"
        className={`h-full w-full object-cover object-right-bottom mix-blend-multiply ${imgClass}`}
      />
      <div className={`absolute inset-0 ${veilClass}`} />
    </div>
  )
}
