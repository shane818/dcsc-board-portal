import { useEffect, useState } from 'react'
import { parseDriveLink, drivePreviewUrl, driveOpenUrl } from '../lib/driveLinks'
import { fetchDriveContent, getPortalEmail, type DriveSource, type DriveFileSource } from '../lib/drive'
import DriveSourceLabel from './DriveSourceLabel'

interface DriveViewerProps {
  /** The Google Drive file URL (any format — sharing link, webViewLink, etc.) */
  url: string
  /** Display title shown in the viewer header */
  title?: string
  /**
   * Where this link is saved. When given, the portal streams the file itself
   * (works with no Google account) if it has been shared with the portal.
   */
  source?: DriveSource
  /** Called when the viewer is closed */
  onClose: () => void
  /** Show a labelled button (e.g. "← Back to agenda") instead of the ✕ icon */
  closeLabel?: string
  /**
   * Give the header a "Hide bar" button (used when presenting). While hidden the
   * document fills the screen and a small faded button in the corner brings it back.
   */
  barHidden?: boolean
  onBarHiddenChange?: (hidden: boolean) => void
}

type PortalState =
  | { status: 'loading' }
  | {
      status: 'ready'
      objectUrl: string
      kind: string
      fileName: string
      source: DriveFileSource | null
      /** For HTML files: the page's source, shown in a sandboxed frame. */
      html?: string
    }
  | { status: 'unavailable'; reason: string }

/**
 * HTML dashboards run in a sandbox WITHOUT allow-same-origin, so their scripts get
 * a throwaway origin: they can't read the portal's sign-in, call its APIs as the
 * viewer, or navigate the portal page. Links open in new tabs.
 */
const HTML_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals'

/** Make plain links in an HTML dashboard open in a new tab instead of inside the frame. */
function withNewTabLinks(html: string): string {
  if (/<base\b/i.test(html)) return html
  const base = '<base target="_blank">'
  // Insert after <head> (or after the doctype) so the page keeps standards mode.
  const anchor = html.match(/<head\b[^>]*>/i) ?? html.match(/^\s*<!doctype[^>]*>/i)
  if (anchor && anchor.index !== undefined) {
    const at = anchor.index + anchor[0].length
    return html.slice(0, at) + base + html.slice(at)
  }
  return base + html
}

/** If Google's own preview hasn't loaded by then, assume it's stuck and say so. */
const LOAD_TIMEOUT_MS = 10000

export default function DriveViewer({ url, title, source, onClose, closeLabel, barHidden, onBarHiddenChange }: DriveViewerProps) {
  const hideBar = !!onBarHiddenChange && !!barHidden
  const parsed = parseDriveLink(url)
  const openUrl = driveOpenUrl(parsed)
  const isFile = parsed.kind === 'file'
  const usePortal = !!source && isFile

  const [portal, setPortal] = useState<PortalState>(usePortal ? { status: 'loading' } : { status: 'unavailable', reason: 'no_source' })
  const [frameLoaded, setFrameLoaded] = useState(false)
  const [timedOut, setTimedOut] = useState(false)
  const [portalEmail, setPortalEmail] = useState<string | null>(null)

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

  // Try the portal first: no Google sign-in needed when the file is shared with the portal.
  const sourceKey = source ? JSON.stringify(source) : ''
  useEffect(() => {
    if (!usePortal || !source) return
    let objectUrl: string | null = null
    let cancelled = false
    fetchDriveContent(source)
      .then(async (c) => {
        // HTML is only ever offered as a plain-text download, never opened with the portal's origin.
        const blob = c.kind === 'html' ? new Blob([c.blob], { type: 'text/plain' }) : c.blob
        const html = c.kind === 'html' ? withNewTabLinks(await c.blob.text()) : undefined
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setPortal({ status: 'ready', objectUrl, kind: c.kind, fileName: c.fileName, source: c.source, html })
      })
      .catch((e: Error & { reason?: string }) => {
        if (!cancelled) setPortal({ status: 'unavailable', reason: e.reason ?? 'error' })
      })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sourceKey captures source
  }, [usePortal, sourceKey])

  // Browsers can't render Word/Excel/PowerPoint files, so for those keep Google's
  // preview (works for people with Drive access) and offer the portal download.
  const isOfficeFile = portal.status === 'ready' && portal.kind === 'office'
  const showGoogleFrame = parsed.kind !== 'folder' && (portal.status === 'unavailable' || isOfficeFile)

  useEffect(() => {
    if (!showGoogleFrame || frameLoaded) return
    const t = window.setTimeout(() => setTimedOut(true), LOAD_TIMEOUT_MS)
    return () => window.clearTimeout(t)
  }, [showGoogleFrame, frameLoaded])

  useEffect(() => {
    if (showGoogleFrame && parsed.kind === 'file') getPortalEmail().then(setPortalEmail)
  }, [showGoogleFrame, parsed.kind])

  const isDrive = parsed.kind === 'file' || parsed.kind === 'folder'
  const openLabel = isDrive ? 'Open in Google Drive' : 'Open in new tab'
  const googleFrameSrc = parsed.kind === 'file' && parsed.fileId ? drivePreviewUrl(parsed.fileId) : parsed.url

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/70" onClick={onClose}>
      {hideBar && onBarHiddenChange && (
        <div
          className="absolute left-3 top-3 z-20 flex gap-2 opacity-50 transition-opacity hover:opacity-100 focus-within:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-navy px-3 py-1.5 text-sm font-medium text-white shadow hover:bg-navy-dark"
          >
            {closeLabel ?? 'Close'}
          </button>
          <button
            type="button"
            onClick={() => onBarHiddenChange(false)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 shadow hover:bg-gray-50"
          >
            Show bar
          </button>
        </div>
      )}

      {/* Header */}
      {!hideBar && (
      <div
        className="flex items-center justify-between bg-white px-6 py-3 shadow-sm"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 min-w-0">
          {closeLabel && (
            <button
              onClick={onClose}
              className="shrink-0 rounded-lg bg-navy px-3 py-1.5 text-sm font-medium text-white hover:bg-navy-dark"
            >
              {closeLabel}
            </button>
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-gray-900 truncate">
              {title ?? 'Document Viewer'}
            </h2>
            {portal.status === 'ready' && (
              <DriveSourceLabel source={portal.source} className="block truncate text-xs text-gray-500" />
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {portal.status === 'ready' && (
            <a
              href={portal.objectUrl}
              download={portal.fileName}
              className="border border-gray-300 bg-white rounded-lg px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              Download
            </a>
          )}
          <a
            href={openUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="border border-gray-300 bg-white rounded-lg px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            {openLabel}
          </a>
          {onBarHiddenChange && (
            <button
              type="button"
              onClick={() => onBarHiddenChange(true)}
              title="Hide this bar so the document fills the screen"
              className="border border-gray-300 bg-white rounded-lg px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              Hide bar
            </button>
          )}
          {!closeLabel && (
            <button
              onClick={onClose}
              aria-label="Close viewer"
              className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      </div>
      )}

      {parsed.kind === 'folder' ? (
        <CenteredCard onClick={(e) => e.stopPropagation()}>
          <h3 className="text-base font-semibold text-gray-900">This link is a Google Drive folder</h3>
          <p className="mt-2 text-sm text-gray-500">
            Folders can't be previewed inside the portal. Open it in Google Drive to see its files.
          </p>
          <a
            href={openUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-block rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark"
          >
            Open folder in Google Drive
          </a>
        </CenteredCard>
      ) : portal.status === 'loading' ? (
        <div className="flex flex-1 items-center justify-center" onClick={(e) => e.stopPropagation()}>
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-white border-t-transparent" />
        </div>
      ) : portal.status === 'ready' && !isOfficeFile ? (
        <div className={`flex-1 ${hideBar ? '' : 'p-1 sm:p-4'}`} onClick={(e) => e.stopPropagation()}>
          {portal.kind === 'html' ? (
            <iframe
              srcDoc={portal.html}
              sandbox={HTML_SANDBOX}
              referrerPolicy="no-referrer"
              className="h-full w-full rounded-lg bg-white"
              title={title ?? 'Dashboard'}
            />
          ) : portal.kind === 'image' ? (
            <div className="flex h-full items-center justify-center rounded-lg bg-white p-2">
              <img src={portal.objectUrl} alt={title ?? portal.fileName} className="max-h-full max-w-full object-contain" />
            </div>
          ) : (
            // PDF (Google Docs/Sheets/Slides are converted to PDF by the portal)
            <iframe src={portal.objectUrl} className="h-full w-full rounded-lg bg-white" title={title ?? 'Document preview'} />
          )}
        </div>
      ) : (
        <>
          {/* Fallback: Google's own preview, which needs the viewer's own Google access. */}
          {!hideBar && (
          <div
            className={`px-6 py-2 text-xs ${timedOut && !frameLoaded ? 'bg-amber-50 text-amber-800' : 'bg-gray-50 text-gray-600'}`}
            onClick={(e) => e.stopPropagation()}
          >
            {isOfficeFile ? (
              <>
                This is a Word, Excel or PowerPoint file, so the preview comes from Google Drive and needs your own
                Google access. Blank? Use <b>Download</b> above, or{' '}
              </>
            ) : !isDrive ? (
              <>Some websites block previews inside other sites. </>
            ) : (
              <>
                {timedOut && !frameLoaded ? 'The preview is taking a long time to load. ' : 'Preview blank or asking you to sign in? '}
                {portal.status === 'unavailable' && portal.reason === 'too_large'
                  ? 'This file is too large to show through the portal, so it only opens for people with their own Google access.'
                  : "This file hasn't been shared with the portal, so it only opens for people with their own Google access."}
                {portal.status === 'unavailable' && portal.reason !== 'too_large' && portalEmail && (
                  <> Ask whoever added it to share it with <span className="font-medium">{portalEmail}</span> (Viewer).</>
                )}{' '}
              </>
            )}
            <a href={openUrl} target="_blank" rel="noopener noreferrer" className="font-medium underline">
              {openLabel}
            </a>{' '}
            instead.
          </div>
          )}

          <div className={`relative flex-1 ${hideBar ? '' : 'p-1 sm:p-4'}`} onClick={(e) => e.stopPropagation()}>
            {!frameLoaded && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-navy border-t-transparent" />
              </div>
            )}
            <iframe
              src={googleFrameSrc}
              onLoad={() => setFrameLoaded(true)}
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

function CenteredCard({ children, onClick }: { children: React.ReactNode; onClick?: (e: React.MouseEvent) => void }) {
  return (
    <div className="flex flex-1 items-center justify-center p-4" onClick={onClick}>
      <div className="max-w-md rounded-xl bg-white p-8 text-center shadow-sm">{children}</div>
    </div>
  )
}
