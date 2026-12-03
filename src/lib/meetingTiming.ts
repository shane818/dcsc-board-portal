/** Midnight at the start of today, local time. */
export function startOfToday(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

/**
 * A meeting whose day has passed but that was never ended (still Scheduled or
 * In Progress). Meetings stay "current" through the end of their own day.
 */
export function needsWrapUp(m: { status: string; meeting_date: string }): boolean {
  if (m.status !== 'scheduled' && m.status !== 'in_progress') return false
  return new Date(m.meeting_date) < startOfToday()
}
