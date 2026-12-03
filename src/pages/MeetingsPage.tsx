import { useEffect, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useCommittees } from '../hooks/useCommittees'
import { useFilteredMeetings } from '../hooks/useMeetings'
import YearCalendar from '../components/meetings/YearCalendar'
import type { MeetingStatus, MeetingWithDetails } from '../types/database'
import { needsWrapUp, startOfToday } from '../lib/meetingTiming'
import { loadReadiness, readinessSteps, type Readiness } from '../lib/meetingReadiness'

const statusColors: Record<MeetingStatus, string> = {
  scheduled: 'bg-green-100 text-green-800',
  in_progress: 'bg-navy/20 text-navy-dark',
  completed: 'bg-gray-100 text-gray-800',
  cancelled: 'bg-red-100 text-red-800',
}

function formatDay(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function formatTime(dateStr: string): string {
  return new Date(dateStr).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

export default function MeetingsPage() {
  const navigate = useNavigate()
  const { profile, isOfficer } = useAuth()
  const { data: memberships } = useCommittees(profile?.id)

  const [selectedCommitteeId, setSelectedCommitteeId] = useState<string | null>(null)
  const [selectedStatus, setSelectedStatus] = useState<MeetingStatus | 'all'>('all')
  const [showPast, setShowPast] = useState(false)

  const canCreateMeeting = isOfficer || memberships.some((m) => m.role === 'chair')

  const {
    data: meetings,
    isLoading,
    error,
  } = useFilteredMeetings({
    committeeId: selectedCommitteeId,
    status: selectedStatus,
  })

  // Upcoming = today onward, soonest first; past = newest first
  const todayStart = startOfToday()
  const isUpcoming = (m: MeetingWithDetails) => new Date(m.meeting_date) >= todayStart
  const upcoming = meetings.filter(isUpcoming)
  const past = meetings.filter((m) => !isUpcoming(m)).reverse()
  const wrapUpCount = past.filter(needsWrapUp).length
  // Past meetings open by themselves when there's nothing upcoming to show
  const pastOpen = showPast || upcoming.length === 0

  // What's still missing for each upcoming meeting
  const [readiness, setReadiness] = useState<Record<string, Readiness>>({})
  const upcomingKey = upcoming.map((m) => `${m.id}:${m.minute_taker_id ?? ''}`).join(',')
  useEffect(() => {
    let cancelled = false
    loadReadiness(upcoming)
      .then((r) => !cancelled && setReadiness(r))
      .catch(() => !cancelled && setReadiness({}))
    return () => {
      cancelled = true
    }
    // upcomingKey captures the meetings that matter
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upcomingKey])

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Meetings</h1>
          <p className="mt-1 text-sm text-gray-500">
            View and manage board and committee meetings.
          </p>
        </div>
        {canCreateMeeting && (
          <Link
            to="/meetings/new"
            className="self-start rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark sm:self-auto"
          >
            New Meeting
          </Link>
        )}
      </div>

      {/* Filters */}
      <div className="flex gap-4">
        <div className="max-w-xs">
          <label htmlFor="committee-filter" className="block text-sm font-medium text-gray-700">
            Committee
          </label>
          <select
            id="committee-filter"
            className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
            value={selectedCommitteeId ?? ''}
            onChange={(e) => setSelectedCommitteeId(e.target.value || null)}
          >
            <option value="">All Committees</option>
            <option value="board">Full Board</option>
            {memberships.map((m) => (
              <option key={m.committee.id} value={m.committee.id}>
                {m.committee.name}
              </option>
            ))}
          </select>
        </div>

        <div className="max-w-xs">
          <label htmlFor="status-filter" className="block text-sm font-medium text-gray-700">
            Status
          </label>
          <select
            id="status-filter"
            className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value as MeetingStatus | 'all')}
          >
            <option value="all">All</option>
            <option value="scheduled">Scheduled</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
      </div>

      {/* Upcoming meetings */}
      <section aria-labelledby="upcoming-heading" className="space-y-2">
        <h2 id="upcoming-heading" className="text-sm font-semibold uppercase tracking-wider text-gray-500">
          Upcoming
        </h2>
        <div className="rounded-xl border border-gray-200 bg-white">
          {isLoading ? (
            <div className="flex items-center justify-center p-12">
              <div className="mx-auto h-6 w-6 animate-spin rounded-full border-4 border-navy border-t-transparent" />
              <span className="ml-3 text-sm text-gray-500">Loading meetings...</span>
            </div>
          ) : error ? (
            <div className="p-12 text-center text-sm text-red-500">{error}</div>
          ) : upcoming.length === 0 ? (
            <div className="p-8 text-center text-sm text-gray-400">
              {meetings.length === 0 ? 'No meetings found' : 'No upcoming meetings'}
            </div>
          ) : (
            <MeetingTable
              meetings={upcoming}
              onOpen={(id) => navigate(`/meetings/${id}`)}
              markNext
              readiness={readiness}
            />
          )}
        </div>
      </section>

      {/* Past meetings (collapsed by default) */}
      {!isLoading && !error && past.length > 0 && (
        <section className="space-y-2">
          <button
            type="button"
            onClick={() => setShowPast((v) => !v)}
            aria-expanded={pastOpen}
            className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-gray-500 hover:text-gray-700"
          >
            <span aria-hidden="true">{pastOpen ? '▾' : '▸'}</span>
            Past ({past.length})
            {wrapUpCount > 0 && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium normal-case tracking-normal text-amber-800">
                {wrapUpCount} {wrapUpCount === 1 ? 'needs' : 'need'} wrap-up
              </span>
            )}
          </button>
          {pastOpen && (
            <div className="rounded-xl border border-gray-200 bg-white">
              <MeetingTable meetings={past} onOpen={(id) => navigate(`/meetings/${id}`)} />
            </div>
          )}
        </section>
      )}

      {/* Full-year calendar view (honors the filters above) */}
      {!isLoading && !error && <YearCalendar meetings={meetings} />}
    </div>
  )
}

function MeetingTable({
  meetings,
  onOpen,
  markNext = false,
  readiness,
}: {
  meetings: MeetingWithDetails[]
  onOpen: (id: string) => void
  /** Tag the first non-cancelled meeting as "Next". */
  markNext?: boolean
  /** When given, shows a "Preparation" column in place of Status (badges by the title instead). */
  readiness?: Record<string, Readiness>
}) {
  const nextId = markNext ? meetings.find((m) => m.status !== 'cancelled')?.id : undefined
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-gray-200 text-left text-xs font-medium uppercase tracking-wider text-gray-500">
            <th className="px-4 py-3">Date</th>
            <th className="px-4 py-3">Title</th>
            <th className="px-4 py-3">Committee</th>
            {!readiness && <th className="px-4 py-3">Status</th>}
            {readiness && <th className="px-4 py-3">Preparation</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {meetings.map((meeting) => {
            const wrapUp = needsWrapUp(meeting)
            return (
              <tr
                key={meeting.id}
                onClick={() => onOpen(meeting.id)}
                className="cursor-pointer transition-colors hover:bg-gray-50"
              >
                <td className="px-4 py-4 text-sm text-gray-500">
                  <span className="block whitespace-nowrap">{formatDay(meeting.meeting_date)}</span>
                  <span className="block whitespace-nowrap text-xs text-gray-400">{formatTime(meeting.meeting_date)}</span>
                </td>
                <td className="px-4 py-4 text-sm font-medium text-gray-900">
                  <a
                    href={`/meetings/${meeting.id}`}
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      onOpen(meeting.id)
                    }}
                    className="hover:underline"
                  >
                    {meeting.title}
                  </a>
                  {readiness && meeting.status !== 'scheduled' && (
                    <span
                      className={`ml-2 whitespace-nowrap rounded-full px-2 py-0.5 align-middle text-[10px] font-semibold capitalize ${statusColors[meeting.status]}`}
                    >
                      {meeting.status.replace('_', ' ')}
                    </span>
                  )}
                  {meeting.id === nextId && (
                    <span className="ml-2 rounded-full bg-navy px-2 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wide text-white">
                      Next
                    </span>
                  )}
                </td>
                <td className="px-4 py-4 text-sm text-gray-500">
                  {meeting.committee?.name ?? 'Full Board'}
                </td>
                {!readiness && (
                  <td className="px-4 py-4">
                    {wrapUp ? (
                      <span
                        className="whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800"
                        title="The meeting date has passed but it was never ended. Open it to end the meeting and finish the minutes."
                      >
                        Needs wrap-up
                      </span>
                    ) : (
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${statusColors[meeting.status]}`}
                      >
                        {meeting.status.replace('_', ' ')}
                      </span>
                    )}
                  </td>
                )}
                {readiness && (
                  <td className="px-4 py-4">
                    <ReadinessSummary
                      readiness={meeting.status === 'cancelled' ? undefined : readiness[meeting.id]}
                    />
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function ReadinessSummary({ readiness }: { readiness?: Readiness }) {
  if (!readiness) return <span className="text-xs text-gray-300">—</span>
  const steps = readinessSteps(readiness)
  const missing = steps.filter((s) => !s.done)
  const tooltip = steps.map((s) => `${s.done ? '✓' : '○'} ${s.label}`).join('\n')
  if (missing.length === 0) {
    return (
      <span className="whitespace-nowrap text-xs font-medium text-green-700" title={tooltip}>
        ✓ Ready
      </span>
    )
  }
  return (
    <ul className="space-y-0.5 text-xs text-amber-700" title={tooltip}>
      {missing.map((s) => (
        <li key={s.key} className="whitespace-nowrap">
          ○ {s.short}
        </li>
      ))}
    </ul>
  )
}
