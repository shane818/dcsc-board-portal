import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useMeetingAttendees } from '../../hooks/useMeetingAttendees'
import { useCommitteeMembers } from '../../hooks/useCommitteeMembers'
import { useCommitteeGuests } from '../../hooks/useCommitteeGuests'
import { BOARD_ROLES, meetingBoardProfiles } from '../../lib/meetingInvitees'
import type { AttendanceMode, CommitteeGuest, Profile } from '../../types/database'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

const ROLE_LABEL: Record<string, string> = {
  chair: 'Chair',
  vice_chair: 'Vice Chair',
  secretary: 'Secretary',
  treasurer: 'Treasurer',
  board_member: 'Board Member',
  staff: 'Staff',
}

const MODE_LABELS: { value: AttendanceMode; label: string }[] = [
  { value: 'in_person', label: 'In Person' },
  { value: 'virtual', label: 'Virtual' },
  { value: 'absent', label: 'Absent' },
]

const MODE_COLORS: Record<AttendanceMode, string> = {
  in_person: 'bg-green-100 text-green-800',
  virtual: 'bg-navy/10 text-navy',
  absent: 'bg-gray-100 text-gray-500',
}

interface Props {
  meetingId: string
  profiles: Profile[]
  canEdit: boolean
  committeeId: string | null
  /** Show the full list at first (otherwise just the summary line with a toggle). */
  defaultOpen?: boolean
  /** Called after any change, so the page can refresh its invite list and vote pickers. */
  onChange?: () => void
}

export default function AttendanceSection({ meetingId, profiles, canEdit, committeeId, defaultOpen = true, onChange }: Props) {
  const [open, setOpen] = useState(defaultOpen)
  const { data: attendees, isLoading, refetch: refetchAttendees } = useMeetingAttendees(meetingId)
  const refetch = () => {
    refetchAttendees()
    onChange?.()
  }
  const { data: committeeMembers } = useCommitteeMembers(committeeId)
  const { data: regularGuests, refetch: refetchRegularGuests } = useCommitteeGuests(committeeId)
  const [saving, setSaving] = useState<string | null>(null)
  const [showStaffPicker, setShowStaffPicker] = useState(false)
  const [showBoardPicker, setShowBoardPicker] = useState(false)
  const [showGuestForm, setShowGuestForm] = useState(false)
  const [guestName, setGuestName] = useState('')
  const [guestTitle, setGuestTitle] = useState('')
  const [guestOrg, setGuestOrg] = useState('')
  const [guestEmail, setGuestEmail] = useState('')
  const [guestRegular, setGuestRegular] = useState(false)
  const [guestSaving, setGuestSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Separate attendee records by category
  const boardAttendees = attendees.filter((a) => a.attendee_category === 'board_member')
  const staffAttendees = attendees.filter((a) => a.attendee_category === 'staff')
  const guestAttendees = attendees.filter((a) => a.attendee_category === 'guest')

  // Expected board attendees. A committee meeting lists that committee's members
  // (Admin → Committees) plus any board member already recorded here (ad-hoc adds);
  // a full-board meeting lists every active board member.
  const boardProfiles = meetingBoardProfiles({ committeeId, committeeMembers, attendees, profiles }).sort((a, b) => {
    const order = ['chair', 'vice_chair', 'secretary', 'treasurer', 'board_member']
    return order.indexOf(a.role) - order.indexOf(b.role) || a.full_name.localeCompare(b.full_name)
  })
  const memberIdSet = new Set(committeeMembers.map((m) => m.profile_id))

  // For the "Add board member" picker: active board members not already expected
  // (only meaningful on committee meetings; empty for full board since all are shown).
  const expectedBoardIdSet = new Set(boardProfiles.map((p) => p.id))
  const availableBoardProfiles = profiles
    .filter((p) => BOARD_ROLES.has(p.role) && p.is_active && !expectedBoardIdSet.has(p.id))
    .sort((a, b) => a.full_name.localeCompare(b.full_name))

  // Staff profiles that are standard attendees and not yet in attendees list
  const standardStaffProfiles = profiles.filter(
    (p) => p.role === 'staff' && p.is_standard_attendee && p.is_active
  )

  // Staff rows: everyone recorded, plus (on a committee meeting) staff who sit on
  // the committee, listed even before their attendance is recorded.
  const staffAttendeeProfileIds = new Set(staffAttendees.map((a) => a.profile_id))
  const committeeStaff = committeeId
    ? profiles.filter(
        (p) => p.role === 'staff' && p.is_active && memberIdSet.has(p.id) && !staffAttendeeProfileIds.has(p.id)
      )
    : []
  const staffRows: { key: string; attendeeId: string | null; profileId: string | null; name: string; title: string | null; mode: AttendanceMode }[] = [
    ...staffAttendees.map((a) => ({
      key: a.id,
      attendeeId: a.id,
      profileId: a.profile_id,
      name: a.profile?.full_name ?? '—',
      title: a.profile?.job_title ?? null,
      mode: a.attendance_mode,
    })),
    ...committeeStaff.map((p) => ({
      key: p.id,
      attendeeId: null,
      profileId: p.id,
      name: p.full_name,
      title: p.job_title,
      mode: 'absent' as AttendanceMode,
    })),
  ]
  const listedStaffIds = new Set(staffRows.map((r) => r.profileId))
  // All staff not yet listed (for picker)
  const availableStaff = profiles.filter((p) => p.role === 'staff' && p.is_active && !listedStaffIds.has(p.id))

  // Regular guests of the committee who aren't recorded on this meeting yet
  const sameGuest = (g: CommitteeGuest) =>
    guestAttendees.some(
      (a) =>
        (g.email && a.guest_email && a.guest_email.toLowerCase() === g.email.toLowerCase()) ||
        (a.guest_name ?? '').trim().toLowerCase() === g.name.trim().toLowerCase()
    )
  const pendingRegularGuests = regularGuests.filter((g) => !sameGuest(g))

  // Quorum: present = in_person or virtual. A committee meeting counts only the
  // committee's own members (ad-hoc attendees don't change the quorum).
  const quorumProfiles = committeeId ? boardProfiles.filter((p) => memberIdSet.has(p.id)) : boardProfiles
  const boardPresentCount = quorumProfiles.filter((p) => {
    const record = boardAttendees.find((a) => a.profile_id === p.id)
    return record && record.attendance_mode !== 'absent'
  }).length
  const quorumMet = boardPresentCount > Math.floor(quorumProfiles.length / 2)

  // Get mode for a profile from attendees list
  function getMode(profileId: string, category: string): AttendanceMode {
    const record = attendees.find((a) => a.profile_id === profileId && a.attendee_category === category)
    return record?.attendance_mode ?? 'absent'
  }

  async function setAttendanceMode(profileId: string, category: 'board_member' | 'staff', mode: AttendanceMode) {
    setSaving(profileId)
    setError(null)
    const existing = attendees.find((a) => a.profile_id === profileId && a.attendee_category === category)
    if (existing) {
      const { error } = await supabase
        .from('meeting_attendees')
        .update({ attendance_mode: mode })
        .eq('id', existing.id)
      if (error) setError(error.message)
    } else {
      const { error } = await supabase.from('meeting_attendees').insert({
        meeting_id: meetingId,
        profile_id: profileId,
        attendee_category: category,
        attendance_mode: mode,
      })
      if (error) setError(error.message)
    }
    refetch()
    setSaving(null)
  }

  async function addStaffAttendee(profileId: string) {
    setSaving(profileId)
    setError(null)
    const { error } = await supabase.from('meeting_attendees').insert({
      meeting_id: meetingId,
      profile_id: profileId,
      attendee_category: 'staff',
      attendance_mode: 'in_person',
    })
    if (error) setError(error.message)
    refetch()
    setSaving(null)
    setShowStaffPicker(false)
  }

  async function addBoardAttendee(profileId: string) {
    setSaving(profileId)
    setError(null)
    const { error } = await supabase.from('meeting_attendees').insert({
      meeting_id: meetingId,
      profile_id: profileId,
      attendee_category: 'board_member',
      attendance_mode: 'in_person',
    })
    if (error) setError(error.message)
    refetch()
    setSaving(null)
    setShowBoardPicker(false)
  }

  function resetGuestForm() {
    setGuestName('')
    setGuestTitle('')
    setGuestOrg('')
    setGuestEmail('')
    setGuestRegular(false)
    setShowGuestForm(false)
  }

  async function addGuest() {
    if (!guestName.trim()) return
    const email = guestEmail.trim()
    if (email && !EMAIL_RE.test(email)) return setError('That email address doesn’t look right.')
    if (guestRegular && !email) return setError('Add an email so this regular guest gets the committee’s invites.')
    setGuestSaving(true)
    setError(null)
    const { error } = await supabase.from('meeting_attendees').insert({
      meeting_id: meetingId,
      profile_id: null,
      attendee_category: 'guest',
      attendance_mode: 'in_person',
      guest_name: guestName.trim(),
      guest_title: guestTitle.trim() || null,
      guest_organization: guestOrg.trim() || null,
      guest_email: email || null,
    })
    if (error) {
      setError(error.message)
    } else if (guestRegular && committeeId) {
      const { error: gErr } = await supabase.from('committee_guests').insert({
        committee_id: committeeId,
        name: guestName.trim(),
        email,
        title: guestTitle.trim() || null,
        organization: guestOrg.trim() || null,
      })
      if (gErr)
        setError(
          gErr.code === '23505'
            ? 'Added to this meeting. That email is already a regular guest of the committee.'
            : `Added to this meeting, but couldn’t save them as a regular guest: ${gErr.message}`
        )
      refetchRegularGuests()
      resetGuestForm()
    } else {
      resetGuestForm()
    }
    refetch()
    setGuestSaving(false)
  }

  /** Record a regular guest of the committee as attending this meeting. */
  async function addRegularGuest(g: CommitteeGuest, mode: AttendanceMode) {
    setSaving(g.id)
    setError(null)
    const { error } = await supabase.from('meeting_attendees').insert({
      meeting_id: meetingId,
      profile_id: null,
      attendee_category: 'guest',
      attendance_mode: mode,
      guest_name: g.name,
      guest_title: g.title,
      guest_organization: g.organization,
      guest_email: g.email,
    })
    if (error) setError(error.message)
    refetch()
    setSaving(null)
  }

  async function setGuestMode(attendeeId: string, mode: AttendanceMode) {
    setSaving(attendeeId)
    setError(null)
    const { error } = await supabase.from('meeting_attendees').update({ attendance_mode: mode }).eq('id', attendeeId)
    if (error) setError(error.message)
    refetch()
    setSaving(null)
  }

  async function removeAttendee(attendeeId: string) {
    setError(null)
    const { error } = await supabase.from('meeting_attendees').delete().eq('id', attendeeId)
    if (error) setError(error.message)
    else refetch()
  }

  // Auto-populate standard staff on first load
  async function autoPopulateStandardStaff() {
    const missing = standardStaffProfiles.filter((p) => !staffAttendeeProfileIds.has(p.id))
    if (missing.length === 0) return
    const rows = missing.map((p) => ({
      meeting_id: meetingId,
      profile_id: p.id,
      attendee_category: 'staff' as const,
      attendance_mode: 'in_person' as AttendanceMode,
    }))
    await supabase.from('meeting_attendees').upsert(rows, { onConflict: 'meeting_id,profile_id', ignoreDuplicates: true })
    refetch()
  }

  // Trigger auto-populate once when component loads and there are no staff records yet
  const [autoPopulated, setAutoPopulated] = useState(false)
  if (!isLoading && !autoPopulated && staffAttendees.length === 0 && standardStaffProfiles.length > 0 && canEdit) {
    setAutoPopulated(true)
    autoPopulateStandardStaff()
  }

  const presentCount = attendees.filter(
    (a) => a.attendee_category !== 'guest' && a.attendance_mode !== 'absent'
  ).length + guestAttendees.length

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold text-gray-900">Attendance</h2>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${quorumMet ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
            {boardPresentCount}/{quorumProfiles.length} {committeeId ? 'committee members' : 'board'} present
            {quorumMet ? ' · Quorum' : ' · No quorum'}
          </span>
          {presentCount > 0 && (
            <span className="text-xs text-gray-500">{presentCount} total attending</span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="text-xs font-medium text-navy hover:text-navy-dark"
        >
          {open ? 'Hide list ▴' : canEdit ? 'Show and record attendance ▾' : 'Show list ▾'}
        </button>
      </div>

      {error && (
        <div className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {!open ? null : isLoading ? (
        <div className="mt-4 flex justify-center">
          <div className="h-5 w-5 animate-spin rounded-full border-4 border-navy border-t-transparent" />
        </div>
      ) : (
        <div className="mt-4 space-y-5">
          {/* Board Members */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Board Members</h3>
              {canEdit && availableBoardProfiles.length > 0 && (
                <button
                  onClick={() => setShowBoardPicker(!showBoardPicker)}
                  className="text-xs text-navy hover:text-navy-dark font-medium"
                >
                  + Add board member
                </button>
              )}
            </div>
            {showBoardPicker && (
              <div className="mb-2 rounded-lg border border-gray-200 bg-gray-50 p-2">
                <p className="mb-1 text-xs text-gray-500">Select a board member to add:</p>
                <div className="space-y-1">
                  {availableBoardProfiles.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => addBoardAttendee(p.id)}
                      disabled={saving === p.id}
                      className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-navy/5 disabled:opacity-50"
                    >
                      {p.full_name}
                      <span className="ml-1 text-xs text-gray-400">— {ROLE_LABEL[p.role] ?? p.role}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {committeeId && boardProfiles.length === 0 && (
              <p className="mb-2 text-xs text-gray-400">
                No committee members assigned — add them in Admin → Committees, or use "Add board member".
              </p>
            )}
            <ul className="divide-y divide-gray-100">
              {boardProfiles.map((p) => {
                const mode = getMode(p.id, 'board_member')
                const isSaving = saving === p.id
                return (
                  <li key={p.id} className={`flex items-center justify-between py-2 ${isSaving ? 'opacity-50' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <span className="text-sm font-medium text-gray-900">{p.full_name}</span>
                      <span className="ml-2 text-xs text-gray-400">{ROLE_LABEL[p.role] ?? p.role}</span>
                    </div>
                    <div className="flex gap-1">
                      {MODE_LABELS.map(({ value, label }) => (
                        <button
                          key={value}
                          disabled={!canEdit || isSaving}
                          onClick={() => canEdit && setAttendanceMode(p.id, 'board_member', value)}
                          className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${
                            mode === value
                              ? MODE_COLORS[value]
                              : 'bg-white text-gray-400 hover:bg-gray-100 border border-gray-200'
                          } disabled:cursor-default`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>

          {/* Staff */}
          {(staffRows.length > 0 || availableStaff.length > 0) && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Staff</h3>
                {canEdit && availableStaff.length > 0 && (
                  <button
                    onClick={() => setShowStaffPicker(!showStaffPicker)}
                    className="text-xs text-navy hover:text-navy-dark font-medium"
                  >
                    + Add Staff
                  </button>
                )}
              </div>
              {showStaffPicker && (
                <div className="mb-2 rounded-lg border border-gray-200 bg-gray-50 p-2">
                  <p className="mb-1 text-xs text-gray-500">Select staff to add:</p>
                  <div className="space-y-1">
                    {availableStaff.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => addStaffAttendee(p.id)}
                        disabled={saving === p.id}
                        className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-navy/5 disabled:opacity-50"
                      >
                        {p.full_name}
                        {p.job_title && <span className="ml-1 text-xs text-gray-400">— {p.job_title}</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <ul className="divide-y divide-gray-100">
                {staffRows.map((r) => {
                  const isSaving = saving === r.profileId
                  return (
                    <li key={r.key} className={`flex items-center justify-between py-2 ${isSaving ? 'opacity-50' : ''}`}>
                      <div className="min-w-0 flex-1">
                        <span className="text-sm font-medium text-gray-900">{r.name}</span>
                        {r.title && <span className="ml-2 text-xs text-gray-400">{r.title}</span>}
                        {!r.attendeeId && <span className="ml-2 text-xs text-gray-400">· committee member</span>}
                      </div>
                      <div className="flex items-center gap-1">
                        {MODE_LABELS.map(({ value, label }) => (
                          <button
                            key={value}
                            disabled={!canEdit || isSaving}
                            onClick={() => r.profileId && canEdit && setAttendanceMode(r.profileId, 'staff', value)}
                            className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${
                              r.mode === value
                                ? MODE_COLORS[value]
                                : 'bg-white text-gray-400 hover:bg-gray-100 border border-gray-200'
                            } disabled:cursor-default`}
                          >
                            {label}
                          </button>
                        ))}
                        {canEdit && r.attendeeId && (
                          <button
                            onClick={() => removeAttendee(r.attendeeId!)}
                            className="ml-1 text-xs text-gray-300 hover:text-red-400"
                            title="Remove"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {/* Guests */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Guests {guestAttendees.length > 0 && `(${guestAttendees.length})`}
              </h3>
              {canEdit && (
                <button
                  onClick={() => setShowGuestForm(!showGuestForm)}
                  className="text-xs text-navy hover:text-navy-dark font-medium"
                >
                  + Add Guest
                </button>
              )}
            </div>
            {showGuestForm && (
              <div className="mb-2 rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    placeholder="Guest name *"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
                  />
                  <input
                    type="text"
                    placeholder="Title (optional)"
                    value={guestTitle}
                    onChange={(e) => setGuestTitle(e.target.value)}
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
                  />
                  <input
                    type="text"
                    placeholder="Organization (optional)"
                    value={guestOrg}
                    onChange={(e) => setGuestOrg(e.target.value)}
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
                  />
                </div>
                <input
                  type="email"
                  placeholder={guestRegular ? 'Email *' : 'Email (optional, adds them to the calendar invite)'}
                  value={guestEmail}
                  onChange={(e) => setGuestEmail(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
                />
                {committeeId && (
                  <label className="flex items-start gap-2 text-xs text-gray-600">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={guestRegular}
                      onChange={(e) => setGuestRegular(e.target.checked)}
                    />
                    Regular guest of this committee: list them at future meetings and add them to its calendar invites
                  </label>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={addGuest}
                    disabled={!guestName.trim() || guestSaving}
                    className="rounded-lg bg-navy px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-dark disabled:opacity-50"
                  >
                    {guestSaving ? 'Adding...' : 'Add Guest'}
                  </button>
                  <button
                    onClick={resetGuestForm}
                    className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {pendingRegularGuests.length > 0 && (
              <ul className="mb-1 divide-y divide-gray-100">
                {pendingRegularGuests.map((g) => (
                  <li key={g.id} className={`flex items-center justify-between py-2 ${saving === g.id ? 'opacity-50' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <span className="text-sm font-medium text-gray-900">{g.name}</span>
                      {g.title && <span className="ml-2 text-xs text-gray-600">{g.title}</span>}
                      {g.organization && <span className="ml-2 text-xs text-gray-400">{g.organization}</span>}
                      <span className="ml-2 text-xs text-gray-400">· regular guest</span>
                    </div>
                    {canEdit ? (
                      <div className="flex gap-1">
                        {MODE_LABELS.filter((m) => m.value !== 'absent').map(({ value, label }) => (
                          <button
                            key={value}
                            disabled={saving === g.id}
                            onClick={() => addRegularGuest(g, value)}
                            className="rounded-full border border-gray-200 bg-white px-2.5 py-0.5 text-xs font-medium text-gray-400 transition-colors hover:bg-gray-100"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span className="text-xs text-gray-400">Not recorded</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {guestAttendees.length === 0 && pendingRegularGuests.length === 0 && !showGuestForm ? (
              <p className="text-xs text-gray-400">No guests.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {guestAttendees.map((a) => (
                  <li key={a.id} className={`flex items-center justify-between py-2 ${saving === a.id ? 'opacity-50' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <span className="text-sm font-medium text-gray-900">{a.guest_name}</span>
                      {a.guest_title && (
                        <span className="ml-2 text-xs text-gray-600">{a.guest_title}</span>
                      )}
                      {a.guest_organization && (
                        <span className="ml-2 text-xs text-gray-400">{a.guest_organization}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {MODE_LABELS.filter((m) => m.value !== 'absent').map(({ value, label }) => (
                        <button
                          key={value}
                          disabled={!canEdit || saving === a.id}
                          onClick={() => canEdit && a.attendance_mode !== value && setGuestMode(a.id, value)}
                          className={`rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors ${
                            a.attendance_mode === value
                              ? MODE_COLORS[value]
                              : 'bg-white text-gray-400 hover:bg-gray-100 border border-gray-200'
                          } disabled:cursor-default`}
                        >
                          {label}
                        </button>
                      ))}
                      {canEdit && (
                        <button
                          onClick={() => removeAttendee(a.id)}
                          className="ml-1 text-xs text-gray-300 hover:text-red-400"
                          title="Remove guest"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
