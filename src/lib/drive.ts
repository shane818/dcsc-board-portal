import type { DriveFile, DriveFileUrl } from '../types/database'
import { supabase } from './supabase'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const FUNCTIONS_BASE = `${SUPABASE_URL}/functions/v1/drive`

async function driveRequest<T>(
  path: string,
  accessToken: string,
  options?: RequestInit
): Promise<T> {
  const res = await fetch(`${FUNCTIONS_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
  })

  const data = await res.json()

  if (!res.ok) {
    throw new Error(data.error ?? `Request failed with status ${res.status}`)
  }

  return data as T
}

/** List files in a committee's Google Drive folder */
export async function listDriveFiles(
  committeeId: string,
  accessToken: string
): Promise<DriveFile[]> {
  const result = await driveRequest<{ files: DriveFile[] }>(
    `?action=list&committee_id=${committeeId}`,
    accessToken
  )
  return result.files
}

/** Get a view URL for a specific Drive file */
export async function getDriveFileUrl(
  fileId: string,
  committeeId: string,
  accessToken: string
): Promise<DriveFileUrl> {
  return driveRequest<DriveFileUrl>(
    `?action=url&file_id=${fileId}&committee_id=${committeeId}`,
    accessToken
  )
}


// ---- "Share with the portal" ----

async function currentToken(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Your session has expired. Please sign in again.')
  return token
}

let portalEmailPromise: Promise<string | null> | null = null

/** The portal's Google Drive address (service account) members share files with. */
export function getPortalEmail(): Promise<string | null> {
  if (!portalEmailPromise) {
    portalEmailPromise = currentToken()
      .then((t) => driveRequest<{ email: string | null }>('?action=portal-email', t))
      .then((r) => r.email)
      .catch(() => {
        portalEmailPromise = null // retry next time
        return null
      })
  }
  return portalEmailPromise
}

/** Whose Google Drive a document comes from (a person's My Drive, or a shared drive). */
export interface DriveFileSource {
  type: 'person' | 'shared_drive'
  name: string
  email?: string
}

export type DriveCheckResult =
  | { ok: true; name: string; kind: string; previewable: boolean; source: DriveFileSource | null }
  | { ok: false; reason: 'not_shared' | 'invalid' | 'not_drive'; linkKind?: string }

/** Ask the portal whether it can open a pasted Drive link (and get the file's name). */
export async function checkDriveLink(url: string): Promise<DriveCheckResult> {
  const t = await currentToken()
  return driveRequest<DriveCheckResult>(`?action=check&url=${encodeURIComponent(url)}`, t)
}

/** Where a saved document link lives, so the portal can stream it for the viewer. */
export type SavedLinkTable = 'board_resources' | 'document_references' | 'agenda_items' | 'meeting_minutes'

export type DriveSource =
  | { source: SavedLinkTable; id: string; /** a file inside the saved folder link */ fileId?: string }
  | { source: 'committee'; committeeId: string; fileId: string }

export interface DriveContent {
  blob: Blob
  fileName: string
  kind: string
  source: DriveFileSource | null
}

/**
 * Fetch the file through the portal. Throws an Error whose `reason` is
 * 'not_shared' | 'too_large' | 'folder' | 'other' | ... when it can't.
 */
export async function fetchDriveContent(src: DriveSource): Promise<DriveContent> {
  const t = await currentToken()
  const qs =
    src.source === 'committee'
      ? `source=committee&committee_id=${src.committeeId}&file_id=${encodeURIComponent(src.fileId)}`
      : `source=${src.source}&id=${src.id}${src.fileId ? `&file_id=${encodeURIComponent(src.fileId)}` : ''}`
  const res = await fetch(`${FUNCTIONS_BASE}?action=content&${qs}`, {
    headers: { Authorization: `Bearer ${t}` },
  })
  if (!res.ok) {
    let body: { error?: string; reason?: string } = {}
    try {
      body = await res.json()
    } catch {
      /* non-JSON error */
    }
    const err = new Error(body.error ?? `Request failed with status ${res.status}`) as Error & { reason?: string }
    err.reason = body.reason ?? (res.status === 403 ? 'forbidden' : 'error')
    throw err
  }
  return {
    blob: await res.blob(),
    fileName: decodeURIComponent(res.headers.get('x-file-name') ?? 'document'),
    kind: res.headers.get('x-file-kind') ?? 'other',
    source: parseSourceHeader(res.headers.get('x-file-source')),
  }
}

function parseSourceHeader(raw: string | null): DriveFileSource | null {
  if (!raw) return null
  try {
    return JSON.parse(decodeURIComponent(raw)) as DriveFileSource | null
  } catch {
    return null
  }
}

export type SavedDriveLink = { source: 'board_resources' | 'document_references' | 'agenda_items' | 'meeting_minutes'; id: string }

/** Batch lookup of whose Drive each saved link comes from. Keys are "<source>:<id>". */
export async function fetchDriveSources(items: SavedDriveLink[]): Promise<Record<string, DriveFileSource | null>> {
  if (items.length === 0) return {}
  const t = await currentToken()
  const res = await driveRequest<{ sources: Record<string, DriveFileSource | null> }>('?action=sources', t, {
    method: 'POST',
    body: JSON.stringify({ items }),
  })
  return res.sources
}

// ---- Browsing a saved folder link ----

export interface LinkedFolderItem {
  id: string
  name: string
  /** doc | sheet | slides | drawing | pdf | image | html | office | folder | other */
  kind: string
  size: number | null
  modifiedTime: string | null
}

export interface LinkedFolderListing {
  root: { id: string; name: string }
  folder: { id: string; name: string }
  items: LinkedFolderItem[]
  source: DriveFileSource | null
}

/**
 * Files in a Drive folder saved as a link (meeting material or board resource).
 * Throws an Error with `reason` ('not_shared', 'forbidden', ...) when it can't.
 */
export async function listLinkedFolder(source: SavedLinkTable, id: string, sub?: string): Promise<LinkedFolderListing> {
  const t = await currentToken()
  const res = await fetch(
    `${FUNCTIONS_BASE}?action=folder&source=${source}&id=${id}${sub ? `&sub=${encodeURIComponent(sub)}` : ''}`,
    { headers: { Authorization: `Bearer ${t}` } }
  )
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(body.error ?? `Request failed with status ${res.status}`) as Error & { reason?: string }
    err.reason = body.reason ?? (res.status === 403 ? 'forbidden' : 'error')
    throw err
  }
  return body as LinkedFolderListing
}
