import { useEffect, useState } from 'react'
import { parseDriveLink, isWebsiteLink, websiteHost, DRIVE_KIND_LABELS } from '../lib/driveLinks'
import { checkDriveLink, getPortalEmail } from '../lib/drive'

export interface BulkLinkEntry {
  url: string
  name: string
}

interface Row {
  url: string
  name: string
  /** True once the person edits the name, so a late check doesn't overwrite it. */
  edited: boolean
  status: 'checking' | 'ok' | 'not_shared' | 'website' | 'invalid' | 'error'
  kindLabel?: string
}

interface Props {
  links: string[]
  /** Saves the entries; resolves to an error message, or null on success. */
  onSave: (entries: BulkLinkEntry[]) => Promise<string | null>
  onCancel: () => void
  /** Folder links are welcome (their files are listed for the board). */
  allowFolders?: boolean
  saveLabel?: string
}

function initialRow(url: string): Row {
  const p = parseDriveLink(url)
  if (p.kind === 'invalid') return { url, name: '', edited: false, status: 'invalid' }
  if (p.kind === 'external') return { url, name: websiteHost(url), edited: false, status: 'website' }
  return { url, name: '', edited: false, status: 'checking' }
}

/**
 * Several links pasted at once: each is checked (and named from Google Drive
 * when the portal can open it), then saved as its own entry.
 */
export default function BulkLinksForm({ links, onSave, onCancel, allowFolders = false, saveLabel = 'Add' }: Props) {
  const [rows, setRows] = useState<Row[]>(() => links.map(initialRow))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [portalEmail, setPortalEmail] = useState<string | null>(null)

  // Check each Drive link (a few at a time) and fill in its name
  useEffect(() => {
    let cancelled = false
    const queue = links.filter((l) => {
      const k = parseDriveLink(l).kind
      return k === 'file' || k === 'folder'
    })
    const update = (url: string, patch: (r: Row) => Partial<Row>) =>
      setRows((cur) => cur.map((r) => (r.url === url ? { ...r, ...patch(r) } : r)))
    async function worker() {
      for (let url = queue.shift(); url; url = queue.shift()) {
        try {
          const res = await checkDriveLink(url)
          if (cancelled) return
          if (res.ok) {
            const label = res.kind === 'folder' ? 'Folder' : DRIVE_KIND_LABELS[res.kind] ?? 'File'
            update(url, (r) => ({ status: 'ok', kindLabel: label, name: r.edited ? r.name : res.name }))
          } else update(url, () => ({ status: 'not_shared' }))
        } catch {
          if (!cancelled) update(url, () => ({ status: 'error' }))
        }
      }
    }
    Promise.all([worker(), worker(), worker()])
    getPortalEmail().then((e) => !cancelled && setPortalEmail(e))
    return () => {
      cancelled = true
    }
  }, [links])

  const usable = rows.filter((r) => r.status !== 'invalid')
  const missingName = usable.some((r) => !r.name.trim())
  const anyNotShared = rows.some((r) => r.status === 'not_shared')
  const stillChecking = rows.some((r) => r.status === 'checking')

  async function save() {
    if (!usable.length) return
    if (missingName) {
      setError('Give every link a name.')
      return
    }
    setSaving(true)
    setError(null)
    const err = await onSave(usable.map((r) => ({ url: r.url.trim(), name: r.name.trim() })))
    setSaving(false)
    if (err) setError(err)
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-medium text-gray-700">
          {rows.length} links pasted
          {stillChecking && <span className="ml-2 text-xs font-normal text-gray-500">Checking which ones the portal can open…</span>}
        </p>
      </div>

      <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
        {rows.map((r, i) => {
          const isFolder = parseDriveLink(r.url).kind === 'folder'
          return (
            <li key={r.url} className="flex items-start gap-3 px-3 py-2.5">
              <span aria-hidden="true" className="pt-2">
                {r.status === 'website' || isWebsiteLink(r.url) ? '🌐' : isFolder ? '📁' : '📄'}
              </span>
              <div className="min-w-0 flex-1">
                <input
                  type="text"
                  aria-label={`Name for link ${i + 1}`}
                  value={r.name}
                  disabled={r.status === 'invalid'}
                  onChange={(e) =>
                    setRows((cur) => cur.map((x) => (x.url === r.url ? { ...x, name: e.target.value, edited: true } : x)))
                  }
                  placeholder={r.status === 'checking' ? 'Getting the name from Google Drive…' : 'Name shown to the board'}
                  className="block w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy disabled:bg-gray-50"
                />
                <p className="mt-1 truncate text-[11px] text-gray-400" title={r.url}>
                  {r.url}
                </p>
                <p className="text-[11px]">
                  {r.status === 'ok' ? (
                    <span className="text-green-700">
                      ✓ Portal can open it ({r.kindLabel})
                      {isFolder && !allowFolders && ' — folders open in Google Drive only here'}
                    </span>
                  ) : r.status === 'not_shared' ? (
                    <span className="text-amber-700">Not shared with the portal yet — members may not be able to open it</span>
                  ) : r.status === 'website' ? (
                    <span className="text-gray-500">Website — opens in a new tab; must be public</span>
                  ) : r.status === 'invalid' ? (
                    <span className="text-red-600">Not a link — will be skipped</span>
                  ) : r.status === 'error' ? (
                    <span className="text-gray-500">Couldn't check access — you can still add it</span>
                  ) : null}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRows((cur) => cur.filter((x) => x.url !== r.url))}
                aria-label={`Remove link ${i + 1}`}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-500"
              >
                ✕
              </button>
            </li>
          )
        })}
      </ul>

      {anyNotShared && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          Some files aren't shared with the portal yet. In Google Drive, share them (or the folder they're in) with{' '}
          {portalEmail ? <span className="font-medium">{portalEmail}</span> : 'the portal'} as <b>Viewer</b>, so every
          board member can open them here.
        </p>
      )}

      {missingName && !stillChecking && !error && (
        <p className="text-xs text-gray-500">Give each link a name (or remove it with ✕) to add them.</p>
      )}

      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !usable.length || missingName}
          className="rounded-lg bg-navy px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-dark disabled:opacity-50"
        >
          {saving ? 'Adding…' : `${saveLabel} ${usable.length} ${usable.length === 1 ? 'item' : 'items'}`}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
