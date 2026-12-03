// One place that understands Google Drive links. Mirrors parseDriveLink() in
// supabase/functions/drive/index.ts — keep the two in sync.

export type DriveLinkKind = 'file' | 'folder' | 'external' | 'invalid'

export interface ParsedDriveLink {
  kind: DriveLinkKind
  /** Drive file ID (kind === 'file') */
  fileId?: string
  /** Drive folder ID (kind === 'folder') */
  folderId?: string
  /** Best guess from the URL alone, before the portal checks the file */
  docType?: 'doc' | 'sheet' | 'slides' | 'form' | 'file'
  /** The trimmed input */
  url: string
}

/** Same rule the edge function uses for a valid Drive ID. */
const DRIVE_ID = /^[A-Za-z0-9_-]{10,}$/

export function parseDriveLink(raw: string): ParsedDriveLink {
  const url = (raw ?? '').trim()
  if (!url) return { kind: 'invalid', url }
  if (DRIVE_ID.test(url)) return { kind: 'file', fileId: url, docType: 'file', url }

  let u: URL
  try {
    u = new URL(url)
  } catch {
    return { kind: 'invalid', url }
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { kind: 'invalid', url }
  if (!/^(drive|docs)\.google\.com$/i.test(u.hostname)) return { kind: 'external', url }

  const folder = u.pathname.match(/\/folders\/([A-Za-z0-9_-]{10,})/)
  if (folder) return { kind: 'folder', folderId: folder[1], url }

  const d = u.pathname.match(/\/d\/([A-Za-z0-9_-]{10,})/)
  const id = d?.[1] ?? (DRIVE_ID.test(u.searchParams.get('id') ?? '') ? u.searchParams.get('id')! : null)
  if (!id) return { kind: 'invalid', url }

  const docType = u.pathname.startsWith('/document/')
    ? 'doc'
    : u.pathname.startsWith('/spreadsheets/')
      ? 'sheet'
      : u.pathname.startsWith('/presentation/')
        ? 'slides'
        : u.pathname.startsWith('/forms/')
          ? 'form'
          : 'file'
  return { kind: 'file', fileId: id, docType, url }
}

/** Google's in-frame preview (needs the viewer's own Google access). */
export function drivePreviewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/preview`
}

/** Where "Open in Google Drive" should go for a parsed link. */
export function driveOpenUrl(p: ParsedDriveLink): string {
  if (p.kind === 'folder' && p.folderId) return `https://drive.google.com/drive/folders/${p.folderId}`
  if (p.kind === 'file' && p.fileId && p.url === p.fileId) return `https://drive.google.com/file/d/${p.fileId}/view`
  return p.url
}

/** Friendly name for a file kind reported by the portal's check. */
export const DRIVE_KIND_LABELS: Record<string, string> = {
  doc: 'Google Doc',
  sheet: 'Google Sheet',
  slides: 'Google Slides',
  drawing: 'Google Drawing',
  pdf: 'PDF',
  image: 'Image',
  html: 'HTML page',
  office: 'Office file',
  folder: 'Folder',
  other: 'File',
}

export type DriveLinkMode = 'file' | 'folder'

/**
 * Returns an error message when the value can't be saved, else null.
 * Parents use this to disable their Save button.
 */
export function driveLinkError(value: string, mode: DriveLinkMode = 'file', optional = false): string | null {
  const v = value.trim()
  if (!v) return optional ? null : mode === 'folder' ? 'Paste the folder link.' : 'Paste the document link.'
  const p = parseDriveLink(v)
  if (p.kind === 'invalid') return "That doesn't look like a link."
  if (mode === 'folder' && p.kind !== 'folder') return 'Paste a Google Drive folder link (it contains /folders/).'
  return null
}

/** True for a link to a public website (anything that isn't Google Drive/Docs). */
export function isWebsiteLink(raw: string | null | undefined): boolean {
  return !!raw && parseDriveLink(raw).kind === 'external'
}

/** "example.org" for a website link (without "www."). */
export function websiteHost(raw: string): string {
  try {
    return new URL(raw.trim()).hostname.replace(/^www\./i, '')
  } catch {
    return raw
  }
}

/**
 * Open a saved link: websites go straight to a new tab (most sites refuse to be
 * shown inside another site); Drive files open in the portal's viewer.
 */
export function openSavedLink(url: string, showInViewer: () => void): void {
  if (isWebsiteLink(url)) window.open(url.trim(), '_blank', 'noopener,noreferrer')
  else showInViewer()
}

/** Every web link in a block of pasted text (one per line, or separated by spaces/commas). */
export function extractLinks(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s,<>"']+/gi) ?? []
  return [...new Set(found.map((l) => l.replace(/[).;]+$/, '')))]
}
