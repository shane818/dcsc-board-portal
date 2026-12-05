import type { CommitteeGuest, MeetingAttendee, Profile } from '../types/database'
import type { MembershipWithProfile } from '../hooks/useCommitteeMembers'

/**
 * Who a meeting's calendar invite goes to.
 *
 * - Committee meeting: the committee's active members, plus the committee's
 *   regular guests. Never the whole board.
 * - Full-board meeting: every active portal member.
 * - Either way, plus any guest recorded on this meeting with an email.
 *
 * Emails are de-duplicated case-insensitively; the first spelling wins.
 */
export function meetingInviteEmails(opts: {
  committeeId: string | null | undefined
  committeeMembers: MembershipWithProfile[]
  committeeGuests: CommitteeGuest[]
  /** Active profiles only */
  activeProfiles: Profile[]
  attendees: Pick<MeetingAttendee, 'attendee_category' | 'guest_email'>[]
}): string[] {
  const { committeeId, committeeMembers, committeeGuests, activeProfiles, attendees } = opts
  const activeIds = new Set(activeProfiles.map((p) => p.id))
  const base = committeeId
    ? [
        ...committeeMembers.filter((m) => activeIds.has(m.profile_id)).map((m) => m.profile.email),
        ...committeeGuests.map((g) => g.email),
      ]
    : activeProfiles.map((p) => p.email)
  const meetingGuests = attendees.filter((a) => a.attendee_category === 'guest').map((a) => a.guest_email)

  const seen = new Set<string>()
  const out: string[] = []
  for (const e of [...base, ...meetingGuests]) {
    const v = (e ?? '').trim()
    if (!v || seen.has(v.toLowerCase())) continue
    seen.add(v.toLowerCase())
    out.push(v)
  }
  return out
}

/** Board-role profiles who belong at this meeting: everyone for a full-board
 *  meeting; for a committee meeting, its members plus anyone already recorded
 *  as a board attendee (an ad-hoc add). Used for attendance and vote pickers. */
export function meetingBoardProfiles(opts: {
  committeeId: string | null | undefined
  committeeMembers: Pick<MembershipWithProfile, 'profile_id'>[]
  attendees: Pick<MeetingAttendee, 'attendee_category' | 'profile_id'>[]
  profiles: Profile[]
}): Profile[] {
  const { committeeId, committeeMembers, attendees, profiles } = opts
  const board = profiles.filter((p) => BOARD_ROLES.has(p.role) && p.is_active)
  if (!committeeId) return board
  const ids = new Set<string>([
    ...committeeMembers.map((m) => m.profile_id),
    ...attendees.filter((a) => a.attendee_category === 'board_member' && a.profile_id).map((a) => a.profile_id as string),
  ])
  return board.filter((p) => ids.has(p.id))
}

export const BOARD_ROLES: ReadonlySet<string> = new Set(['chair', 'vice_chair', 'secretary', 'treasurer', 'board_member'])
