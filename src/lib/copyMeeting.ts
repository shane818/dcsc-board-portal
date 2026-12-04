import { supabase } from './supabase'
import type { MeetingFormat } from '../types/database'

/** A meeting that can be used as a starting point (for the picker). */
export interface MeetingChoice {
  id: string
  title: string
  meeting_date: string
  committee_name: string | null
}

export interface TemplateAgendaItem {
  title: string
  description: string | null
  duration_minutes: number | null
  requires_approval: boolean
  requires_committee_approval: boolean
  presenters: { profile_id: string | null; guest_name: string | null }[]
}

export interface MeetingTemplate {
  id: string
  title: string
  committee_id: string | null
  description: string | null
  meeting_date: string
  ends_at: string | null
  meeting_format: MeetingFormat | null
  location: string | null
  video_url: string | null
  minute_taker_id: string | null
  agenda: TemplateAgendaItem[]
}

/** Recent meetings the person can see, newest first (cancelled ones left out). */
export async function listMeetingChoices(limit = 40): Promise<MeetingChoice[]> {
  const { data, error } = await supabase
    .from('meetings')
    .select('id, title, meeting_date, committee:committees(name)')
    .neq('status', 'cancelled')
    .order('meeting_date', { ascending: false })
    .limit(limit)
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as {
    id: string
    title: string
    meeting_date: string
    committee: { name: string } | null
  }[]).map((m) => ({ id: m.id, title: m.title, meeting_date: m.meeting_date, committee_name: m.committee?.name ?? null }))
}

/** The meeting's settings and agenda (without attachments, statuses or vote results). */
export async function loadMeetingTemplate(meetingId: string): Promise<MeetingTemplate> {
  const [meeting, agenda] = await Promise.all([
    supabase
      .from('meetings')
      .select('id, title, committee_id, description, meeting_date, ends_at, meeting_format, location, video_url, minute_taker_id')
      .eq('id', meetingId)
      .single(),
    supabase
      .from('agenda_items')
      .select(
        'title, description, duration_minutes, requires_approval, requires_committee_approval, order_position, presenters:agenda_item_presenters(profile_id, guest_name, order_position)'
      )
      .eq('meeting_id', meetingId)
      .order('order_position', { ascending: true }),
  ])
  if (meeting.error) throw new Error(meeting.error.message)
  if (agenda.error) throw new Error(agenda.error.message)

  type Row = Omit<TemplateAgendaItem, 'presenters'> & {
    presenters: { profile_id: string | null; guest_name: string | null; order_position: number }[] | null
  }
  return {
    ...(meeting.data as Omit<MeetingTemplate, 'agenda'>),
    agenda: ((agenda.data ?? []) as Row[]).map((r) => ({
      title: r.title,
      description: r.description,
      duration_minutes: r.duration_minutes,
      requires_approval: r.requires_approval,
      requires_committee_approval: r.requires_committee_approval,
      presenters: [...(r.presenters ?? [])]
        .sort((a, b) => a.order_position - b.order_position)
        .map((p) => ({ profile_id: p.profile_id, guest_name: p.guest_name })),
    })),
  }
}

/** Adds the agenda items (and their presenters) to a meeting, in order. */
export async function copyAgendaItems(meetingId: string, items: TemplateAgendaItem[]): Promise<void> {
  for (const [i, item] of items.entries()) {
    const firstMember = item.presenters.find((p) => p.profile_id)?.profile_id ?? null
    const { data, error } = await supabase
      .from('agenda_items')
      .insert({
        meeting_id: meetingId,
        order_position: i + 1,
        title: item.title,
        description: item.description,
        duration_minutes: item.duration_minutes,
        requires_approval: item.requires_approval,
        requires_committee_approval: item.requires_committee_approval,
        presenter_id: firstMember, // legacy single presenter, kept in sync
      })
      .select('id')
      .single()
    if (error) throw new Error(`"${item.title}": ${error.message}`)
    const rows = item.presenters.map((p, order) =>
      p.profile_id
        ? { agenda_item_id: data.id, profile_id: p.profile_id, order_position: order }
        : { agenda_item_id: data.id, guest_name: p.guest_name, order_position: order }
    )
    if (rows.length > 0) {
      const { error: pErr } = await supabase.from('agenda_item_presenters').insert(rows)
      if (pErr) throw new Error(`Presenters for "${item.title}": ${pErr.message}`)
    }
  }
}
