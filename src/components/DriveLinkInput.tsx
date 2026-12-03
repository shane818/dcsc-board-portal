import { useEffect, useRef, useState } from 'react'
import { parseDriveLink, driveLinkError, websiteHost, extractLinks, DRIVE_KIND_LABELS, type DriveLinkMode } from '../lib/driveLinks'
import { checkDriveLink, getPortalEmail, type DriveCheckResult } from '../lib/drive'
import DriveSourceLabel from './DriveSourceLabel'

interface Props {
  value: string
  onChange: (value: string) => void
  /** Called with the file's name when the portal can read it (to pre-fill a title). */
  onNameDetected?: (name: string) => void
  mode?: DriveLinkMode
  optional?: boolean
  label?: string
  id?: string
  autoFocus?: boolean
  /** Folder links are welcome here: the portal lists the files inside them. */
  allowFolders?: boolean
  /** Called instead of filling the field when several links are pasted at once. */
  onMultiplePaste?: (links: string[]) => void
}

type CheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'done'; result: DriveCheckResult }
  | { status: 'error' }

const inputClass =
  'mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy'

/** Shared "paste a Google Drive link" field with sharing instructions and a live access check. */
export default function DriveLinkInput({
  value,
  onChange,
  onNameDetected,
  mode = 'file',
  optional = false,
  label,
  id = 'drive-link',
  autoFocus,
  allowFolders = false,
  onMultiplePaste,
}: Props) {
  const [showHelp, setShowHelp] = useState(false)
  // Keyed by the link it belongs to, so a stale result never shows for a new link.
  const [checkFor, setCheckFor] = useState<{ link: string; state: CheckState }>({ link: '', state: { status: 'idle' } })
  const [recheck, setRecheck] = useState(0)
  const [portalEmail, setPortalEmail] = useState<string | null>(null)
  const nameCb = useRef(onNameDetected)
  useEffect(() => {
    nameCb.current = onNameDetected
  }, [onNameDetected])

  const parsed = parseDriveLink(value)
  const thing = mode === 'folder' ? 'folder' : 'document'
  const checkable = parsed.kind === 'file' || parsed.kind === 'folder'
  const link = value.trim()
  const check: CheckState = checkable && checkFor.link === link ? checkFor.state : { status: 'idle' }

  useEffect(() => {
    getPortalEmail().then(setPortalEmail)
  }, [])

  // Debounced access check whenever a Drive link is entered.
  useEffect(() => {
    if (!checkable) return
    let cancelled = false
    const t = window.setTimeout(() => {
      setCheckFor({ link, state: { status: 'checking' } })
      checkDriveLink(link)
        .then((result) => {
          if (cancelled) return
          setCheckFor({ link, state: { status: 'done', result } })
          if (result.ok && (result.kind !== 'folder' || allowFolders)) nameCb.current?.(result.name)
        })
        .catch(() => !cancelled && setCheckFor({ link, state: { status: 'error' } }))
    }, 500)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [link, checkable, recheck, allowFolders])

  const notShared = check.status === 'done' && !check.result.ok && check.result.reason === 'not_shared'
  const error = value.trim() ? driveLinkError(value, mode, optional) : null

  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700">
        {label ?? (mode === 'folder' ? 'Google Drive folder link' : 'Google Drive link or website')}
        {optional && <span className="font-normal text-gray-400"> (optional)</span>}
      </label>
      <input
        id={id}
        type="url"
        inputMode="url"
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          if (!onMultiplePaste) return
          const links = extractLinks(e.clipboardData.getData('text'))
          if (links.length > 1) {
            e.preventDefault()
            onMultiplePaste(links)
          }
        }}
        placeholder={
          mode === 'folder'
            ? 'Paste the folder link (in Drive: Share → Copy link)'
            : 'Paste a Google Drive link (Share → Copy link) or a website address'
        }
        className={inputClass}
      />

      {/* Status line */}
      <div className="mt-1.5 text-xs" aria-live="polite">
        {error ? (
          <p className="text-red-600">
            {error} In Google Drive, open the {thing}, click <b>Share</b>, then <b>Copy link</b>.
          </p>
        ) : mode === 'file' && parsed.kind === 'folder' && !allowFolders ? (
          <p className="text-amber-700">
            This is a folder link. Board members can open it in Google Drive, but it can't be shown inside the portal —
            link a single file if you can.
          </p>
        ) : parsed.kind === 'external' ? (
          <p className="text-gray-600">
            🌐 Website link ({websiteHost(value)}) — board members will open it in a new tab. Make sure the page is
            public (no login needed), or other members won't be able to see it.
          </p>
        ) : check.status === 'checking' ? (
          <p className="text-gray-500">Checking whether the portal can open it…</p>
        ) : check.status === 'done' && check.result.ok ? (
          <p className="text-green-700">
            ✓ The portal can open this {check.result.kind === 'folder' ? 'folder' : 'file'}:{' '}
            <span className="font-medium">{check.result.name}</span>
            {check.result.kind !== 'folder' && <> ({DRIVE_KIND_LABELS[check.result.kind] ?? 'File'})</>}.{' '}
            {check.result.kind === 'folder' && mode === 'file'
              ? 'Board members will see the files inside it listed here, including ones added later.'
              : 'Board members will be able to view it here.'}
            {check.result.source && (
              <>
                <br />
                <DriveSourceLabel source={check.result.source} className="text-gray-500" />
              </>
            )}
          </p>
        ) : check.status === 'error' ? (
          <p className="text-gray-500">Couldn't check access right now — you can still save.</p>
        ) : !value.trim() ? (
          <button type="button" onClick={() => setShowHelp((s) => !s)} className="font-medium text-navy hover:underline">
            {showHelp
              ? 'Hide instructions'
              : mode === 'folder'
                ? 'How do I add a folder from Google Drive?'
                : 'How do I add a document from Google Drive or a website?'}
          </button>
        ) : null}
        {!value.trim() && onMultiplePaste && (
          <p className="mt-1 text-gray-500">
            Adding several? Paste all the links at once, one per line.
            {allowFolders && ' You can also link a whole Drive folder; its files are listed for the board.'}
          </p>
        )}
      </div>

      {/* Sharing instructions: on request, or automatically when the portal can't open the link */}
      {(showHelp || notShared) && (
        <div
          className={`mt-2 rounded-lg border p-3 text-xs ${
            notShared ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-blue-200 bg-blue-50 text-gray-700'
          }`}
        >
          {notShared && (
            <p className="mb-2 font-medium">
              The portal can't open this {thing} yet, so other board members may not be able to view it. Share it with
              the portal:
            </p>
          )}
          <ol className="list-decimal space-y-1.5 pl-4">
            <li>
              Open the {thing} in Google Drive and click <b>Share</b>.
            </li>
            <li>
              Under <b>Add people</b>, paste the portal's address
              {portalEmail ? ':' : ' (ask an admin for it).'}
              {portalEmail && <CopyBox text={portalEmail} />}
              Set it to <b>Viewer</b>, untick <b>Notify people</b>, and click <b>Share</b>.
            </li>
            <li>
              Click <b>Copy link</b> and paste it above.
            </li>
          </ol>
          <p className="mt-2 text-gray-500">
            {mode === 'folder'
              ? 'Every file in the folder (and any added later) will then appear in the portal.'
              : 'Tip: share a whole Drive folder with the portal once, and every file in it will work.'}{' '}
            You don't need to change "General access" — board members open documents through the portal.
          </p>
          {mode === 'file' && !notShared && (
            <p className="mt-2 border-t border-blue-200 pt-2 text-gray-700">
              <b>Linking a website instead?</b> Copy the page's address from your browser's address bar (it starts with{' '}
              <code>https://</code>) and paste it above. No sharing step is needed, but the page must be public — if it
              needs your login, other board members won't be able to open it.
            </p>
          )}
          {notShared && (
            <button
              type="button"
              onClick={() => setRecheck((n) => n + 1)}
              className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
            >
              I've shared it — check again
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function CopyBox({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy the portal address:', text)
    }
  }
  return (
    <span className="my-1.5 flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded border border-gray-200 bg-white px-2 py-1 text-[11px] text-gray-800">
        {text}
      </code>
      <button
        type="button"
        onClick={copy}
        className="shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </span>
  )
}

