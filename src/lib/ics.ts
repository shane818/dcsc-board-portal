// Standard calendar file (.ics, RFC 5545) for a meeting. Opens in Outlook,
// Apple Calendar, Google Calendar and others — no Google account needed.
//
// METHOD:PUBLISH = "add this event to my calendar". A stable UID per meeting
// means re-downloading after a change updates the existing entry in most
// calendar apps instead of creating a duplicate.

export interface IcsEvent {
  uid: string
  title: string
  start: Date
  end: Date
  location?: string | null
  description?: string | null
  url?: string | null
  cancelled?: boolean
}

/** UTC timestamp in iCalendar form: 20260122T230000Z */
function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** Escape text values (backslash, semicolon, comma, newlines). */
function icsText(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

/** Fold lines longer than 75 octets (continuation lines start with a space). */
function fold(line: string): string {
  const bytes = new TextEncoder()
  if (bytes.encode(line).length <= 75) return line
  const parts: string[] = []
  let current = ''
  for (const ch of line) {
    if (bytes.encode(current + ch).length > (parts.length === 0 ? 75 : 74)) {
      parts.push(current)
      current = ''
    }
    current += ch
  }
  parts.push(current)
  return parts.join('\r\n ')
}

export function buildIcs(event: IcsEvent, productName: string): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${icsText(productName)}//Board Portal//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `DTSTAMP:${icsDate(new Date())}`,
    // Increases on every download so calendar apps accept it as the latest version.
    `SEQUENCE:${Math.floor(Date.now() / 1000)}`,
    `DTSTART:${icsDate(event.start)}`,
    `DTEND:${icsDate(event.end)}`,
    `SUMMARY:${icsText(event.title)}`,
    `STATUS:${event.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
  ]
  if (event.location) lines.push(`LOCATION:${icsText(event.location)}`)
  if (event.description) lines.push(`DESCRIPTION:${icsText(event.description)}`)
  if (event.url) lines.push(`URL:${event.url}`)
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
