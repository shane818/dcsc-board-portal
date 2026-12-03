import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadReadiness, readinessSteps, type MeetingForReadiness, type Readiness } from '../../lib/meetingReadiness'

interface Props {
  meeting: MeetingForReadiness
  /** Live counts from the page, so the checklist updates as people add things. */
  agendaCount: number
  materialsCount: number | null
  onAddAgenda: () => void
  onAddMaterials: () => void
  /** Omit when this person can't assign the minute-taker. */
  onAssignMinuteTaker?: () => void
}

/** "Before the meeting" checklist for the people preparing a scheduled meeting. */
export default function MeetingReadinessCard({
  meeting,
  agendaCount,
  materialsCount,
  onAddAgenda,
  onAddMaterials,
  onAssignMinuteTaker,
}: Props) {
  const [loaded, setLoaded] = useState<Readiness | null>(null)

  useEffect(() => {
    let cancelled = false
    loadReadiness([meeting])
      .then((r) => !cancelled && setLoaded(r[meeting.id] ?? null))
      .catch(() => !cancelled && setLoaded(null))
    return () => {
      cancelled = true
    }
    // Reload when the meeting (or its committee/date) changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meeting.id, meeting.committee_id, meeting.meeting_date])

  if (!loaded) return null

  const readiness: Readiness = {
    ...loaded,
    agendaCount,
    materialsCount: materialsCount ?? loaded.materialsCount,
    hasMinuteTaker: !!meeting.minute_taker_id,
  }
  const steps = readinessSteps(readiness)
  const doneCount = steps.filter((s) => s.done).length
  const allDone = doneCount === steps.length

  if (allDone) {
    return (
      <div className="rounded-xl border border-green-200 bg-green-50 px-5 py-3 text-sm text-green-800">
        ✓ <span className="font-medium">Ready for the meeting</span> — {steps.map((s) => s.label.toLowerCase()).join(' · ')}
      </div>
    )
  }

  const action = (key: string) => {
    switch (key) {
      case 'agenda':
        return (
          <button onClick={onAddAgenda} className="text-xs font-medium text-navy hover:text-navy-dark hover:underline">
            Add agenda items
          </button>
        )
      case 'materials':
        return (
          <button onClick={onAddMaterials} className="text-xs font-medium text-navy hover:text-navy-dark hover:underline">
            Add materials
          </button>
        )
      case 'minuteTaker':
        return onAssignMinuteTaker ? (
          <button
            onClick={onAssignMinuteTaker}
            className="text-xs font-medium text-navy hover:text-navy-dark hover:underline"
          >
            Assign
          </button>
        ) : null
      case 'minutes':
        return (
          <Link
            to={`/meetings/${meeting.id}/edit`}
            className="text-xs font-medium text-navy hover:text-navy-dark hover:underline"
          >
            Attach in Edit
          </Link>
        )
      default:
        return null
    }
  }

  return (
    <div className="rounded-xl border border-amber-200 bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-gray-900">Before the meeting</h2>
        <span className="text-xs text-gray-500">
          {doneCount} of {steps.length} done
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        <div className="h-full rounded-full bg-green-500" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      <ul className="mt-3 space-y-2">
        {steps.map((s) => (
          <li key={s.key} className="flex items-center justify-between gap-3 text-sm">
            <span className={s.done ? 'text-gray-500' : 'text-gray-900'}>
              <span aria-hidden="true" className={`mr-2 ${s.done ? 'text-green-600' : 'text-amber-500'}`}>
                {s.done ? '✓' : '○'}
              </span>
              <span className="sr-only">{s.done ? 'Done: ' : 'To do: '}</span>
              {s.label}
            </span>
            {!s.done && action(s.key)}
          </li>
        ))}
      </ul>
    </div>
  )
}
