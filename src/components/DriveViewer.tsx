import { useEffect, useState } from 'react'

interface DriveViewerProps {
  /** The Google Drive file URL (any format — sharing link, webViewLink, etc.) */
  url: string
  /** Display title shown in the viewer header */
  title?: string
  /** Called when the viewer is closed */
  onClose: () => void
}

type Target =
  | { kind: 'file'; previewUrl: string; openUrl: string }
  | { kind: 'folder'; openUrl: string }
  | { kind: 'external'; previewUrl: string; openUrl: string }

/**
 * Works out what a link points at so we only try to preview what Google can
 * actually render in a frame:
 * - https://drive.google.com/file/d/FILE_ID/view, /open?id=FILE_ID
 * - https://docs.google.com/{document,spreadsheets,presentation}/d/FILE_ID/edit
 * - https://drive.google.com/drive/folders/FOLDER_ID  (folders never preview)
 * - a raw file ID
 * - anything else is framed as-is (many sites refuse to be framed)
 */
function resolveTarget(url: string): Target {
  const trimmed = url.trim()

  if (/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return {
      kind: 'file',
      previewUrl: `https://drive.google.com/file/d/${trimmed}/preview`,
      openUrl: `https://drive.google.com/file/d/${trimmed}/view`,
    }
  }

  const isGoogle = /^https?:\/\/(drive|docs)\.google\.com\//i.test(trimmed)
  if (isGoogle) {
    const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/)
    if (folderMatch) {
      return { kind: 'folder', openUrl: `https://drive.google.com/drive/folders/${folderMatch[1]}` }
    }
    const dMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/) ?? trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/)
    if (dMatch) {
      return {
        kind: 'file',
        previewUrl: `https://drive.google.com/file/d/${dMatch[1]}/preview`,
        openUrl: trimmed,
      }
    }
  }

  return { kind: 'external', previewUrl: trimmed, openUrl: trimmed }
}

/** If the frame hasn't loaded by then, assume it's stuck and say so. */
const LOAD_TIMEOUT_MS = 10000

export default function DriveViewer({ url, title, onClose }: DriveViewerProps) {
  const target = resolveTarget(url)
  const [loaded, setLoaded] = useState(false)
  const [timedOut, setTimedOut] = useState(false)

  // Close on Escape key
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  // Prevent body scroll while viewer is open
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  useEffect(() => {
    if (target.kind === 'folder' || loaded) return
    const t = window.setTimeout(() => setTimedOut(true), LOAD_TIMEOUT_MS)
    return () => window.clearTimeout(t)
  }, [target.kind, loaded])

  const openLabel = target.kind === 'external' ? 'Open in new tab' : 'Open in Google Drive'

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/70" onClick={onClose}>
      {/* Header */}
      <div
        className="flex items-center justify-between bg-white px-6 py-3 shadow-sm"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-gray-900 truncate">
            {title ?? 'Document Viewer'}
          </h2>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <a
            href={target.openUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="border border-gray-300 bg-white rounded-lg px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            {openLabel}
          </a>
          <button
            onClick={onClose}
            aria-label="Close viewer"
            className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {target.kind === 'folder' ? (
        <div className="flex flex-1 items-center justify-center p-4" onClick={(e) => e.stopPropagation()}>
          <div className="max-w-md rounded-xl bg-white p-8 text-center shadow-sm">
            <h3 className="text-base font-semibold text-gray-900">This link is a Google Drive folder</h3>
            <p className="mt-2 text-sm text-gray-500">
              Folders can't be previewed inside the portal. Open it in Google Drive to see its files.
            </p>
            <a
              href={target.openUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 inline-block rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark"
            >
              Open folder in Google Drive
            </a>
          </div>
        </div>
      ) : (
        <>
          {/* Always-visible hint: a cross-origin frame can't tell us when Google refused it. */}
          <div
            className={`px-6 py-2 text-xs ${timedOut && !loaded ? 'bg-amber-50 text-amber-800' : 'bg-gray-50 text-gray-500'}`}
            onClick={(e) => e.stopPropagation()}
          >
            {timedOut && !loaded ? 'The preview is taking a long time to load. ' : 'Preview blank or asking you to sign in? '}
            {target.kind === 'external'
              ? 'Some websites block previews inside other sites.'
              : 'Your Google account needs access to this file, and your browser must allow Google sign-in inside this page.'}{' '}
            <a href={target.openUrl} target="_blank" rel="noopener noreferrer" className="font-medium underline">
              {openLabel}
            </a>{' '}
            instead.
          </div>

          <div className="relative flex-1 p-1 sm:p-4" onClick={(e) => e.stopPropagation()}>
            {!loaded && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-navy border-t-transparent" />
              </div>
            )}
            <iframe
              src={target.previewUrl}
              onLoad={() => setLoaded(true)}
              className="h-full w-full rounded-lg bg-white"
              allow="autoplay"
              sandbox="allow-same-origin allow-scripts allow-popups allow-forms"
              title={title ?? 'Document preview'}
            />
          </div>
        </>
      )}
    </div>
  )
}
