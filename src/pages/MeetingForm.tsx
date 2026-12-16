import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useCommittees } from '../hooks/useCommittees'
import { useAllCommittees } from '../hooks/useAllCommittees'
import { useCommitteeMembers } from '../hooks/useCommitteeMembers'
import { useMeeting } from '../hooks/useMeeting'
import { useDraftMinutes, type DraftMinutesSummary } from '../hooks/useDraftMinutes'
import { useProfiles } from '../hooks/useProfiles'
import { supabase } from '../lib/supabase'
import { org } from '../config/org'
import type { MeetingFormat } from '../types/database'
import {
  copyAgendaItems,
  listMeetingChoices,
  loadMeetingTemplate,
  type MeetingChoice,
  type MeetingTemplate,
} from '../lib/copyMeeting'

const INPUT =
  'mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy'

const FORMATS: { value: MeetingFormat; label: string }[] = [
  { value: 'in_person', label: 'In person' },
  { value: 'virtual', label: 'Virtual' },
  { value: 'hybrid', label: 'Hybrid' },
]

interface ReviewLink {
  minutes_id: string
  reviewing_meeting_id: string
  reviewing_title: string | null
}

function formatShortDate(iso: string): string {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/** Local date and time parts ("2026-12-15", "18:30") of an ISO timestamp. */
function localParts(iso: string): { date: string; time: string } {
  const d = new Date(iso)
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString()
  return { date: local.slice(0, 10), time: local.slice(11, 16) }
}

function combine(date: string, time: string): Date {
  return new Date(`${date}T${time}`)
}

/** "18:30" + 90 → "20:00"; '' if it would run past midnight. */
function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number)
  const total = h * 60 + m + minutes
  if (total >= 24 * 60) return ''
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function lengthLabel(start: string, end: string): string {
  if (!start || !end) return ''
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  const mins = eh * 60 + em - (sh * 60 + sm)
  if (mins <= 0) return ''
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return [h ? `${h} hr` : '', m ? `${m} min` : ''].filter(Boolean).join(' ')
}

/** Adds https:// to links pasted without it; returns null if it isn't a link. */
function normalizeVideoUrl(raw: string): string | null {
  const v = raw.trim()
  if (!v) return ''
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`
  return /^https?:\/\/[^\s/]+\.[^\s/]+\S*$/i.test(withScheme) ? withScheme : null
}

export default function MeetingForm() {
  const navigate = useNavigate()
  const { id } = useParams<{ id: string }>()
  const isEditMode = Boolean(id)
  const [searchParams] = useSearchParams()

  const { profile, isOfficer } = useAuth()
  const { data: memberships } = useCommittees(profile?.id)
  const { data: allCommittees } = useAllCommittees()
  const { data: existingMeeting, isLoading: meetingLoading } = useMeeting(id)
  const { data: draftMinutes } = useDraftMinutes(id)
  const { data: profiles } = useProfiles()

  const [initialized, setInitialized] = useState(!isEditMode)
  const [committeeId, setCommitteeId] = useState<string>('')
  const [title, setTitle] = useState('')
  // New meetings get a suggested title until the person types their own
  const [titleEdited, setTitleEdited] = useState(isEditMode)
  const [description, setDescription] = useState('')
  const [date, setDate] = useState('')
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [endEdited, setEndEdited] = useState(isEditMode)
  const [meetingFormat, setMeetingFormat] = useState<MeetingFormat | ''>('')
  const [location, setLocation] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [minuteTakerId, setMinuteTakerId] = useState<string>('')
  const [selectedDraftIds, setSelectedDraftIds] = useState<string[]>([])
  // Until someone ticks a box, the right drafts are pre-selected automatically
  // (Editing a meeting that already has minutes attached keeps exactly those.)
  const [draftsTouched, setDraftsTouched] = useState(false)
  const [showOtherDrafts, setShowOtherDrafts] = useState(false)
  const [reviewLinks, setReviewLinks] = useState<ReviewLink[]>([])
  // Other upcoming meetings, so drafts are only pre-ticked for the first meeting after them
  const [upcomingMeetings, setUpcomingMeetings] = useState<
    { id: string; committee_id: string | null; meeting_date: string }[]
  >([])
  // "Start from a previous meeting" (new meetings only; ?from=<id> preselects one)
  const [sourceId, setSourceId] = useState(isEditMode ? '' : searchParams.get('from') ?? '')
  const [choices, setChoices] = useState<MeetingChoice[]>([])
  const [template, setTemplate] = useState<MeetingTemplate | null>(null)
  const [templateError, setTemplateError] = useState<string | null>(null)
  const [skippedAgenda, setSkippedAgenda] = useState<Set<number>>(new Set())
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: committeeMembers } = useCommitteeMembers(committeeId || null)

  // New meetings start with the video link from the last meeting of the same group
  // (full board or committee), so a standing link owned by the organization carries
  // forward. Only fills an empty field, or replaces a link it filled in itself.
  const [carriedVideo, setCarriedVideo] = useState('')
  const videoUrlRef = useRef(videoUrl)
  const carriedVideoRef = useRef(carriedVideo)
  useEffect(() => {
    videoUrlRef.current = videoUrl
    carriedVideoRef.current = carriedVideo
  }, [videoUrl, carriedVideo])
  useEffect(() => {
    if (isEditMode || sourceId) return
    let cancelled = false
    let q = supabase
      .from('meetings')
      .select('video_url')
      .not('video_url', 'is', null)
      .order('meeting_date', { ascending: false })
      .limit(1)
    q = committeeId ? q.eq('committee_id', committeeId) : q.is('committee_id', null)
    q.then(({ data }) => {
      if (cancelled) return
      const link = (data?.[0] as { video_url: string } | undefined)?.video_url ?? ''
      const current = videoUrlRef.current.trim()
      if (current !== '' && current !== carriedVideoRef.current) return
      setVideoUrl(link)
      setCarriedVideo(link)
    })
    return () => {
      cancelled = true
    }
  }, [committeeId, isEditMode, sourceId])
  const groupName = committeeId ? allCommittees.find((c) => c.id === committeeId)?.name ?? 'committee' : 'full-board'

  // Populate the form when editing (once the meeting has loaded)
  if (existingMeeting && !initialized) {
    setInitialized(true)
    setCommitteeId(existingMeeting.committee_id ?? '')
    setTitle(existingMeeting.title)
    setDescription(existingMeeting.description ?? '')
    const start = localParts(existingMeeting.meeting_date)
    setDate(start.date)
    setStartTime(start.time)
    setEndTime(existingMeeting.ends_at ? localParts(existingMeeting.ends_at).time : '')
    setMeetingFormat(existingMeeting.meeting_format ?? '')
    setLocation(existingMeeting.location ?? '')
    setVideoUrl(existingMeeting.video_url ?? '')
    setMinuteTakerId(existingMeeting.minute_taker_id ?? '')
  }

  // Which draft minutes are already attached to which meeting
  useEffect(() => {
    supabase
      .from('meeting_minutes_for_review')
      .select('minutes_id, reviewing_meeting_id, reviewing:meetings!reviewing_meeting_id(title)')
      .then(({ data }) => {
        const links: ReviewLink[] = ((data ?? []) as unknown as {
          minutes_id: string
          reviewing_meeting_id: string
          reviewing: { title: string } | null
        }[]).map((r) => ({
          minutes_id: r.minutes_id,
          reviewing_meeting_id: r.reviewing_meeting_id,
          reviewing_title: r.reviewing?.title ?? null,
        }))
        setReviewLinks(links)
        if (id) {
          const mine = links.filter((l) => l.reviewing_meeting_id === id).map((l) => l.minutes_id)
          setSelectedDraftIds(mine)
          if (mine.length > 0) setDraftsTouched(true)
        }
      })
  }, [id])

  useEffect(() => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    supabase
      .from('meetings')
      .select('id, committee_id, meeting_date')
      .neq('status', 'cancelled')
      .gte('meeting_date', today.toISOString())
      .then(({ data }) => setUpcomingMeetings(data ?? []))
  }, [])

  useEffect(() => {
    if (isEditMode) return
    listMeetingChoices()
      .then(setChoices)
      .catch(() => setChoices([]))
  }, [isEditMode])

  // Copy the chosen meeting's settings into the form (the date stays the person's to pick)
  useEffect(() => {
    if (!sourceId) return
    let cancelled = false
    loadMeetingTemplate(sourceId)
      .then((t) => {
        if (cancelled) return
        setTemplate(t)
        setTemplateError(null)
        setSkippedAgenda(new Set())
        setCommitteeId(t.committee_id ?? '')
        setDescription(t.description ?? '')
        setMeetingFormat(t.meeting_format ?? '')
        setLocation(t.location ?? '')
        setVideoUrl(t.video_url ?? '')
        setMinuteTakerId(t.minute_taker_id ?? '')
        setStartTime(localParts(t.meeting_date).time)
        setEndTime(t.ends_at ? localParts(t.ends_at).time : '')
        setEndEdited(true)
        setTitle('')
        setTitleEdited(false)
      })
      .catch((err) => !cancelled && setTemplateError((err as Error).message))
    return () => {
      cancelled = true
    }
  }, [sourceId])

  function chooseSource(value: string) {
    setSourceId(value)
    if (!value) {
      setTemplate(null)
      setTemplateError(null)
    }
  }

  const agendaToCopy = template ? template.agenda.filter((_, i) => !skippedAgenda.has(i)) : []

  // Officers see all active committees; committee chairs see only their own
  const availableCommittees = isOfficer
    ? allCommittees.filter((c) => c.is_active)
    : memberships.filter((m) => m.role === 'chair').map((m) => m.committee)
  const committee = availableCommittees.find((c) => c.id === committeeId) ?? null

  // ---- Title suggestion ----
  const monthName = date ? combine(date, '12:00').toLocaleDateString('en-US', { month: 'long' }) : ''
  const suggestedTitle = monthName ? `${monthName} ${committee ? `${committee.name} Meeting` : 'Board Meeting'}` : ''
  const titleValue = titleEdited ? title : suggestedTitle

  // ---- Time ----
  function handleStartChange(v: string) {
    setStartTime(v)
    // Suggest an end time: 90 minutes for the full board, an hour for committees
    if (!endEdited && v) setEndTime(addMinutes(v, committeeId ? 60 : 90))
  }
  const endBeforeStart = !!startTime && !!endTime && endTime <= startTime
  const meetingStart = date && startTime ? combine(date, startTime) : null

  // ---- Where ----
  const showLocation = meetingFormat !== 'virtual'
  const showVideo = meetingFormat !== 'in_person'
  const normalizedVideo = normalizeVideoUrl(videoUrl)
  const videoInvalid = showVideo && normalizedVideo === null

  // ---- Minute-taker: committee members first ----
  const memberIds = new Set(committeeMembers.map((m) => m.profile_id))
  const memberProfiles = committeeId ? (profiles ?? []).filter((p) => memberIds.has(p.id)) : []
  const otherProfiles = (profiles ?? []).filter((p) => !committeeId || !memberIds.has(p.id))

  // ---- Minutes to approve ----
  // Mirrors can_manage_meeting(): officers, or whoever created the meeting
  const canAttachMinutes = isOfficer || !isEditMode || (!!profile && existingMeeting?.created_by === profile.id)
  const attachedElsewhere = (d: DraftMinutesSummary) =>
    reviewLinks.find((l) => l.minutes_id === d.id && l.reviewing_meeting_id !== id) ?? null
  const isRelevant = (d: DraftMinutesSummary) =>
    d.committee_id === (committeeId || null) && (!meetingStart || new Date(d.meeting_date) < meetingStart)
  const relevantDrafts = draftMinutes.filter(isRelevant)
  const otherDrafts = draftMinutes.filter((d) => !isRelevant(d))
  // An earlier upcoming meeting of the same committee would review it first
  const earlierMeetingTakesIt = (d: DraftMinutesSummary) =>
    !!meetingStart &&
    upcomingMeetings.some(
      (m) =>
        m.id !== id &&
        m.committee_id === (committeeId || null) &&
        new Date(m.meeting_date) > new Date(d.meeting_date) &&
        new Date(m.meeting_date) < meetingStart
    )
  // Nothing is pre-ticked until the date is known
  const autoSelected = meetingStart
    ? relevantDrafts.filter((d) => !attachedElsewhere(d) && !earlierMeetingTakesIt(d)).map((d) => d.id)
    : []
  const effectiveSelected = draftsTouched ? selectedDraftIds : autoSelected

  function toggleDraft(minutesId: string) {
    const base = effectiveSelected
    setSelectedDraftIds(base.includes(minutesId) ? base.filter((x) => x !== minutesId) : [...base, minutesId])
    setDraftsTouched(true)
  }

  async function syncDraftMinutesLinks(meetingId: string, selected: string[]) {
    const { data: existing } = await supabase
      .from('meeting_minutes_for_review')
      .select('id, minutes_id')
      .eq('reviewing_meeting_id', meetingId)

    const existingMap = new Map((existing ?? []).map((r) => [r.minutes_id, r.id]))
    const selectedSet = new Set(selected)

    const toDelete = (existing ?? []).filter((r) => !selectedSet.has(r.minutes_id)).map((r) => r.id)
    if (toDelete.length > 0) {
      const { error: delErr } = await supabase.from('meeting_minutes_for_review').delete().in('id', toDelete)
      if (delErr) throw new Error(`Could not update minutes for review: ${delErr.message}`)
    }

    const toInsert = selected
      .filter((mid) => !existingMap.has(mid))
      .map((mid) => ({ reviewing_meeting_id: meetingId, minutes_id: mid, added_by: profile?.id ?? null }))
    if (toInsert.length > 0) {
      const { error: insErr } = await supabase.from('meeting_minutes_for_review').insert(toInsert)
      if (insErr) throw new Error(`Could not link minutes for review: ${insErr.message}`)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!profile) return
    if (!titleValue.trim()) return setError('Give the meeting a title.')
    if (!date || !startTime) return setError('Choose the date and start time.')
    if (endBeforeStart) return setError('The end time must be after the start time.')
    if (videoInvalid) return setError("The video link doesn't look like a web address (e.g. https://meet.google.com/abc-defg-hij).")

    setIsSubmitting(true)
    setError(null)

    try {
      const payload = {
        committee_id: committeeId || null,
        title: titleValue.trim(),
        description: description.trim() || null,
        meeting_date: combine(date, startTime).toISOString(),
        ends_at: endTime ? combine(date, endTime).toISOString() : null,
        meeting_format: meetingFormat || null,
        location: showLocation ? location.trim() || null : null,
        video_url: showVideo ? normalizedVideo || null : null,
        minute_taker_id: minuteTakerId || null,
      }

      let meetingId: string
      if (isEditMode && id) {
        const { data, error: updateError } = await supabase.from('meetings').update(payload).eq('id', id).select().single()
        if (updateError) throw updateError
        meetingId = data.id
      } else {
        const { data, error: insertError } = await supabase
          .from('meetings')
          .insert({ ...payload, created_by: profile.id })
          .select()
          .single()
        if (insertError) throw insertError
        meetingId = data.id
      }

      // Officers and the meeting's creator can attach minutes for approval
      if (canAttachMinutes) {
        try {
          await syncDraftMinutesLinks(meetingId, effectiveSelected)
        } catch (linkErr) {
          // The meeting itself saved — don't leave the user on the form (a re-submit
          // would create a duplicate). Tell them, then continue to the meeting.
          window.alert(`The meeting was saved, but: ${(linkErr as Error).message}`)
        }
      }
      if (!isEditMode && agendaToCopy.length > 0) {
        try {
          await copyAgendaItems(meetingId, agendaToCopy)
        } catch (copyErr) {
          window.alert(
            `The meeting was saved, but not all of the agenda could be copied (${(copyErr as Error).message}). Add the rest on the meeting page.`
          )
        }
      }
      navigate(`/meetings/${meetingId}`)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setIsSubmitting(false)
    }
  }

  if (isEditMode && (meetingLoading || !initialized)) {
    return (
      <div className="flex items-center justify-center p-12">
        <div className="mx-auto h-6 w-6 animate-spin rounded-full border-4 border-navy border-t-transparent" />
      </div>
    )
  }

  const draftRow = (dm: DraftMinutesSummary) => {
    const elsewhere = attachedElsewhere(dm)
    return (
      <label key={dm.id} className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-gray-50">
        <input
          type="checkbox"
          checked={effectiveSelected.includes(dm.id)}
          onChange={() => toggleDraft(dm.id)}
          className="rounded border-gray-300"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-gray-900">{dm.meeting_title}</p>
          <p className="text-xs text-gray-400">
            {formatShortDate(dm.meeting_date)} · draft
            {elsewhere && <> · already on {elsewhere.reviewing_title ?? 'another meeting'}</>}
          </p>
        </div>
      </label>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <Link to={isEditMode ? `/meetings/${id}` : '/meetings'} className="text-sm text-navy hover:text-navy-dark">
          &larr; {isEditMode ? 'Back to meeting' : 'Back to Meetings'}
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">{isEditMode ? 'Edit Meeting' : 'New Meeting'}</h1>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-6">
        <form onSubmit={handleSubmit} className="space-y-8" noValidate>
          {/* Start from a previous meeting */}
          {!isEditMode && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <label htmlFor="copy-from" className="block text-sm font-medium text-gray-700">
                Start from a previous meeting <span className="font-normal text-gray-400">(optional)</span>
              </label>
              <select id="copy-from" className={INPUT} value={sourceId} onChange={(e) => chooseSource(e.target.value)}>
                <option value="">— Start from scratch —</option>
                {sourceId && !choices.some((c) => c.id === sourceId) && template && (
                  <option value={sourceId}>{template.title}</option>
                )}
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {formatShortDate(c.meeting_date)} · {c.title}
                    {c.committee_name ? ` (${c.committee_name})` : ''}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-gray-500">
                {templateError
                  ? `Couldn't load that meeting: ${templateError}`
                  : template
                    ? `Copied the committee, times, place, minute-taker and ${template.agenda.length} agenda ${template.agenda.length === 1 ? 'item' : 'items'} from "${template.title}". Choose the new date below.`
                    : 'Copies the committee, times, place, minute-taker and agenda. Attachments, notes and votes are not copied.'}
              </p>
            </div>
          )}

          {/* What */}
          <fieldset className="space-y-4">
            <legend className="text-xs font-semibold uppercase tracking-wider text-gray-500">What</legend>
            <div>
              <label htmlFor="committee" className="block text-sm font-medium text-gray-700">
                Committee
              </label>
              <select id="committee" className={INPUT} value={committeeId} onChange={(e) => setCommitteeId(e.target.value)}>
                <option value="">Full Board</option>
                {availableCommittees.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="title" className="block text-sm font-medium text-gray-700">
                Title
              </label>
              <input
                id="title"
                type="text"
                required
                className={INPUT}
                value={titleValue}
                placeholder={date ? '' : 'Choose a date below and a title is suggested'}
                onChange={(e) => {
                  setTitle(e.target.value)
                  setTitleEdited(true)
                }}
              />
              {!titleEdited && suggestedTitle && (
                <p className="mt-1 text-xs text-gray-400">Suggested from the committee and date — change it if you like.</p>
              )}
            </div>
            <div>
              <label htmlFor="description" className="block text-sm font-medium text-gray-700">
                Description <span className="font-normal text-gray-400">(optional)</span>
              </label>
              <textarea
                id="description"
                rows={2}
                className={INPUT}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </fieldset>

          {/* When */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wider text-gray-500">When</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="meeting-date" className="block text-sm font-medium text-gray-700">
                  Date
                </label>
                <input id="meeting-date" type="date" required className={INPUT} value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div>
                <label htmlFor="start-time" className="block text-sm font-medium text-gray-700">
                  Starts
                </label>
                <input
                  id="start-time"
                  type="time"
                  required
                  className={INPUT}
                  value={startTime}
                  onChange={(e) => handleStartChange(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="end-time" className="block text-sm font-medium text-gray-700">
                  Ends <span className="font-normal text-gray-400">(optional)</span>
                </label>
                <input
                  id="end-time"
                  type="time"
                  className={`${INPUT} ${endBeforeStart ? 'border-red-400' : ''}`}
                  value={endTime}
                  onChange={(e) => {
                    setEndTime(e.target.value)
                    setEndEdited(true)
                  }}
                />
              </div>
            </div>
            <p className={`text-xs ${endBeforeStart ? 'text-red-600' : 'text-gray-400'}`}>
              {endBeforeStart
                ? 'The end time must be after the start time.'
                : lengthLabel(startTime, endTime)
                  ? `${lengthLabel(startTime, endTime)} — calendar invites use this.`
                  : "Calendar invites use the end time; without one they use the agenda's length."}
            </p>
          </fieldset>

          {/* Where */}
          <fieldset className="space-y-4">
            <legend className="text-xs font-semibold uppercase tracking-wider text-gray-500">Where</legend>
            <div role="radiogroup" aria-label="Format" className="inline-flex rounded-lg border border-gray-300 p-0.5">
              {FORMATS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={meetingFormat === f.value}
                  onClick={() => setMeetingFormat(meetingFormat === f.value ? '' : f.value)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    meetingFormat === f.value ? 'bg-navy text-white' : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {showLocation && (
              <div>
                <label htmlFor="location" className="block text-sm font-medium text-gray-700">
                  Location {meetingFormat === '' && <span className="font-normal text-gray-400">(optional)</span>}
                </label>
                <input
                  id="location"
                  type="text"
                  className={INPUT}
                  value={location}
                  placeholder="e.g. 1140 Connecticut Ave NW, Suite 1200"
                  onChange={(e) => setLocation(e.target.value)}
                />
              </div>
            )}
            {showVideo && (
              <div>
                <label htmlFor="video-url" className="block text-sm font-medium text-gray-700">
                  Video link {meetingFormat === '' && <span className="font-normal text-gray-400">(optional)</span>}
                </label>
                <input
                  id="video-url"
                  type="url"
                  className={`${INPUT} ${videoInvalid ? 'border-red-400' : ''}`}
                  value={videoUrl}
                  placeholder="Paste the Zoom, Google Meet or Teams link"
                  onChange={(e) => setVideoUrl(e.target.value)}
                />
                <p className={`mt-1 text-xs ${videoInvalid ? 'text-red-600' : 'text-gray-400'}`}>
                  {videoInvalid
                    ? "That doesn't look like a web address."
                    : 'Shown as a "Join video call" button on the meeting page and added to calendar invites.'}
                  {!videoInvalid && carriedVideo && videoUrl === carriedVideo && ` Same link as the last ${groupName} meeting.`}
                  {!videoInvalid && org.googleWorkspaceDomain && (
                    <>
                      {' '}
                      Create it from an @{org.googleWorkspaceDomain} account: Google Meet links from personal Gmail
                      accounts end group calls after 60 minutes.
                    </>
                  )}
                </p>
              </div>
            )}
            <p className="text-xs text-gray-400">The format appears in the minutes header.</p>
          </fieldset>

          {/* Who */}
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wider text-gray-500">Who</legend>
            <label htmlFor="minute-taker" className="block text-sm font-medium text-gray-700">
              Minute-taker <span className="font-normal text-gray-400">(optional)</span>
            </label>
            <select id="minute-taker" className={INPUT} value={minuteTakerId} onChange={(e) => setMinuteTakerId(e.target.value)}>
              <option value="">— Not assigned yet —</option>
              {memberProfiles.length > 0 ? (
                <>
                  <optgroup label={`${committee?.name ?? 'Committee'} members`}>
                    {memberProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Everyone else">
                    {otherProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name}
                      </option>
                    ))}
                  </optgroup>
                </>
              ) : (
                otherProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name}
                  </option>
                ))
              )}
            </select>
            <p className="text-xs text-gray-400">
              Only this person (plus the Chair / an admin) can edit the minutes. Can be changed later on the meeting page.
            </p>
          </fieldset>

          {/* Agenda copied from the previous meeting */}
          {template && template.agenda.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Agenda to copy ({agendaToCopy.length} of {template.agenda.length})
              </legend>
              <p className="text-xs text-gray-400">
                Untick anything that won't come up again. Attachments aren't copied — add this meeting's documents
                afterward.
              </p>
              <div className="max-h-64 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
                {template.agenda.map((item, i) => (
                  <label key={i} className="flex cursor-pointer items-start gap-3 px-3 py-2 hover:bg-gray-50">
                    <input
                      type="checkbox"
                      className="mt-0.5 rounded border-gray-300"
                      checked={!skippedAgenda.has(i)}
                      onChange={() =>
                        setSkippedAgenda((cur) => {
                          const next = new Set(cur)
                          if (next.has(i)) next.delete(i)
                          else next.add(i)
                          return next
                        })
                      }
                    />
                    <span className="min-w-0 flex-1 text-sm text-gray-900">
                      {item.title}
                      <span className="ml-2 text-xs text-gray-400">
                        {[
                          item.duration_minutes ? `${item.duration_minutes} min` : null,
                          item.requires_approval ? 'board vote' : null,
                          item.requires_committee_approval ? 'committee approval' : null,
                          item.presenters.length
                            ? `${item.presenters.length} ${item.presenters.length === 1 ? 'presenter' : 'presenters'}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {/* Minutes to approve */}
          {canAttachMinutes && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold uppercase tracking-wider text-gray-500">Minutes to approve</legend>
              <p className="text-xs text-gray-400">
                Draft minutes from earlier {committee ? `${committee.name}` : 'board'} meetings to review and approve at this
                meeting. Ones not attached anywhere are ticked for you, unless an earlier meeting comes first.
              </p>
              {relevantDrafts.length === 0 ? (
                <div className="rounded-lg border border-dashed border-gray-300 p-3 text-xs text-gray-400">
                  No draft minutes from earlier {committee ? `${committee.name}` : 'board'} meetings.
                </div>
              ) : (
                <div className="max-h-48 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
                  {relevantDrafts.map(draftRow)}
                </div>
              )}
              {otherDrafts.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowOtherDrafts((v) => !v)}
                    className="text-xs font-medium text-navy hover:text-navy-dark"
                  >
                    {showOtherDrafts ? '▾' : '▸'} Drafts from other meetings ({otherDrafts.length})
                  </button>
                  {showOtherDrafts && (
                    <div className="max-h-40 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
                      {otherDrafts.map(draftRow)}
                    </div>
                  )}
                </>
              )}
            </fieldset>
          )}

          {error && (
            <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="ml-4 font-medium hover:text-red-900">
                Dismiss
              </button>
            </div>
          )}

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark disabled:opacity-50"
            >
              {isSubmitting ? 'Saving...' : isEditMode ? 'Save Changes' : 'Create Meeting'}
            </button>
            <Link
              to={isEditMode ? `/meetings/${id}` : '/meetings'}
              className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </Link>
          </div>
        </form>
      </div>
    </div>
  )
}
