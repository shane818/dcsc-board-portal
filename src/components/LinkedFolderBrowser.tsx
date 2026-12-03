import { useEffect, useState } from 'react'
import { listLinkedFolder, getPortalEmail, type LinkedFolderListing, type SavedLinkTable } from '../lib/drive'
import { DRIVE_KIND_LABELS } from '../lib/driveLinks'
import DriveViewer from './DriveViewer'

interface Props {
  /** Where the folder link is saved; the portal checks the viewer may see that row. */
  source: SavedLinkTable
  id: string
  /** The saved folder link, for "Open in Google Drive". */
  folderUrl: string
}

type State =
  | { status: 'loading' }
  | { status: 'ready'; listing: LinkedFolderListing }
  | { status: 'error'; reason: string }

/**
 * Lists the files in a Google Drive folder that was saved as a link, so board
 * members can open each one in the portal viewer without their own Drive access.
 * Subfolders open in place, with a breadcrumb back up.
 */
export default function LinkedFolderBrowser({ source, id, folderUrl }: Props) {
  // Path of subfolders below the linked folder; empty = the folder itself
  const [path, setPath] = useState<{ id: string; name: string }[]>([])
  const sub = path.length ? path[path.length - 1].id : undefined
  const [result, setResult] = useState<{ key: string; state: State }>({ key: '', state: { status: 'loading' } })
  const [viewer, setViewer] = useState<{ fileId: string; name: string } | null>(null)
  const [portalEmail, setPortalEmail] = useState<string | null>(null)

  const key = `${source}:${id}:${sub ?? ''}`
  const state: State = result.key === key ? result.state : { status: 'loading' }

  useEffect(() => {
    let cancelled = false
    listLinkedFolder(source, id, sub)
      .then((listing) => !cancelled && setResult({ key, state: { status: 'ready', listing } }))
      .catch((e: Error & { reason?: string }) => {
        if (cancelled) return
        setResult({ key, state: { status: 'error', reason: e.reason ?? 'error' } })
        if (e.reason === 'not_shared') getPortalEmail().then(setPortalEmail)
      })
    return () => {
      cancelled = true
    }
  }, [source, id, sub, key])

  const rootName = state.status === 'ready' ? state.listing.root.name : 'Folder'

  return (
    <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-1 border-b border-gray-200 px-3 py-2 text-xs">
        <button
          type="button"
          onClick={() => setPath([])}
          disabled={!path.length}
          className="font-medium text-navy hover:underline disabled:text-gray-700 disabled:no-underline"
        >
          📁 {rootName}
        </button>
        {path.map((p, i) => (
          <span key={p.id} className="flex items-center gap-1">
            <span className="text-gray-400">›</span>
            <button
              type="button"
              onClick={() => setPath(path.slice(0, i + 1))}
              disabled={i === path.length - 1}
              className="font-medium text-navy hover:underline disabled:text-gray-700 disabled:no-underline"
            >
              {p.name}
            </button>
          </span>
        ))}
        <a
          href={folderUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto text-gray-500 hover:text-gray-700 hover:underline"
        >
          Open in Google Drive
        </a>
      </div>

      {state.status === 'loading' ? (
        <p className="px-3 py-3 text-xs text-gray-500">Loading files…</p>
      ) : state.status === 'error' ? (
        <p className="px-3 py-3 text-xs text-amber-800">
          {state.reason === 'not_shared' ? (
            <>
              The portal can't open this folder yet, so its files can't be listed here. Whoever added it can share the
              folder with {portalEmail ? <span className="font-medium">{portalEmail}</span> : 'the portal'} (Viewer) —
              every file in it will then appear.
            </>
          ) : (
            <>Couldn't load this folder right now. You can still open it in Google Drive.</>
          )}
        </p>
      ) : state.listing.items.length === 0 ? (
        <p className="px-3 py-3 text-xs text-gray-500">This folder is empty.</p>
      ) : (
        <ul className="max-h-80 divide-y divide-gray-100 overflow-y-auto">
          {state.listing.items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() =>
                  item.kind === 'folder'
                    ? setPath([...path, { id: item.id, name: item.name }])
                    : setViewer({ fileId: item.id, name: item.name })
                }
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-white"
              >
                <span aria-hidden="true">{item.kind === 'folder' ? '📁' : '📄'}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-navy">{item.name}</span>
                <span className="shrink-0 text-[11px] text-gray-400">
                  {item.kind === 'folder' ? 'Folder' : DRIVE_KIND_LABELS[item.kind] ?? 'File'}
                  {item.modifiedTime && (
                    <>
                      {' · '}
                      {new Date(item.modifiedTime).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {viewer && (
        <DriveViewer
          url={`https://drive.google.com/file/d/${viewer.fileId}/view`}
          title={viewer.name}
          source={{ source, id, fileId: viewer.fileId }}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  )
}
