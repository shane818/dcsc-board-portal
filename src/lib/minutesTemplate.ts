import { supabase } from './supabase'
import type {
  Meeting,
  Profile,
  AgendaItem,
  AgendaItemMotion,
  MeetingAttendeeWithProfile,
  MeetingFormat,
} from '../types/database'

interface DraftMinutesToReview {
  id: string
  meeting_id: string
  meeting_title: string
  meeting_date: string
}

interface TemplateInput {
  meeting: Meeting
  attendees: MeetingAttendeeWithProfile[]
  agendaItems: AgendaItem[]
  /** Board-scope motions keyed by agenda_item_id. */
  motionsByAgendaItem: Record<string, AgendaItemMotion>
  /** Committee-scope motions keyed by agenda_item_id. */
  committeeMotionsByAgendaItem: Record<string, AgendaItemMotion>
  /** Presenter display names keyed by agenda_item_id (members + guests, ordered). */
  presentersByItem: Record<string, string[]>
  profilesById: Map<string, Profile>
  pendingMinutes: DraftMinutesToReview[]
  chairProfile: Profile | undefined
}

/** Joins a list of names into "A", "A and B", or "A, B and C". */
function joinNames(names: string[]): string {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

// ----- Pure formatting helpers -----
//
// The output follows the club's approved minutes format (e.g. the October 28
// and November 18, 2025 minutes): a centered title block, "Attendance",
// "Call to Order", one section per agenda item, motions as
//   **Motion:** <what>
//   Moved by <name>
//   Seconded by <name>
//   Motion carried unanimously (N votes in favor)
// and "Meeting Adjourned". The archive-minutes function renders the title
// block (the "# " line and the bold lines right under it) centered under the logo.

/** "Tuesday November 18, 2025" (no comma after the weekday, as in the approved minutes) */
function formatLongDate(iso: string): string {
  const d = new Date(iso)
  const weekday = d.toLocaleDateString('en-US', { weekday: 'long' })
  const rest = d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
  return `${weekday} ${rest}`
}

function formatShortDate(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

/** "7:03 pm" */
function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).toLowerCase()
}

function attendeeName(a: MeetingAttendeeWithProfile): { name: string; isGuest: boolean } {
  if (a.attendee_category === 'guest') {
    let n = a.guest_name ?? 'Unknown guest'
    if (a.guest_title) n = `${n}, ${a.guest_title}`
    return { name: n, isGuest: true }
  }
  return { name: a.profile?.full_name ?? 'Unknown', isGuest: false }
}

/** "In-Person", "Online" or "In-Person/Online", from who actually attended how. */
function formatLabel(meeting: Meeting, attendees: MeetingAttendeeWithProfile[]): string {
  const inPerson = attendees.some((a) => a.attendance_mode === 'in_person')
  const online = attendees.some((a) => a.attendance_mode === 'virtual')
  if (inPerson && online) return 'In-Person/Online'
  if (online) return 'Online'
  if (inPerson) return 'In-Person'
  const byFormat: Record<MeetingFormat, string> = { in_person: 'In-Person', virtual: 'Online', hybrid: 'In-Person/Online' }
  return meeting.meeting_format ? byFormat[meeting.meeting_format] : 'In-Person'
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** The motion block: what was moved, who moved and seconded it, and the result. */
function motionBlock(
  motion: AgendaItemMotion,
  fallbackSubject: string,
  profilesById: Map<string, Profile>,
  label = 'Motion'
): string[] {
  const who = (id: string | null | undefined) => (id ? profilesById.get(id)?.full_name ?? '[Member name]' : '[Member name]')
  const what = motion.notes?.trim() || `Approve the ${fallbackSubject}`

  const yes = motion.yes_count ?? 0
  const no = motion.no_count ?? 0
  const abstain = motion.abstain_count ?? 0
  const tally = `${plural(yes, 'vote')} in favor, ${no} opposed, ${plural(abstain, 'abstention')}`
  let result: string
  if (motion.result === 'carried') {
    if (no === 0 && abstain === 0) {
      result = yes > 0 ? `Motion carried unanimously (${plural(yes, 'vote')} in favor)` : 'Motion carried unanimously'
    } else {
      result = `Motion carried (${tally})`
    }
  } else if (motion.result === 'failed') {
    result = `Motion failed (${tally})`
  } else if (motion.result === 'tabled') {
    result = 'Motion tabled'
  } else {
    result = '[Result of vote]'
  }

  return [`**${label}:** ${what}`, '', `Moved by ${who(motion.motion_by)}`, `Seconded by ${who(motion.seconded_by)}`, result]
}

// ----- Agenda item placeholder generator -----

/** A plain starting sentence for an agenda item that has no description, for
 *  the minute-taker to replace with what happened. */
function buildAgendaPlaceholder(presenterName: string | null, title: string): string {
  if (/executive session/i.test(title)) {
    return `The board entered Executive Session at [time] and management was excused.`
  }
  if (/approval of minutes/i.test(title)) {
    return presenterName ? `${presenterName} presented the minutes for approval.` : 'The minutes were presented for approval.'
  }
  if (!presenterName) return `${title}: [summary of the discussion].`
  if (/\bupdate\b/i.test(title)) return `${presenterName} provided the ${title}. [Summary]`
  return `${presenterName} presented the ${title}. [Summary]`
}

// ----- Main template generator -----

export function generateMinutesMarkdown(input: TemplateInput): string {
  const {
    meeting,
    attendees,
    agendaItems,
    motionsByAgendaItem,
    committeeMotionsByAgendaItem,
    presentersByItem,
    profilesById,
    pendingMinutes,
    chairProfile,
  } = input

  const boardAttendees = attendees.filter((a) => a.attendee_category === 'board_member')
  const staffAttendees = attendees.filter((a) => a.attendee_category === 'staff' && a.attendance_mode !== 'absent')
  const guestAttendees = attendees.filter((a) => a.attendee_category === 'guest' && a.attendance_mode !== 'absent')

  const names = (list: MeetingAttendeeWithProfile[]) => list.map((a) => attendeeName(a).name)
  const boardInPerson = names(boardAttendees.filter((a) => a.attendance_mode === 'in_person'))
  const boardOnline = names(boardAttendees.filter((a) => a.attendance_mode === 'virtual'))
  const boardAbsent = names(boardAttendees.filter((a) => a.attendance_mode === 'absent'))
  const staffNames = names(staffAttendees)
  const guestNames = names(guestAttendees)

  const lines: string[] = []

  // ---- Title block (centered in the PDF) ----
  lines.push('# Board Meeting Minutes')
  lines.push(`**Date: ${formatLongDate(meeting.meeting_date)}**`)
  lines.push(`**Start Time: ${formatTime(meeting.meeting_date)}**`)
  lines.push(`**${formatLabel(meeting, attendees)}**`)
  lines.push('')

  // ---- Attendance ----
  lines.push('## Attendance')
  lines.push('')
  if (boardInPerson.length > 0) {
    lines.push('**Board Members Present (In-person):**')
    lines.push(boardInPerson.join(', '))
    lines.push('')
  }
  if (boardOnline.length > 0) {
    lines.push('**Board Members Present (Online):**')
    lines.push(boardOnline.join(', '))
    lines.push('')
  }
  if (boardAbsent.length > 0) {
    lines.push(`(Not present: ${joinNames(boardAbsent)})`)
    lines.push('')
  }
  if (staffNames.length > 0) {
    lines.push('**Staff Present:**')
    lines.push(staffNames.join(', '))
    lines.push('')
  }
  if (guestNames.length > 0) {
    lines.push('**Guests Present:**')
    lines.push(guestNames.join(', '))
    lines.push('')
  }

  // ---- Call to Order ----
  const chairName = chairProfile?.full_name ?? '[Chair name]'
  lines.push('## Call to Order')
  lines.push('')
  lines.push(`The meeting was called to order at ${formatTime(meeting.meeting_date)} by Chair ${chairName} with a quorum present.`)
  lines.push('')

  // ---- Approval of prior minutes (when this meeting is reviewing drafts) ----
  const sortedAgenda = [...agendaItems].sort((a, b) => a.order_position - b.order_position)
  const minutesItem = sortedAgenda.find((i) => /approval of minutes/i.test(i.title))
  if (pendingMinutes.length > 0 && !minutesItem) {
    lines.push('## Approval of Minutes')
    lines.push('')
    for (const pm of pendingMinutes) {
      lines.push(`**Motion:** Approve meeting minutes from ${formatShortDate(pm.meeting_date)}`)
      lines.push('')
      lines.push('Moved by [Member name]')
      lines.push('Seconded by [Member name]')
      lines.push('Motion carried unanimously ([#] votes in favor)')
      lines.push('')
    }
  }

  // ---- Agenda Items ----
  for (const item of sortedAgenda) {
    lines.push(`## ${item.title}`)
    lines.push('')

    // Multiple presenters (members + guests). Fall back to legacy single presenter_id.
    let presenterNames = presentersByItem[item.id] ?? []
    if (presenterNames.length === 0 && item.presenter_id) {
      const legacy = profilesById.get(item.presenter_id)?.full_name
      if (legacy) presenterNames = [legacy]
    }
    const presenterName = presenterNames.length > 0 ? joinNames(presenterNames) : null

    if (item.description?.trim()) {
      lines.push(item.description.trim())
    } else {
      lines.push(buildAgendaPlaceholder(presenterName, item.title))
    }
    lines.push('')

    // Approval of minutes: name the minutes being approved
    const subject =
      item === minutesItem && pendingMinutes.length > 0
        ? `meeting minutes from ${joinNames(pendingMinutes.map((pm) => formatShortDate(pm.meeting_date)))}`
        : item.title

    const motion = motionsByAgendaItem[item.id]
    if (motion) {
      lines.push(...motionBlock(motion, subject, profilesById))
      lines.push('')
    }

    const committeeMotion = committeeMotionsByAgendaItem[item.id]
    if (committeeMotion) {
      lines.push(...motionBlock(committeeMotion, subject, profilesById, 'Committee motion'))
      lines.push('')
    }
  }

  // ---- Adjournment ----
  lines.push('## Meeting Adjourned')
  lines.push('')
  lines.push(`The meeting adjourned at ${meeting.adjourned_at ? formatTime(meeting.adjourned_at) : '[time]'}.`)

  return lines.join('\n')
}

// ----- Data fetcher: pulls everything needed and returns the markdown -----

export async function buildMinutesTemplate(meetingId: string): Promise<string> {
  // Parallel fetches
  const [meetingRes, attendeesRes, agendaRes, motionsRes, presentersRes, pendingRes, profilesRes] = await Promise.all([
    supabase.from('meetings').select('*').eq('id', meetingId).single(),
    supabase
      .from('meeting_attendees')
      .select('*, profile:profiles!profile_id(id, full_name, role, is_active)')
      .eq('meeting_id', meetingId),
    supabase.from('agenda_items').select('*').eq('meeting_id', meetingId),
    supabase
      .from('agenda_item_motions')
      .select('*, agenda_item:agenda_items!agenda_item_id(meeting_id)')
      .eq('agenda_item.meeting_id', meetingId),
    supabase
      .from('agenda_item_presenters')
      .select('agenda_item_id, profile_id, guest_name, order_position, agenda_item:agenda_items!agenda_item_id(meeting_id), profile:profiles!profile_id(full_name)')
      .eq('agenda_item.meeting_id', meetingId),
    supabase
      .from('meeting_minutes_for_review')
      .select(
        'id, minutes_id, minutes:meeting_minutes!minutes_id(id, meeting_id, meeting:meetings!meeting_id(title, meeting_date))'
      )
      .eq('reviewing_meeting_id', meetingId),
    supabase.from('profiles').select('*'),
  ])

  if (meetingRes.error || !meetingRes.data) {
    throw new Error('Failed to load meeting: ' + (meetingRes.error?.message ?? 'unknown'))
  }

  const meeting = meetingRes.data as Meeting
  const attendees = (attendeesRes.data ?? []) as MeetingAttendeeWithProfile[]
  const agendaItems = (agendaRes.data ?? []) as AgendaItem[]
  const allProfiles = (profilesRes.data ?? []) as Profile[]

  const profilesById = new Map(allProfiles.map((p) => [p.id, p]))

  // Split motions by scope, keyed by agenda_item_id
  const motionsByAgendaItem: Record<string, AgendaItemMotion> = {}
  const committeeMotionsByAgendaItem: Record<string, AgendaItemMotion> = {}
  for (const m of (motionsRes.data ?? []) as AgendaItemMotion[]) {
    if (m.vote_scope === 'committee') committeeMotionsByAgendaItem[m.agenda_item_id] = m
    else motionsByAgendaItem[m.agenda_item_id] = m
  }

  // Build presenter display-name lists keyed by agenda_item_id (ordered)
  const presentersByItem: Record<string, string[]> = {}
  const rawPresenters = ((presentersRes.data ?? []) as any[])
    .slice()
    .sort((a, b) => (a.order_position ?? 0) - (b.order_position ?? 0))
  for (const p of rawPresenters) {
    const name = p.guest_name ?? p.profile?.full_name
    if (!name) continue
    if (!presentersByItem[p.agenda_item_id]) presentersByItem[p.agenda_item_id] = []
    presentersByItem[p.agenda_item_id].push(name)
  }

  // Flatten pending minutes
  const pendingMinutes: DraftMinutesToReview[] = ((pendingRes.data ?? []) as any[])
    .map((r) => ({
      id: r.minutes_id,
      meeting_id: r.minutes?.meeting_id,
      meeting_title: r.minutes?.meeting?.title ?? 'Untitled meeting',
      meeting_date: r.minutes?.meeting?.meeting_date ?? '',
    }))
    .sort((a, b) => new Date(a.meeting_date).getTime() - new Date(b.meeting_date).getTime())

  // Find chair: from this meeting's attendees who has role=chair
  const chairProfile = allProfiles.find((p) => p.role === 'chair' && p.is_active)

  return generateMinutesMarkdown({
    meeting,
    attendees,
    agendaItems,
    motionsByAgendaItem,
    committeeMotionsByAgendaItem,
    presentersByItem,
    profilesById,
    pendingMinutes,
    chairProfile,
  })
}
