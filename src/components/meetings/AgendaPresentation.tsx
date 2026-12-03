import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { checkDriveLink } from '../../lib/drive'
import { isWebsiteLink, websiteHost } from '../../lib/driveLinks'
import { openPrintWindow } from '../../lib/download'
import { org } from '../../config/org'
import type { AgendaItemStatus, AgendaItemWithPresenter, Meeting, MeetingFormat } from '../../types/database'

interface Props {
  meeting: Meeting & { committee?: { name: string } | null }
  items: AgendaItemWithPresenter[]
  /** Re-reads the agenda from the database. */
  onRefresh: () => void
}

const FORMAT_LABELS: Record<MeetingFormat, string> = {
  in_person: 'In person',
  virtual: 'Online',
  hybrid: 'In person & online',
}

const STATUS_LABELS: Partial<Record<AgendaItemStatus, string>> = {
  discussed: 'Discussed',
  approved: 'Approved',
  tabled: 'Tabled',
}

interface Row {
  item: AgendaItemWithPresenter
  number: number
  /** Planned start; null once an earlier item has no duration. */
  start: Date | null
  presenters: string
  attachment: string | null
}

const fmtTime = (d: Date) =>
  d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase()

/** Numbered items with running start times (meeting start + earlier items' minutes). */
function buildRows(meeting: Meeting, items: AgendaItemWithPresenter[], attachmentNames: Record<string, string>) {
  const sorted = [...items].sort((a, b) => a.order_position - b.order_position)
  let cursor: Date | null = new Date(meeting.meeting_date)
  const rows: Row[] = sorted.map((item, i) => {
    const start = cursor
    cursor = cursor && item.duration_minutes ? new Date(cursor.getTime() + item.duration_minutes * 60000) : null
    return {
      item,
      number: i + 1,
      start,
      presenters: (item.presenters ?? []).map((p) => (p.profile_id ? p.full_name : `${p.full_name} (guest)`)).join(', '),
      attachment: item.drive_file_url ? attachmentNames[item.id] ?? 'Attached document' : null,
    }
  })
  return { rows, end: sorted.length ? cursor : null }
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * A clean, read-only agenda to screen-share during the meeting, with a
 * full-screen "Present" mode and a print / save-as-PDF copy.
 */
export default function AgendaPresentation({ meeting, items, onRefresh }: Props) {
  const [materials, setMaterials] = useState<string[]>([])
  const [attachmentNames, setAttachmentNames] = useState<Record<string, string>>({})
  const [refreshCount, setRefreshCount] = useState(0)
  const [updatedAt, setUpdatedAt] = useState(() => new Date())
  const [presenting, setPresenting] = useState(false)
  const [current, setCurrent] = useState<number | null>(null)
  const overlayRef = useRef<HTMLDivElement>(null)

  // Meeting materials (names only) — re-read on Refresh
  useEffect(() => {
    let cancelled = false
    supabase
      .from('document_references')
      .select('filename, created_at')
      .eq('meeting_id', meeting.id)
      .order('created_at')
      .then(({ data }) => {
        if (!cancelled) setMaterials((data ?? []).map((d) => d.filename as string))
      })
    return () => {
      cancelled = true
    }
  }, [meeting.id, refreshCount])

  // Names of the documents attached to agenda items
  const linkKey = items.map((i) => `${i.id}:${i.drive_file_url ?? ''}`).join('|')
  useEffect(() => {
    let cancelled = false
    const linked = items.filter((i) => i.drive_file_url)
    Promise.all(
      linked.map(async (i): Promise<[string, string]> => {
        const url = i.drive_file_url!
        if (isWebsiteLink(url)) return [i.id, websiteHost(url)]
        try {
          const res = await checkDriveLink(url)
          return [i.id, res.ok ? res.name : 'Attached document']
        } catch {
          return [i.id, 'Attached document']
        }
      })
    ).then((pairs) => {
      if (!cancelled) setAttachmentNames(Object.fromEntries(pairs))
    })
    return () => {
      cancelled = true
    }
    // linkKey captures the parts of `items` this depends on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkKey, refreshCount])

  function refresh() {
    onRefresh()
    setRefreshCount((c) => c + 1)
    setUpdatedAt(new Date())
  }

  const { rows, end } = buildRows(meeting, items, attachmentNames)
  const committeeName = meeting.committee?.name ?? 'Full Board'
  const date = new Date(meeting.meeting_date)
  const dateLine = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  const timeLine = `${fmtTime(date)}${end ? ` – ${fmtTime(end)}` : ''}`
  const formatLine = meeting.meeting_format ? FORMAT_LABELS[meeting.meeting_format] : null

  // ---- Present mode ----
  const closePresent = useCallback(() => {
    setPresenting(false)
    setCurrent(null)
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  }, [])

  function startPresent() {
    setPresenting(true)
    // Full screen once the overlay is in the page
    requestAnimationFrame(() => overlayRef.current?.requestFullscreen?.().catch(() => {}))
  }

  useEffect(() => {
    if (!presenting) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePresent()
      else if (e.key === 'ArrowDown' || e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault()
        setCurrent((c) => (c === null ? 0 : Math.min(c + 1, rows.length - 1)))
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault()
        setCurrent((c) => (c === null ? null : c === 0 ? null : c - 1))
      }
    }
    // Leaving full screen (Esc) also leaves Present mode
    const onFs = () => {
      if (!document.fullscreenElement) closePresent()
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('fullscreenchange', onFs)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('fullscreenchange', onFs)
    }
  }, [presenting, rows.length, closePresent])

  // Keep the highlighted item in view
  useEffect(() => {
    if (current === null) return
    overlayRef.current?.querySelector(`[data-agenda-row="${current}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [current])

  // ---- Print / PDF ----
  function print() {
    const itemHtml = rows
      .map((r) => {
        const meta = [
          r.presenters && esc(r.presenters),
          r.item.duration_minutes ? `${r.item.duration_minutes} min` : '',
          r.item.requires_approval ? '<b style="color:#B91C1C">Board vote</b>' : '',
          r.item.requires_committee_approval ? '<b style="color:#B45309">Committee approval</b>' : '',
        ]
          .filter(Boolean)
          .join(' &middot; ')
        return (
          `<tr><td style="width:70px;vertical-align:top;padding:8px 8px 8px 0;color:#555;white-space:nowrap">${r.start ? fmtTime(r.start) : ''}</td>` +
          `<td style="vertical-align:top;padding:8px 0;border-bottom:1px solid #e5e7eb">` +
          `<div style="font-weight:bold;font-size:13pt">${r.number}. ${esc(r.item.title)}</div>` +
          (meta ? `<div style="color:#555;margin-top:2px">${meta}</div>` : '') +
          (r.item.description?.trim() ? `<div style="margin-top:4px">${esc(r.item.description.trim())}</div>` : '') +
          (r.attachment ? `<div style="margin-top:4px;color:#555">Attachment: ${esc(r.attachment)}</div>` : '') +
          `</td></tr>`
        )
      })
      .join('')
    const html =
      `<div style="text-align:center;margin-bottom:16px">` +
      `<img src="${esc(new URL(org.logoPath, window.location.origin).href)}" alt="" style="height:56px"><br>` +
      `<div style="font-size:10pt;letter-spacing:1px;text-transform:uppercase;color:#555;margin-top:6px">${esc(org.name)} &middot; ${esc(committeeName)}</div>` +
      `<h1 style="margin:6px 0 4px">${esc(meeting.title)}</h1>` +
      `<div>${esc(dateLine)} &middot; ${esc(timeLine)}${formatLine ? ` &middot; ${esc(formatLine)}` : ''}</div>` +
      (meeting.location ? `<div style="color:#555">${esc(meeting.location)}</div>` : '') +
      `</div><h2>Agenda</h2>` +
      (rows.length ? `<table style="width:100%;border-collapse:collapse">${itemHtml}</table>` : '<p>The agenda is still being finalized.</p>') +
      (materials.length ? `<h2>Meeting materials</h2><ul>${materials.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : '')
    if (!openPrintWindow(`${meeting.title} – Agenda`, html)) {
      window.alert('Your browser blocked the print window. Allow pop-ups for this site and try again.')
    }
  }

  const sheet = (large: boolean) => (
    <div className={large ? 'mx-auto max-w-5xl px-10 py-12' : 'px-6 py-8 sm:px-10'}>
      {/* Header */}
      <div className="text-center">
        <img
          src={org.logoPath}
          alt=""
          className={`mx-auto ${large ? 'h-20' : 'h-14'} ${org.logoOnLight ? 'logo-plate-night' : ''}`}
        />
        <p className={`mt-3 font-semibold uppercase tracking-wider text-gray-500 ${large ? 'text-base' : 'text-xs'}`}>
          {org.name} · {committeeName}
        </p>
        <h3 className={`mt-1 font-bold text-navy ${large ? 'text-5xl' : 'text-2xl'}`}>{meeting.title}</h3>
        <p className={`mt-2 text-gray-700 ${large ? 'text-2xl' : 'text-sm'}`}>
          {dateLine} · {timeLine}
          {formatLine && <> · {formatLine}</>}
        </p>
        {meeting.location && (
          <p className={`mt-1 break-words text-gray-500 ${large ? 'text-xl' : 'text-sm'}`}>{meeting.location}</p>
        )}
      </div>

      {/* Items */}
      {rows.length === 0 ? (
        <p className={`mt-8 text-center text-gray-400 ${large ? 'text-2xl' : 'text-sm'}`}>The agenda is still being finalized.</p>
      ) : (
        <ol className={`mt-8 divide-y divide-gray-200 border-t border-gray-200 ${large ? '' : ''}`}>
          {rows.map((r, i) => {
            const isCurrent = large && current === i
            const status = STATUS_LABELS[r.item.status]
            return (
              <li
                key={r.item.id}
                data-agenda-row={i}
                onClick={large ? () => setCurrent(i) : undefined}
                className={`flex gap-4 ${large ? 'cursor-pointer rounded-xl px-4 py-5' : 'py-4'} ${
                  isCurrent ? 'bg-navy/10 ring-2 ring-navy' : ''
                } ${large && current !== null && !isCurrent ? 'opacity-60' : ''}`}
              >
                <div className={`shrink-0 text-right tabular-nums text-gray-500 ${large ? 'w-28 pt-1 text-2xl' : 'w-16 pt-0.5 text-sm'}`}>
                  {r.start ? fmtTime(r.start) : ''}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className={`font-semibold text-gray-900 ${large ? 'text-3xl' : 'text-base'}`}>
                      {r.number}. {r.item.title}
                    </span>
                    {r.item.requires_approval && (
                      <span className={`rounded-full bg-dcsc-red font-semibold text-white ${large ? 'px-3 py-1 text-base' : 'px-2 py-0.5 text-[11px]'}`}>
                        Board vote
                      </span>
                    )}
                    {r.item.requires_committee_approval && (
                      <span className={`rounded-full bg-amber-100 font-semibold text-amber-800 ${large ? 'px-3 py-1 text-base' : 'px-2 py-0.5 text-[11px]'}`}>
                        Committee approval
                      </span>
                    )}
                    {status && (
                      <span className={`rounded-full bg-green-100 font-medium text-green-800 ${large ? 'px-3 py-1 text-base' : 'px-2 py-0.5 text-[11px]'}`}>
                        ✓ {status}
                      </span>
                    )}
                  </div>
                  {(r.presenters || r.item.duration_minutes) && (
                    <p className={`mt-1 text-gray-600 ${large ? 'text-xl' : 'text-sm'}`}>
                      {r.presenters}
                      {r.presenters && r.item.duration_minutes ? ' · ' : ''}
                      {r.item.duration_minutes ? `${r.item.duration_minutes} min` : ''}
                    </p>
                  )}
                  {r.item.description?.trim() && (
                    <p className={`mt-1.5 whitespace-pre-line text-gray-700 ${large ? 'text-xl leading-relaxed' : 'text-sm'}`}>
                      {r.item.description.trim()}
                    </p>
                  )}
                  {r.attachment && (
                    <p className={`mt-1.5 text-gray-500 ${large ? 'text-lg' : 'text-xs'}`}>📎 {r.attachment}</p>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}

      {/* Materials */}
      {materials.length > 0 && (
        <div className={`mt-8 ${large ? 'text-xl' : 'text-sm'}`}>
          <p className={`font-semibold uppercase tracking-wider text-gray-500 ${large ? 'text-base' : 'text-xs'}`}>Meeting materials</p>
          <ul className="mt-2 space-y-1 text-gray-700">
            {materials.map((m, i) => (
              <li key={i}>📄 {m}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )

  return (
    <div className="rounded-xl border border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Agenda for screen-sharing</h2>
          <p className="text-xs text-gray-500">
            Read-only. Last refreshed {fmtTime(updatedAt)} — press Refresh after changing the agenda.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={refresh}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            ↻ Refresh
          </button>
          <button
            type="button"
            onClick={print}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Print / PDF
          </button>
          <button
            type="button"
            onClick={startPresent}
            className="rounded-lg bg-navy px-3 py-1.5 text-sm font-medium text-white hover:bg-navy-dark"
          >
            ▶ Present
          </button>
        </div>
      </div>

      {sheet(false)}

      {presenting && (
        <div ref={overlayRef} className="fixed inset-0 z-50 overflow-y-auto bg-white" role="dialog" aria-label="Agenda presentation">
          <div className="sticky top-0 z-10 flex items-center justify-end gap-3 border-b border-gray-200 bg-white px-6 py-3 text-sm text-gray-500">
            <span className="hidden sm:inline">↓ / ↑ or click to highlight the current item · Esc to exit</span>
            <button
              type="button"
              onClick={refresh}
              className="rounded-lg border border-gray-300 px-3 py-1.5 font-medium text-gray-700 hover:bg-gray-50"
            >
              ↻ Refresh
            </button>
            <button
              type="button"
              onClick={closePresent}
              className="rounded-lg border border-gray-300 px-3 py-1.5 font-medium text-gray-700 hover:bg-gray-50"
            >
              Exit
            </button>
          </div>
          {sheet(true)}
        </div>
      )}
    </div>
  )
}
