import { supabase } from './supabase'
import { startOfToday } from './meetingTiming'

export interface MeetingForReadiness {
  id: string
  committee_id: string | null
  meeting_date: string
  status: string
  minute_taker_id: string | null
}

export interface Readiness {
  agendaCount: number
  materialsCount: number
  hasMinuteTaker: boolean
  /** Draft minutes already attached for approval at this meeting. */
  minutesAttached: number
  /**
   * Draft minutes from earlier meetings of the same committee (or the full board)
   * that aren't attached anywhere yet and would naturally be approved here —
   * counted only for the first upcoming meeting after them.
   */
  minutesWaiting: number
}

export interface ReadinessStep {
  key: 'agenda' | 'materials' | 'minuteTaker' | 'minutes'
  done: boolean
  label: string
  short: string
}

/** The steps shown for a meeting, in order. "Minutes to approve" appears only when there are any. */
export function readinessSteps(r: Readiness): ReadinessStep[] {
  const steps: ReadinessStep[] = [
    {
      key: 'agenda',
      done: r.agendaCount > 0,
      label: r.agendaCount > 0 ? `Agenda: ${r.agendaCount} ${r.agendaCount === 1 ? 'item' : 'items'}` : 'No agenda yet',
      short: r.agendaCount > 0 ? `Agenda ${r.agendaCount}` : 'No agenda',
    },
    {
      key: 'materials',
      done: r.materialsCount > 0,
      label: r.materialsCount > 0 ? `Materials: ${r.materialsCount} attached` : 'No meeting materials yet',
      short: r.materialsCount > 0 ? `Materials ${r.materialsCount}` : 'No materials',
    },
    {
      key: 'minuteTaker',
      done: r.hasMinuteTaker,
      label: r.hasMinuteTaker ? 'Minute-taker assigned' : 'No minute-taker assigned',
      short: r.hasMinuteTaker ? 'Minute-taker' : 'No minute-taker',
    },
  ]
  if (r.minutesAttached > 0 || r.minutesWaiting > 0) {
    steps.push({
      key: 'minutes',
      done: r.minutesWaiting === 0,
      label:
        r.minutesWaiting > 0
          ? r.minutesWaiting === 1
            ? "Draft minutes from an earlier meeting aren't attached for approval"
            : `${r.minutesWaiting} sets of draft minutes from earlier meetings aren't attached for approval`
          : `Minutes to approve: ${r.minutesAttached} attached`,
      short: r.minutesWaiting > 0 ? 'Minutes not attached' : 'Minutes to approve',
    })
  }
  return steps
}

/** Loads readiness for several meetings in a handful of queries. */
export async function loadReadiness(meetings: MeetingForReadiness[]): Promise<Record<string, Readiness>> {
  const ids = meetings.map((m) => m.id)
  if (ids.length === 0) return {}

  const [agenda, materials, links, drafts, upcoming] = await Promise.all([
    supabase.from('agenda_items').select('meeting_id').in('meeting_id', ids),
    supabase.from('document_references').select('meeting_id').in('meeting_id', ids),
    supabase.from('meeting_minutes_for_review').select('reviewing_meeting_id, minutes_id'),
    supabase
      .from('meeting_minutes')
      .select('id, meeting:meetings!meeting_id(committee_id, meeting_date)')
      .eq('status', 'draft'),
    supabase
      .from('meetings')
      .select('id, committee_id, meeting_date')
      .neq('status', 'cancelled')
      .gte('meeting_date', startOfToday().toISOString())
      .order('meeting_date', { ascending: true }),
  ])
  const firstError = [agenda, materials, links, drafts, upcoming].find((r) => r.error)?.error
  if (firstError) throw new Error(firstError.message)

  const countBy = (rows: { meeting_id: string | null }[] | null) => {
    const out: Record<string, number> = {}
    for (const r of rows ?? []) if (r.meeting_id) out[r.meeting_id] = (out[r.meeting_id] ?? 0) + 1
    return out
  }
  const agendaCounts = countBy(agenda.data)
  const materialCounts = countBy(materials.data)

  const attachedAnywhere = new Set((links.data ?? []).map((l) => l.minutes_id))
  const attachedHere: Record<string, number> = {}
  for (const l of links.data ?? []) attachedHere[l.reviewing_meeting_id] = (attachedHere[l.reviewing_meeting_id] ?? 0) + 1

  // Each unattached draft belongs to the first upcoming meeting of the same committee after it
  const waiting: Record<string, number> = {}
  for (const d of (drafts.data ?? []) as unknown as {
    id: string
    meeting: { committee_id: string | null; meeting_date: string } | null
  }[]) {
    if (attachedAnywhere.has(d.id) || !d.meeting) continue
    const draftDate = new Date(d.meeting.meeting_date)
    const target = (upcoming.data ?? []).find(
      (m) => m.committee_id === d.meeting!.committee_id && new Date(m.meeting_date) > draftDate
    )
    if (target) waiting[target.id] = (waiting[target.id] ?? 0) + 1
  }

  const out: Record<string, Readiness> = {}
  for (const m of meetings) {
    out[m.id] = {
      agendaCount: agendaCounts[m.id] ?? 0,
      materialsCount: materialCounts[m.id] ?? 0,
      hasMinuteTaker: !!m.minute_taker_id,
      minutesAttached: attachedHere[m.id] ?? 0,
      minutesWaiting: waiting[m.id] ?? 0,
    }
  }
  return out
}
