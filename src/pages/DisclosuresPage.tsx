import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { org } from '../config/org'
import {
  addFilers,
  deleteCycle,
  formatDay,
  formatStamp,
  getTracker,
  isOutstanding,
  isSigned,
  latestPerCycle,
  listAwaitingCountersign,
  listCycles,
  listMyDisclosures,
  openCycle,
  removeFiler,
  sendReminders,
  setArchiveFolder,
  STATUS_LABEL,
  STATUS_STYLE,
  todayYmd,
  trackerLabel,
} from '../lib/disclosures'
import { parseDriveLink } from '../lib/driveLinks'
import { getPortalEmail } from '../lib/drive'
import { fiscalYearStartText, suggestedCycleDates, templatesFor } from '../lib/disclosureForms'
import type { BoardRole, ConflictDisclosure, DisclosureCycle, DisclosureTrackerRow } from '../types/database'

// Only this portal's own form(s): DC Soccer Club's form never appears on another portal
const TEMPLATES = templatesFor(org.shortName)

const CARD = 'rounded-xl border border-gray-200 bg-white p-6'
const LABEL = 'block text-xs font-semibold uppercase tracking-wide text-gray-500'
const INPUT =
  'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy'
const BTN = 'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50'
const BTN_PRIMARY = 'rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white hover:bg-navy-dark disabled:opacity-50'

interface Person {
  id: string
  full_name: string
  role: BoardRole
  job_title: string | null
  email: string
}

function isExecutiveDirector(p: Pick<Person, 'job_title'>): boolean {
  return /executive director/i.test(p.job_title ?? '')
}

async function listActivePeople(): Promise<Person[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, role, job_title, email')
    .eq('is_active', true)
    .order('full_name')
  if (error) throw new Error(error.message)
  return (data ?? []) as Person[]
}

/** Chairs of the Nominating and Governance committee (reviewers by default). */
async function governanceChairIds(): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('committee_memberships')
    .select('profile_id, committee:committees(name, is_active)')
    .eq('role', 'chair')
  if (error) return new Set()
  const rows = (data ?? []) as unknown as { profile_id: string; committee: { name: string; is_active: boolean } | null }[]
  return new Set(rows.filter((r) => r.committee?.is_active && /governance/i.test(r.committee.name)).map((r) => r.profile_id))
}

function roleLabel(p: Person): string {
  if (isExecutiveDirector(p)) return 'Executive Director'
  const map: Record<BoardRole, string> = {
    chair: 'Chair',
    vice_chair: 'Vice Chair',
    secretary: 'Secretary',
    treasurer: 'Treasurer',
    board_member: 'Board member',
    staff: 'Staff',
    guest: 'Guest',
  }
  return map[p.role]
}

export default function DisclosuresPage() {
  const { profile, isOfficer } = useAuth()
  const [cycles, setCycles] = useState<DisclosureCycle[] | null>(null)
  const [mine, setMine] = useState<ConflictDisclosure[]>([])
  const [awaiting, setAwaiting] = useState<ConflictDisclosure[]>([])
  const [error, setError] = useState<string | null>(null)
  const [opening, setOpening] = useState(false)

  const [reloadKey, setReloadKey] = useState(0)
  const load = useCallback(() => setReloadKey((k) => k + 1), [])

  useEffect(() => {
    if (!profile) return
    let cancelled = false
    ;(async () => {
      const [c, m] = await Promise.all([listCycles(), listMyDisclosures(profile.id)])
      const reviewing = c.filter((x) => x.reviewer_ids.includes(profile.id)).map((x) => x.id)
      return { c, m, w: await listAwaitingCountersign(reviewing, profile.id) }
    })()
      .then(({ c, m, w }) => {
        if (cancelled) return
        setCycles(c)
        setMine(m)
        setAwaiting(w)
        setError(null)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [profile, reloadKey])

  const myLatest = useMemo(() => latestPerCycle(mine), [mine])
  const cycleById = useMemo(() => new Map((cycles ?? []).map((c) => [c.id, c])), [cycles])
  const manageable = (cycles ?? []).filter((c) => isOfficer || (profile && c.reviewer_ids.includes(profile.id)))

  if (!profile) return null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Conflict of Interest Disclosures</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Each director and the Executive Director files a disclosure once a year. Your answers are seen only by you and
            the reviewers named for that year; others see only whether you’ve filed.
          </p>
        </div>
        {isOfficer && !opening && (
          <button type="button" onClick={() => setOpening(true)} className={BTN_PRIMARY}>
            Open a disclosure cycle
          </button>
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {opening && (
        <OpenCycleForm
          onCancel={() => setOpening(false)}
          onOpened={() => {
            setOpening(false)
            load()
          }}
        />
      )}

      {/* Your disclosures */}
      <section className={CARD}>
        <h2 className="text-lg font-semibold text-gray-900">Your disclosures</h2>
        {cycles === null ? (
          <p className="mt-3 text-sm text-gray-500">Loading…</p>
        ) : myLatest.size === 0 ? (
          <p className="mt-3 text-sm text-gray-500">Nothing to file right now.</p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-100">
            {[...myLatest.values()]
              .sort((a, b) => (cycleById.get(b.cycle_id)?.opens_on ?? '').localeCompare(cycleById.get(a.cycle_id)?.opens_on ?? ''))
              .map((d) => {
                const c = cycleById.get(d.cycle_id)
                const overdue = !isSigned(d.status) && c && c.due_on < todayYmd()
                return (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-sm font-medium text-gray-900">{c?.title ?? 'Disclosure'}</p>
                      <p className="text-xs text-gray-500">
                        {isSigned(d.status)
                          ? `Signed ${formatStamp(d.signed_at)}${d.version > 1 ? ` (update, version ${d.version})` : ''}`
                          : c
                            ? `Due ${formatDay(c.due_on)}`
                            : ''}
                        {overdue && <span className="font-medium text-red-600"> · Overdue</span>}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLE[d.status]}`}>
                        {STATUS_LABEL[d.status]}
                      </span>
                      <Link
                        to={`/disclosures/${d.id}`}
                        className={isSigned(d.status) ? BTN : BTN_PRIMARY}
                      >
                        {d.status === 'not_started' ? 'Fill out' : d.status === 'draft' ? 'Continue' : 'View'}
                      </Link>
                    </div>
                  </li>
                )
              })}
          </ul>
        )}
      </section>

      {/* Reviewer queue */}
      {awaiting.length > 0 && (
        <section className={CARD}>
          <h2 className="text-lg font-semibold text-gray-900">Waiting for your countersignature</h2>
          <ul className="mt-3 divide-y divide-gray-100">
            {awaiting.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="text-sm font-medium text-gray-900">
                    {d.filer_name}
                    {d.version > 1 && <span className="text-gray-500"> · update v{d.version}</span>}
                  </p>
                  <p className="text-xs text-gray-500">
                    {cycleById.get(d.cycle_id)?.title} · Signed {formatStamp(d.signed_at)}
                    {d.has_conflicts && <span className="font-medium text-amber-700"> · Reports a possible conflict</span>}
                  </p>
                </div>
                <Link to={`/disclosures/${d.id}`} className={BTN_PRIMARY}>
                  Review
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Tracker */}
      {manageable.length > 0 && <Tracker cycles={manageable} isOfficer={isOfficer} myId={profile.id} onChanged={load} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Where countersigned disclosures are saved (officers and reviewers)
// ---------------------------------------------------------------------------

function ArchiveFolderSetting({ cycle, onChanged }: { cycle: DisclosureCycle; onChanged: () => void }) {
  const current = cycle.archive_folder_id ?? null
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [portalEmail, setPortalEmail] = useState<string | null>(null)

  useEffect(() => {
    if (editing || !current) getPortalEmail().then(setPortalEmail)
  }, [editing, current])

  async function save(folderId: string | null) {
    setBusy(true)
    setError(null)
    try {
      await setArchiveFolder(cycle.id, folderId)
      setEditing(false)
      setValue('')
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function submit() {
    const parsed = parseDriveLink(value)
    const id =
      parsed.kind === 'folder'
        ? parsed.folderId
        : parsed.kind === 'file' && parsed.fileId === value.trim()
          ? parsed.fileId // a bare folder ID
          : null
    if (!id) return setError('Paste the link to a Google Drive folder (in Drive: right-click the folder → Share → Copy link).')
    save(id)
  }

  const shareHelp = (
    <p className="mt-1 text-xs text-gray-500">
      The folder must be in a shared drive and shared with the portal
      {portalEmail ? (
        <>
          {' '}
          (<span className="font-medium text-gray-700">{portalEmail}</span>)
        </>
      ) : null}{' '}
      as <b>Editor</b>. Anyone with access to the folder can read the signed forms, so keep its sharing narrow.
    </p>
  )

  return (
    <div className="mt-4 rounded-lg border border-gray-200 p-4">
      <p className={LABEL}>Google Drive folder for signed forms</p>
      {!editing ? (
        <div className="mt-1 text-sm text-gray-700">
          {current ? (
            <>
              <a
                href={`https://drive.google.com/drive/folders/${current}`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-navy hover:underline"
              >
                Open folder ↗
              </a>
              <span className="text-gray-500">
                {' '}
                · Each countersigned form is saved here as a PDF and emailed to the Executive Director and the
                Nominating &amp; Governance chair.
              </span>
            </>
          ) : (
            <span className="text-gray-500">
              Not set. Countersigned forms stay in the portal only until a folder is chosen.
            </span>
          )}
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setEditing(true)} className={BTN}>
              {current ? 'Change folder' : 'Choose folder'}
            </button>
            {current && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm('Stop saving countersigned forms to this folder? Files already saved stay there.')) save(null)
                }}
                className={BTN}
              >
                Remove
              </button>
            )}
          </div>
          {current && shareHelp}
        </div>
      ) : (
        <div className="mt-2">
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Paste the folder's link (in Drive: Share → Copy link)"
            className={INPUT}
            autoFocus
          />
          {shareHelp}
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={submit} disabled={busy || !value.trim()} className={BTN_PRIMARY}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={() => { setEditing(false); setError(null) }} className={BTN}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Tracker (officers and reviewers)
// ---------------------------------------------------------------------------

function Tracker({
  cycles,
  isOfficer,
  myId,
  onChanged,
}: {
  cycles: DisclosureCycle[]
  isOfficer: boolean
  myId: string
  onChanged: () => void
}) {
  const [cycleId, setCycleId] = useState(cycles[0].id)
  const cycle = cycles.find((c) => c.id === cycleId) ?? cycles[0]
  const [rows, setRows] = useState<DisclosureTrackerRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [onlyOutstanding, setOnlyOutstanding] = useState(false)
  const [adding, setAdding] = useState(false)
  const isReviewer = cycle.reviewer_ids.includes(myId)

  const [reloadKey, setReloadKey] = useState(0)
  const load = useCallback(() => setReloadKey((k) => k + 1), [])
  const [loadedFor, setLoadedFor] = useState(cycle.id)
  if (loadedFor !== cycle.id) {
    // Switching cycles: clear the old list while the new one loads
    setLoadedFor(cycle.id)
    setRows(null)
  }

  useEffect(() => {
    let cancelled = false
    getTracker(cycle.id)
      .then((r) => {
        if (cancelled) return
        setRows(r)
        setError(null)
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [cycle.id, reloadKey])

  const outstanding = (rows ?? []).filter(isOutstanding)
  const signedCount = (rows ?? []).filter((r) => !isOutstanding(r)).length
  const total = rows?.length ?? 0
  const shown = onlyOutstanding ? outstanding : rows ?? []

  async function remind() {
    if (outstanding.length === 0) return
    if (!window.confirm(`Email a reminder to the ${outstanding.length} ${outstanding.length === 1 ? 'person' : 'people'} who haven’t signed?`)) return
    setBusy(true)
    setNotice(null)
    setError(null)
    try {
      const r = await sendReminders(cycle.id)
      setNotice(
        `Reminder sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.` +
          (r.failed.length ? ` Couldn’t send to: ${r.failed.join(', ')}.` : '') +
          (r.skipped ? ` ${r.skipped} skipped (no email address).` : '')
      )
      load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function remove(r: DisclosureTrackerRow) {
    if (!window.confirm(`Remove ${r.filer_name} from this cycle? Use this for someone who doesn’t need to file (for example, a duplicate profile).`)) return
    try {
      await removeFiler(r.disclosure_id)
      load()
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e))
    }
  }

  async function removeCycle() {
    if (!window.confirm(`Delete “${cycle.title}”? This is only allowed while nobody has signed.`)) return
    try {
      await deleteCycle(cycle.id)
      onChanged()
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e))
    }
  }

  function exportCsv() {
    const head = ['Name', 'Email', 'Status', 'Version', 'Signed', 'Countersigned', 'Countersigned by']
    if (isReviewer) head.push('Reports a conflict')
    const lines = (rows ?? []).map((r) => {
      const cols = [
        r.filer_name,
        r.filer_email ?? '',
        trackerLabel(r),
        String(r.version),
        formatStamp(r.signed_at),
        formatStamp(r.countersigned_at),
        r.countersign_name ?? '',
      ]
      if (isReviewer) cols.push(r.has_conflicts == null ? '' : r.has_conflicts ? 'Yes' : 'No')
      // Quote every cell; a leading = + - @ would make Excel run it as a formula
      return cols.map((c) => `"${(/^[=+\-@\t\r]/.test(c) ? `'${c}` : c).replace(/"/g, '""')}"`).join(',')
    })
    const blob = new Blob(['\ufeff' + [head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${cycle.title} – status.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <section className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Who has filed</h2>
          <p className="mt-1 text-xs text-gray-500">
            {isReviewer ? 'You’re a reviewer for this cycle, so you can open each disclosure.' : 'Officers see who has filed, not the answers.'}
          </p>
        </div>
        {cycles.length > 1 && (
          <select value={cycle.id} onChange={(e) => setCycleId(e.target.value)} className={`${INPUT} w-auto`}>
            {cycles.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
        <div>
          <p className={LABEL}>Cycle</p>
          <p className="mt-0.5 text-gray-800">{cycle.title}</p>
        </div>
        <div>
          <p className={LABEL}>Dates</p>
          <p className="mt-0.5 text-gray-800">
            {formatDay(cycle.opens_on)} – due {formatDay(cycle.due_on)}
          </p>
        </div>
        <div>
          <p className={LABEL}>Signed</p>
          <p className="mt-0.5 text-gray-800">
            {signedCount} of {total}
          </p>
          <div className="mt-1 h-1.5 w-full rounded-full bg-gray-100">
            <div className="h-1.5 rounded-full bg-green-500" style={{ width: total ? `${(signedCount / total) * 100}%` : 0 }} />
          </div>
        </div>
      </div>

      <ArchiveFolderSetting cycle={cycle} onChanged={onChanged} />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={remind} disabled={busy || outstanding.length === 0} className={BTN}>
          {busy ? 'Sending…' : `Email reminder to ${outstanding.length} not signed`}
        </button>
        <button type="button" onClick={() => setAdding((v) => !v)} className={BTN}>
          Add people
        </button>
        <button type="button" onClick={exportCsv} disabled={!rows?.length} className={BTN}>
          Download status (CSV)
        </button>
        <label className="ml-auto flex items-center gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={onlyOutstanding} onChange={(e) => setOnlyOutstanding(e.target.checked)} />
          Only show who hasn’t signed
        </label>
      </div>

      {notice && <p className="mt-3 text-sm text-green-700">{notice}</p>}
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      {adding && (
        <AddPeople
          existing={new Set((rows ?? []).map((r) => r.profile_id).filter(Boolean) as string[])}
          onAdd={async (ids) => {
            await addFilers(cycle.id, ids)
            setAdding(false)
            load()
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
              <th className="py-2 pr-4 font-semibold">Name</th>
              <th className="py-2 pr-4 font-semibold">Status</th>
              <th className="py-2 pr-4 font-semibold">Signed</th>
              <th className="py-2 pr-4 font-semibold">Countersigned</th>
              {isReviewer && <th className="py-2 pr-4 font-semibold">Conflict</th>}
              <th className="py-2 font-semibold" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows === null ? (
              <tr>
                <td colSpan={6} className="py-4 text-gray-500">
                  Loading…
                </td>
              </tr>
            ) : shown.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-4 text-gray-500">
                  {onlyOutstanding ? 'Everyone has signed.' : 'Nobody is in this cycle yet.'}
                </td>
              </tr>
            ) : (
              shown.map((r) => (
                <tr key={r.disclosure_id}>
                  <td className="py-2.5 pr-4 text-gray-900">
                    {isReviewer ? (
                      <Link to={`/disclosures/${r.disclosure_id}`} className="hover:text-navy hover:underline">
                        {r.filer_name}
                      </Link>
                    ) : (
                      r.filer_name
                    )}
                  </td>
                  <td className="py-2.5 pr-4">
                    <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLE[r.version > 1 && !isSigned(r.status) ? 'signed' : r.status]}`}>
                      {trackerLabel(r)}
                    </span>
                    {isOutstanding(r) && r.reminded_at && (
                      <span className="ml-2 text-xs text-gray-400">reminded {formatStamp(r.reminded_at)}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-4 whitespace-nowrap text-gray-600">{r.signed_at ? formatDay(r.signed_at.slice(0, 10)) : '—'}</td>
                  <td className="py-2.5 pr-4 whitespace-nowrap text-gray-600">
                    {r.countersigned_at ? `${formatDay(r.countersigned_at.slice(0, 10))}${r.countersign_name ? ` · ${r.countersign_name}` : ''}` : '—'}
                  </td>
                  {isReviewer && (
                    <td className="py-2.5 pr-4">
                      {r.has_conflicts == null ? (
                        <span className="text-gray-400">—</span>
                      ) : r.has_conflicts ? (
                        <span className="text-xs font-medium text-amber-700">Reported</span>
                      ) : (
                        <span className="text-xs text-gray-500">None</span>
                      )}
                    </td>
                  )}
                  <td className="py-2.5 text-right">
                    {r.version === 1 && !isSigned(r.status) && (
                      <button
                        type="button"
                        onClick={() => remove(r)}
                        className="text-xs text-gray-400 hover:text-red-600"
                        title="Remove from this cycle"
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {isOfficer && signedCount === 0 && rows !== null && (
        <p className="mt-4 text-xs text-gray-500">
          Opened by mistake?{' '}
          <button type="button" onClick={removeCycle} className="text-red-600 hover:underline">
            Delete this cycle
          </button>{' '}
          (only possible until someone signs).
        </p>
      )}
    </section>
  )
}

function AddPeople({
  existing,
  onAdd,
  onCancel,
}: {
  existing: Set<string>
  onAdd: (ids: string[]) => Promise<void>
  onCancel: () => void
}) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    listActivePeople()
      .then((p) => setPeople(p.filter((x) => !existing.has(x.id))))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [existing])

  return (
    <div className="mt-4 rounded-lg border border-gray-200 p-4">
      <p className="text-sm font-medium text-gray-800">Add people to this cycle</p>
      <p className="mt-0.5 text-xs text-gray-500">For example, a director who joined after the cycle opened.</p>
      {people === null ? (
        <p className="mt-3 text-sm text-gray-500">Loading…</p>
      ) : people.length === 0 ? (
        <p className="mt-3 text-sm text-gray-500">Everyone active is already in this cycle.</p>
      ) : (
        <div className="mt-3 grid max-h-60 gap-1 overflow-y-auto sm:grid-cols-2">
          {people.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={picked.has(p.id)}
                onChange={(e) =>
                  setPicked((s) => {
                    const n = new Set(s)
                    if (e.target.checked) n.add(p.id)
                    else n.delete(p.id)
                    return n
                  })
                }
              />
              {p.full_name} <span className="text-xs text-gray-400">{roleLabel(p)}</span>
            </label>
          ))}
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={busy || picked.size === 0}
          onClick={async () => {
            setBusy(true)
            try {
              await onAdd([...picked])
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e))
              setBusy(false)
            }
          }}
          className={BTN_PRIMARY}
        >
          Add {picked.size || ''}
        </button>
        <button type="button" onClick={onCancel} className={BTN}>
          Cancel
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Opening a cycle (officers)
// ---------------------------------------------------------------------------

function OpenCycleForm({ onCancel, onOpened }: { onCancel: () => void; onOpened: () => void }) {
  const suggested = useMemo(() => suggestedCycleDates(), [])
  const [templateKey, setTemplateKey] = useState(TEMPLATES[0].key)
  const template = TEMPLATES.find((t) => t.key === templateKey) ?? TEMPLATES[0]
  const [title, setTitle] = useState(suggested.title)
  const [entity, setEntity] = useState(template.defaultEntityName || org.name)
  const [policyUrl, setPolicyUrl] = useState('')
  const [opensOn, setOpensOn] = useState(suggested.opensOn)
  const [dueOn, setDueOn] = useState(suggested.dueOn)
  const [people, setPeople] = useState<Person[] | null>(null)
  const [reviewers, setReviewers] = useState<Set<string>>(new Set())
  const [filers, setFilers] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([listActivePeople(), governanceChairIds()])
      .then(([p, govChairs]) => {
        setPeople(p)
        // Reviewers: Board Chair, Executive Director and the Nominating & Governance chair.
        // Filers: the board + the Executive Director.
        setReviewers(new Set(p.filter((x) => x.role === 'chair' || isExecutiveDirector(x) || govChairs.has(x.id)).map((x) => x.id)))
        setFilers(new Set(p.filter((x) => (x.role !== 'staff' && x.role !== 'guest') || isExecutiveDirector(x)).map((x) => x.id)))
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  function pickTemplate(key: string) {
    const t = TEMPLATES.find((x) => x.key === key)
    setTemplateKey(key)
    if (t?.defaultEntityName) setEntity(t.defaultEntityName)
  }

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void, id: string, on: boolean) => {
    const n = new Set(set)
    if (on) n.add(id)
    else n.delete(id)
    setter(n)
  }

  async function submit() {
    setError(null)
    if (!title.trim()) return setError('Give the cycle a title.')
    if (!entity.trim()) return setError('Enter the organization’s legal name.')
    if (policyUrl.trim() && !/^https?:\/\/\S+$/.test(policyUrl.trim())) return setError('The policy link should start with https://')
    if (!opensOn || !dueOn || dueOn < opensOn) return setError('The due date must be on or after the opening date.')
    if (reviewers.size === 0) return setError('Choose at least one reviewer.')
    if (filers.size === 0) return setError('Choose who must file.')
    setBusy(true)
    try {
      await openCycle({
        title: title.trim(),
        entityName: entity.trim(),
        policyUrl: policyUrl.trim() || null,
        form: template.build(entity.trim()),
        opensOn,
        dueOn,
        reviewerIds: [...reviewers],
        filerIds: [...filers],
      })
      onOpened()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const groups: { title: string; people: Person[] }[] = people
    ? [
        { title: 'Board', people: people.filter((p) => p.role !== 'staff' && p.role !== 'guest') },
        { title: 'Staff', people: people.filter((p) => p.role === 'staff') },
        { title: 'Guests', people: people.filter((p) => p.role === 'guest') },
      ].filter((g) => g.people.length > 0)
    : []

  return (
    <section className={`${CARD} border-navy/30`}>
      <h2 className="text-lg font-semibold text-gray-900">Open a disclosure cycle</h2>
      <p className="mt-1 text-sm text-gray-500">
        Everyone you choose below will see the disclosure on their dashboard. The fiscal year starts {fiscalYearStartText}.
      </p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className={LABEL} htmlFor="cy-title">
            Title
          </label>
          <input id="cy-title" value={title} onChange={(e) => setTitle(e.target.value)} className={`${INPUT} mt-1`} />
        </div>
        <div className="sm:col-span-2">
          <span className={LABEL}>Form</span>
          {TEMPLATES.length === 1 ? (
            <p className="mt-1 text-sm text-gray-900">
              {template.name}
              <span className="block text-xs text-gray-500">{template.description}</span>
            </p>
          ) : (
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              {TEMPLATES.map((t) => (
                <label
                  key={t.key}
                  className={`cursor-pointer rounded-lg border p-3 text-sm ${templateKey === t.key ? 'border-navy ring-1 ring-navy' : 'border-gray-200'}`}
                >
                  <span className="flex items-start gap-2">
                    <input type="radio" name="tpl" className="mt-1" checked={templateKey === t.key} onChange={() => pickTemplate(t.key)} />
                    <span>
                      <span className="font-medium text-gray-900">{t.name}</span>
                      <span className="block text-xs text-gray-500">{t.description}</span>
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>
        <div>
          <label className={LABEL} htmlFor="cy-entity">
            Organization’s legal name
          </label>
          <input id="cy-entity" value={entity} onChange={(e) => setEntity(e.target.value)} className={`${INPUT} mt-1`} />
          <p className="mt-1 text-xs text-gray-400">Used in the form’s wording.</p>
        </div>
        <div>
          <label className={LABEL} htmlFor="cy-policy">
            Conflict of Interest Policy link (optional)
          </label>
          <input
            id="cy-policy"
            value={policyUrl}
            onChange={(e) => setPolicyUrl(e.target.value)}
            placeholder="https://…"
            className={`${INPUT} mt-1`}
          />
          <p className="mt-1 text-xs text-gray-400">Shown next to “I have read the policy”.</p>
        </div>
        <div>
          <label className={LABEL} htmlFor="cy-open">
            Opens
          </label>
          <input id="cy-open" type="date" value={opensOn} onChange={(e) => setOpensOn(e.target.value)} className={`${INPUT} mt-1`} />
        </div>
        <div>
          <label className={LABEL} htmlFor="cy-due">
            Due
          </label>
          <input id="cy-due" type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} className={`${INPUT} mt-1`} />
        </div>
      </div>

      {people === null ? (
        <p className="mt-5 text-sm text-gray-500">Loading people…</p>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <div>
            <p className={LABEL}>Reviewers ({reviewers.size})</p>
            <p className="mt-0.5 text-xs text-gray-400">
              They countersign and can read every disclosure in this cycle. Pre-selected: the Board Chair, the Executive
              Director and the chair of the Nominating &amp; Governance committee.
            </p>
            <div className="mt-2 max-h-72 space-y-1 overflow-y-auto">
              {people.map((p) => (
                <label key={p.id} className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={reviewers.has(p.id)} onChange={(e) => toggle(reviewers, setReviewers, p.id, e.target.checked)} />
                  {p.full_name} <span className="text-xs text-gray-400">{roleLabel(p)}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <p className={LABEL}>Who must file ({filers.size})</p>
            <p className="mt-0.5 text-xs text-gray-400">Pre-selected: the board and the Executive Director.</p>
            <div className="mt-2 max-h-72 space-y-3 overflow-y-auto">
              {groups.map((g) => (
                <div key={g.title}>
                  <p className="text-xs font-medium text-gray-500">{g.title}</p>
                  <div className="mt-1 space-y-1">
                    {g.people.map((p) => (
                      <label key={p.id} className="flex items-center gap-2 text-sm text-gray-700">
                        <input type="checkbox" checked={filers.has(p.id)} onChange={(e) => toggle(filers, setFilers, p.id, e.target.checked)} />
                        {p.full_name} <span className="text-xs text-gray-400">{roleLabel(p)}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      <div className="mt-5 flex gap-2">
        <button type="button" onClick={submit} disabled={busy || people === null} className={BTN_PRIMARY}>
          {busy ? 'Opening…' : `Open cycle for ${filers.size} ${filers.size === 1 ? 'person' : 'people'}`}
        </button>
        <button type="button" onClick={onCancel} className={BTN}>
          Cancel
        </button>
      </div>
    </section>
  )
}
