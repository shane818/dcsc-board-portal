import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../context/AuthContext'
import DriveViewer from '../DriveViewer'
import DriveLinkInput from '../DriveLinkInput'
import BulkLinksForm, { type BulkLinkEntry } from '../BulkLinksForm'
import { isWebsiteLink, openSavedLink, parseDriveLink } from '../../lib/driveLinks'
import LinkedFolderBrowser from '../LinkedFolderBrowser'
import { driveLinkError } from '../../lib/driveLinks'
import DriveSourceLabel from '../DriveSourceLabel'
import { useDriveSources, driveSourceKey } from '../../hooks/useDriveSources'

interface MaterialEntry {
  id: string
  drive_file_id: string         // Used to store the Drive URL (we'll put the full URL here)
  filename: string              // Display label
  description: string | null
  uploaded_by: string | null
  uploader_name: string | null
  created_at: string
}

interface Props {
  /** The meeting these materials belong to; null = the committee's standing links. */
  meetingId: string | null
  /** The meeting's committee, so materials inherit its visibility (null = full board). */
  committeeId: string | null
  /** 'committee' = links kept on a committee's Documents tab (no meeting). */
  variant?: 'meeting' | 'committee'
  /** Show the add button (committee links: members and officers only). */
  canAdd?: boolean
  /** Told how many items are listed, whenever that changes. */
  onCountChange?: (count: number) => void
}

function formatRelative(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function MeetingMaterialsSection({ meetingId, committeeId, variant = 'meeting', canAdd = true, onCountChange }: Props) {
  const isCommittee = variant === 'committee'
  const { profile, isOfficer } = useAuth()
  const [materials, setMaterials] = useState<MaterialEntry[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refetchCount, setRefetchCount] = useState(0)
  const [showForm, setShowForm] = useState(false)
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [description, setDescription] = useState('')
  // Last name filled in from Drive — replaced if the link changes, unless the user typed their own
  const [autoName, setAutoName] = useState('')
  const [saving, setSaving] = useState(false)
  // Several links pasted at once
  const [bulkLinks, setBulkLinks] = useState<string[] | null>(null)
  const [viewerFile, setViewerFile] = useState<{ id: string; url: string; title: string } | null>(null)
  // Drive folders whose file list is open
  const [openFolders, setOpenFolders] = useState<Set<string>>(new Set())
  const toggleFolder = (id: string) =>
    setOpenFolders((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  useEffect(() => {
    setIsLoading(true)
    let q = supabase
      .from('document_references')
      .select(`
        id, drive_file_id, filename, description, uploaded_by, created_at,
        uploader:profiles!uploaded_by(full_name)
      `)
    // RLS hides restricted-committee materials from non-members
    if (meetingId) q = q.eq('meeting_id', meetingId)
    else if (committeeId) q = q.is('meeting_id', null).eq('committee_id', committeeId)
    else {
      setIsLoading(false)
      return
    }
    q.order('created_at', { ascending: false })
      .then(({ data, error }) => {
        if (error) setError(error.message)
        else {
          setMaterials(
            (data ?? []).map((r: any) => ({
              id: r.id,
              drive_file_id: r.drive_file_id,
              filename: r.filename,
              description: r.description,
              uploaded_by: r.uploaded_by,
              uploader_name: r.uploader?.full_name ?? null,
              created_at: r.created_at,
            }))
          )
        }
        setIsLoading(false)
      })
  }, [meetingId, committeeId, refetchCount])

  const refetch = () => setRefetchCount((c) => c + 1)
  useEffect(() => {
    if (!isLoading) onCountChange?.(materials.length)
  }, [materials.length, isLoading, onCountChange])
  // Whose Google Drive each material comes from
  const driveSources = useDriveSources(materials.map((m) => ({ source: 'document_references' as const, id: m.id })))

  function resetForm() {
    setLabel('')
    setUrl('')
    setDescription('')
    setBulkLinks(null)
    setShowForm(false)
    setError(null)
  }

  async function handleBulkAdd(entries: BulkLinkEntry[]): Promise<string | null> {
    if (!profile) return 'Not signed in.'
    const { error: err } = await supabase.from('document_references').insert(
      entries.map((e) => ({
        meeting_id: meetingId,
        committee_id: committeeId,
        drive_file_id: e.url,
        filename: e.name,
        mime_type: null,
        description: null,
        uploaded_by: profile.id,
      }))
    )
    if (err) return err.message
    resetForm()
    refetch()
    return null
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    if (!profile) return
    const linkErr = driveLinkError(url)
    if (linkErr) {
      setError(linkErr)
      return
    }
    if (!label.trim()) {
      setError('Give the document a name.')
      return
    }
    setSaving(true)
    setError(null)
    const { error: err } = await supabase.from('document_references').insert({
      meeting_id: meetingId,
      committee_id: committeeId,
      drive_file_id: url.trim(), // Store the full URL here (table was designed for IDs but URL works fine)
      filename: label.trim(),
      mime_type: null,
      description: description.trim() || null,
      uploaded_by: profile.id,
    })
    if (err) setError(err.message)
    else {
      resetForm()
      refetch()
    }
    setSaving(false)
  }

  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Remove "${name}" from ${isCommittee ? "this committee's links" : "this meeting's materials"}?`)) return
    const { data, error: err } = await supabase
      .from('document_references')
      .delete()
      .eq('id', id)
      .select('id')
    if (err) setError(err.message)
    else if (!data || data.length === 0) setError('You do not have permission to remove this item.')
    else refetch()
  }

  function canDelete(m: MaterialEntry): boolean {
    return isOfficer || (!!m.uploaded_by && m.uploaded_by === profile?.id)
  }

  return (
    <div className={isCommittee ? '' : 'rounded-xl border border-gray-200 bg-white p-6'}>
      <div className="flex items-center justify-between gap-3">
        <div>
          {isCommittee ? (
            <>
              <h3 className="text-sm font-semibold text-gray-900">Links</h3>
              <p className="mt-0.5 text-xs text-gray-500">
                Websites and Google Drive files for this committee. Visible to committee members and officers.
              </p>
            </>
          ) : (
            <>
              <h2 className="text-lg font-semibold text-gray-900">Meeting Materials</h2>
              <p className="mt-0.5 text-xs text-gray-500">
                Pre-reads, financial reports, presentations, and other documents for this meeting.
                Anyone can add. Visible to all board members before, during, and after the meeting.
              </p>
            </>
          )}
        </div>
        {!showForm && canAdd && (
          <button
            onClick={() => setShowForm(true)}
            className={
              isCommittee
                ? 'shrink-0 rounded-lg bg-navy px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-dark'
                : 'rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark'
            }
          >
            {isCommittee ? '+ Add Link' : '+ Add Material'}
          </button>
        )}
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Add form */}
      {showForm && bulkLinks && (
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
          <BulkLinksForm
            links={bulkLinks}
            allowFolders
            saveLabel="Add"
            onSave={handleBulkAdd}
            onCancel={resetForm}
          />
        </div>
      )}
      {showForm && !bulkLinks && (
        <form onSubmit={handleAdd} className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-3">
          <DriveLinkInput
            id="material-link"
            value={url}
            onChange={setUrl}
            onNameDetected={(name) => {
              setLabel((cur) => (!cur || cur === autoName ? name : cur))
              setAutoName(name)
            }}
            allowFolders
            onMultiplePaste={setBulkLinks}
            autoFocus
          />
          <div>
            <label htmlFor="material-name" className="block text-sm font-medium text-gray-700">
              {isCommittee ? 'Name shown to members' : 'Name shown to the board'}
            </label>
            <input
              id="material-name"
              type="text"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={isWebsiteLink(url) ? 'e.g. Spring program overview' : 'Filled in automatically when the portal can open the file'}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
            />
          </div>
          <div>
            <label htmlFor="material-note" className="block text-sm font-medium text-gray-700">
              Note <span className="font-normal text-gray-400">(optional)</span>
            </label>
            <input
              id="material-note"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={isCommittee ? 'e.g. Use this to review board candidates' : 'e.g. Please review before the meeting'}
              className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving || !!driveLinkError(url) || !label.trim()}
              className="rounded-lg bg-navy px-3 py-1.5 text-xs font-medium text-white hover:bg-navy-dark disabled:opacity-50"
            >
              {saving ? 'Adding...' : isCommittee ? 'Add to committee' : 'Add to meeting'}
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* List */}
      {isLoading ? (
        <p className="mt-4 text-sm text-gray-400">Loading...</p>
      ) : materials.length === 0 ? (
        <p className={isCommittee ? 'mt-3 text-sm text-gray-400' : 'mt-4 text-sm text-gray-400'}>
          {isCommittee
            ? `No links yet.${showForm || !canAdd ? '' : ' Click "+ Add Link" to add a website or Google Drive file.'}`
            : `No materials attached yet. ${showForm ? '' : 'Click "+ Add Material" to share something with the board.'}`}
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-gray-100">
          {materials.map((m) => (
            <li key={m.id} className="flex items-start justify-between py-3">
              <div className="min-w-0 flex-1">
                {parseDriveLink(m.drive_file_id).kind === 'folder' ? (
                  <button
                    onClick={() => toggleFolder(m.id)}
                    aria-expanded={openFolders.has(m.id)}
                    className="text-sm font-medium text-navy hover:text-navy-dark hover:underline text-left"
                  >
                    📁 {m.filename}{' '}
                    <span className="text-xs font-normal text-gray-500">{openFolders.has(m.id) ? '▾ Hide files' : '▸ Show files'}</span>
                  </button>
                ) : (
                  <button
                    onClick={() => openSavedLink(m.drive_file_id, () => setViewerFile({ id: m.id, url: m.drive_file_id, title: m.filename }))}
                    className="text-sm font-medium text-navy hover:text-navy-dark hover:underline text-left"
                  >
                    {isWebsiteLink(m.drive_file_id) ? '🌐' : '📄'} {m.filename}
                  </button>
                )}
                {m.description && (
                  <p className="text-xs text-gray-500 mt-0.5">{m.description}</p>
                )}
                <p className="text-[10px] text-gray-400 mt-0.5">
                  Added by {m.uploader_name ?? 'Unknown'} · {formatRelative(m.created_at)}
                  {(driveSources[driveSourceKey('document_references', m.id)] || isWebsiteLink(m.drive_file_id)) && (
                    <>
                      {' · '}
                      <DriveSourceLabel
                        source={driveSources[driveSourceKey('document_references', m.id)]}
                        url={m.drive_file_id}
                        className=""
                      />
                    </>
                  )}
                </p>
                {openFolders.has(m.id) && (
                  <LinkedFolderBrowser source="document_references" id={m.id} folderUrl={m.drive_file_id} />
                )}
              </div>
              {canDelete(m) && (
                <button
                  onClick={() => handleDelete(m.id, m.filename)}
                  className="ml-3 text-xs text-gray-300 hover:text-red-500"
                  title="Remove"
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {viewerFile && (
        <DriveViewer
          url={viewerFile.url}
          title={viewerFile.title}
          source={{ source: 'document_references', id: viewerFile.id }}
          onClose={() => setViewerFile(null)}
        />
      )}
    </div>
  )
}
