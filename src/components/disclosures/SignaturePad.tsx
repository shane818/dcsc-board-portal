import { useEffect, useRef, useState } from 'react'

interface Props {
  /** Called with a PNG data URL after each stroke, or null when cleared. */
  onChange: (dataUrl: string | null) => void
  disabled?: boolean
  label?: string
}

/** Draw-your-signature box (mouse, finger or stylus). Ink is always dark so the
 *  saved image prints on white regardless of the day/night theme. */
export default function SignaturePad({ onChange, disabled = false, label = 'Draw your signature' }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const last = useRef<{ x: number; y: number } | null>(null)
  const [hasInk, setHasInk] = useState(false)

  // Size the drawing surface to the element at device resolution
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1))
    const rect = c.getBoundingClientRect()
    c.width = Math.round(rect.width * ratio)
    c.height = Math.round(rect.height * ratio)
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.scale(ratio, ratio)
    ctx.lineWidth = 2.2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#111827'
  }, [])

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    if (disabled) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drawing.current = true
    last.current = point(e)
    const ctx = e.currentTarget.getContext('2d')
    if (ctx && last.current) {
      // A dot for a single tap
      ctx.beginPath()
      ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2)
      ctx.fillStyle = '#111827'
      ctx.fill()
    }
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || disabled) return
    const ctx = e.currentTarget.getContext('2d')
    const p = point(e)
    if (ctx && last.current) {
      ctx.beginPath()
      ctx.moveTo(last.current.x, last.current.y)
      ctx.lineTo(p.x, p.y)
      ctx.stroke()
    }
    last.current = p
  }

  function up() {
    if (!drawing.current) return
    drawing.current = false
    last.current = null
    setHasInk(true)
    onChange(canvasRef.current?.toDataURL('image/png') ?? null)
  }

  function clear() {
    const c = canvasRef.current
    const ctx = c?.getContext('2d')
    if (c && ctx) {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, c.width, c.height)
      ctx.restore()
    }
    setHasInk(false)
    onChange(null)
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</span>
        {hasInk && !disabled && (
          <button type="button" onClick={clear} className="text-xs text-navy hover:underline">
            Clear
          </button>
        )}
      </div>
      <div className="relative mt-1 rounded-lg border border-gray-300 bg-white" style={{ backgroundColor: '#ffffff' }}>
        <canvas
          ref={canvasRef}
          aria-label={label}
          className={`block h-32 w-full touch-none rounded-lg ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-crosshair'}`}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={up}
        />
        {!hasInk && (
          <span className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs text-gray-400">
            Sign here with your mouse, finger or stylus
          </span>
        )}
        <div className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-dashed" style={{ borderColor: '#d1d5db' }} />
      </div>
    </div>
  )
}
