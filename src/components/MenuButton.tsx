import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

export type MenuItem =
  | { kind: 'button'; label: ReactNode; onSelect: () => void; danger?: boolean; title?: string }
  | { kind: 'link'; label: ReactNode; to: string; title?: string }
  | { kind: 'external'; label: ReactNode; href: string; title?: string }
  | { kind: 'divider' }

interface Props {
  label: ReactNode
  items: MenuItem[]
  /** Which edge the menu lines up with. */
  align?: 'left' | 'right'
  className?: string
}

const ITEM =
  'block w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-50 focus:bg-gray-50 focus:outline-none'

/** A button that opens a small menu (closes on choice, outside click or Escape). */
export default function MenuButton({ label, items, align = 'left', className = '' }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const visible = items.filter((it, i, all) => {
    // Drop dividers at the ends or next to each other
    if (it.kind !== 'divider') return true
    const prev = all.slice(0, i).filter((x) => x.kind !== 'divider').length
    const next = all.slice(i + 1).some((x) => x.kind !== 'divider')
    return prev > 0 && next && all[i - 1]?.kind !== 'divider'
  })
  if (visible.length === 0) return null

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
      >
        {label}
        <span aria-hidden="true" className="text-xs text-gray-400">
          ▾
        </span>
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          className={`absolute z-20 mt-1 min-w-[14rem] overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {visible.map((it, i) => {
            if (it.kind === 'divider') return <div key={i} role="separator" className="my-1 border-t border-gray-100" />
            const close = () => setOpen(false)
            if (it.kind === 'link')
              return (
                <Link key={i} role="menuitem" to={it.to} title={it.title} onClick={close} className={ITEM}>
                  {it.label}
                </Link>
              )
            if (it.kind === 'external')
              return (
                <a
                  key={i}
                  role="menuitem"
                  href={it.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={it.title}
                  onClick={close}
                  className={ITEM}
                >
                  {it.label}
                </a>
              )
            return (
              <button
                key={i}
                type="button"
                role="menuitem"
                title={it.title}
                onClick={() => {
                  close()
                  it.onSelect()
                }}
                className={`${ITEM} ${it.danger ? 'text-red-700 hover:bg-red-50' : ''}`}
              >
                {it.label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
