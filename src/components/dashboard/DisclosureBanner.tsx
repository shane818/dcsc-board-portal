import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import {
  formatDay,
  isSigned,
  latestPerCycle,
  listAwaitingCountersign,
  listCycles,
  listMyDisclosures,
  todayYmd,
} from '../../lib/disclosures'
import type { ConflictDisclosure, DisclosureCycle } from '../../types/database'

/** Dashboard prompt: your unsigned disclosure, and (for reviewers) how many wait for a countersignature. */
export default function DisclosureBanner() {
  const { profile } = useAuth()
  const [todo, setTodo] = useState<{ d: ConflictDisclosure; c: DisclosureCycle }[]>([])
  const [awaiting, setAwaiting] = useState(0)

  useEffect(() => {
    if (!profile) return
    let cancelled = false
    ;(async () => {
      try {
        const [cycles, mine] = await Promise.all([listCycles(), listMyDisclosures(profile.id)])
        const byId = new Map(cycles.map((c) => [c.id, c]))
        const today = todayYmd()
        const open = [...latestPerCycle(mine).values()]
          .filter((d) => !isSigned(d.status))
          .map((d) => ({ d, c: byId.get(d.cycle_id)! }))
          .filter((x) => x.c && x.c.opens_on <= today)
          .sort((a, b) => a.c.due_on.localeCompare(b.c.due_on))
        const reviewing = cycles.filter((c) => c.reviewer_ids.includes(profile.id)).map((c) => c.id)
        const waiting = await listAwaitingCountersign(reviewing, profile.id)
        if (!cancelled) {
          setTodo(open)
          setAwaiting(waiting.length)
        }
      } catch {
        /* the banner is optional; the Disclosures page shows errors */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [profile])

  if (todo.length === 0 && awaiting === 0) return null
  const today = todayYmd()

  return (
    <div className="space-y-3">
      {todo.map(({ d, c }) => {
        const overdue = c.due_on < today
        return (
          <div
            key={d.id}
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-4 ${
              overdue ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'
            }`}
          >
            <div>
              <p className={`text-sm font-semibold ${overdue ? 'text-red-800' : 'text-amber-900'}`}>
                {d.version > 1 ? `Finish your update to the ${c.title}` : `Please complete your ${c.title}`}
              </p>
              <p className={`text-xs ${overdue ? 'text-red-700' : 'text-amber-800'}`}>
                {overdue ? `It was due ${formatDay(c.due_on)}.` : `Due ${formatDay(c.due_on)}.`} It takes about five minutes
                {d.prefilled_from ? ', and last year’s answers are already filled in' : ''}.
              </p>
            </div>
            <Link to={`/disclosures/${d.id}`} className="rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark">
              {d.status === 'draft' ? 'Continue' : 'Fill out now'}
            </Link>
          </div>
        )
      })}
      {awaiting > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-5 py-4">
          <p className="text-sm font-medium text-blue-900">
            {awaiting} conflict of interest {awaiting === 1 ? 'disclosure is' : 'disclosures are'} waiting for your countersignature.
          </p>
          <Link to="/disclosures" className="rounded-lg border border-blue-300 bg-white px-4 py-2 text-sm font-medium text-blue-800 hover:bg-blue-50">
            Review
          </Link>
        </div>
      )}
    </div>
  )
}
