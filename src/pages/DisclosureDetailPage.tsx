import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useAutosave, autosaveLabel } from '../hooks/useAutosave'
import SignaturePad from '../components/disclosures/SignaturePad'
import {
  countersign,
  formatDay,
  formatStamp,
  getCycle,
  getDisclosure,
  isSigned,
  listVersions,
  printDisclosure,
  runDisclosureFollowup,
  saveDraft,
  signDisclosure,
  startUpdate,
  STATUS_LABEL,
  STATUS_STYLE,
  todayYmd,
} from '../lib/disclosures'
import { answersToSubmit, validateDraft } from '../lib/disclosureForms'
import {
  Certifications,
  Definitions,
  QuestionnaireFields,
  QuestionnaireRecord,
} from '../components/disclosures/FormSections'
import type { ConflictDisclosure, DisclosureCycle, DisclosureFormDef } from '../types/database'
import type { FollowupResult } from '../lib/disclosures'

const CARD = 'rounded-xl border border-gray-200 bg-white p-6'
const LABEL = 'text-xs font-semibold uppercase tracking-wide text-gray-500'
const INPUT =
  'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy'

type Draft = { has_conflicts: boolean | null; answers: Record<string, string> }

export default function DisclosureDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { profile } = useAuth()
  const [d, setD] = useState<ConflictDisclosure | null>(null)
  const [cycle, setCycle] = useState<DisclosureCycle | null>(null)
  const [versions, setVersions] = useState<ConflictDisclosure[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)

  const [reloadKey, setReloadKey] = useState(0)
  const load = useCallback(() => setReloadKey((k) => k + 1), [])

  useEffect(() => {
    if (!id) return
    let cancelled = false
    ;(async () => {
      const row = await getDisclosure(id)
      const [c, v] = await Promise.all([
        getCycle(row.cycle_id),
        row.profile_id ? listVersions(row.cycle_id, row.profile_id) : Promise.resolve([]),
      ])
      return { row, c, v }
    })()
      .then(({ row, c, v }) => {
        if (cancelled) return
        setD(row)
        setCycle(c)
        setVersions(v)
        setLoadError(null)
      })
      .catch((e) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [id, reloadKey])

  if (loadError) {
    return (
      <div className="space-y-4">
        <BackLink />
        <div className={CARD}>
          <p className="text-sm text-gray-700">This disclosure couldn’t be opened. It may not exist, or it isn’t yours to see.</p>
          <p className="mt-1 text-xs text-gray-400">{loadError}</p>
        </div>
      </div>
    )
  }
  if (!d || !cycle || !profile) return <p className="text-sm text-gray-500">Loading…</p>

  const mine = d.profile_id === profile.id
  const isReviewer = cycle.reviewer_ids.includes(profile.id)
  const editable = mine && !isSigned(d.status)
  const form: DisclosureFormDef = (isSigned(d.status) ? d.form_snapshot?.form : null) ?? cycle.form
  const isLatest = versions.length === 0 || versions[0].id === d.id

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <BackLink />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{cycle.title}</h1>
          <p className="mt-1 text-sm text-gray-500">
            {mine ? 'Your disclosure' : d.filer_name}
            {d.version > 1 && ` · Update (version ${d.version})`} · Due {formatDay(cycle.due_on)}
            {!isSigned(d.status) && cycle.due_on < todayYmd() && <span className="font-medium text-red-600"> · Overdue</span>}
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-medium ${STATUS_STYLE[d.status]}`}>
          {STATUS_LABEL[d.status]}
        </span>
      </div>

      {versions.length > 1 && (
        <div className="text-xs text-gray-500">
          Versions:{' '}
          {versions.map((v, i) => (
            <span key={v.id}>
              {i > 0 && ' · '}
              {v.id === d.id ? (
                <b className="text-gray-700">v{v.version}</b>
              ) : (
                <Link to={`/disclosures/${v.id}`} className="text-navy hover:underline">
                  v{v.version}
                </Link>
              )}{' '}
              ({STATUS_LABEL[v.status].toLowerCase()})
            </span>
          ))}
        </div>
      )}

      {editable ? (
        <DisclosureEditor
          key={d.id}
          d={d}
          cycle={cycle}
          form={form}
          defaultName={profile.full_name}
          onSigned={load}
        />
      ) : (
        <>
          <SignedView d={d} form={form} cycle={cycle} />

          <div className="flex flex-wrap gap-3">
            {isSigned(d.status) && (
              <button
                type="button"
                onClick={() => {
                  if (!printDisclosure(d)) window.alert('Your browser blocked the print window. Allow pop-ups for this site and try again.')
                }}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Print / Save as PDF
              </button>
            )}
            {mine && isSigned(d.status) && isLatest && (
              <button
                type="button"
                onClick={async () => {
                  if (!window.confirm('File an update? Your signed disclosure stays on record; you’ll sign a new version with the changes.')) return
                  try {
                    const newId = await startUpdate(d.cycle_id)
                    navigate(`/disclosures/${newId}`)
                  } catch (e) {
                    window.alert(e instanceof Error ? e.message : String(e))
                  }
                }}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Something changed? File an update
              </button>
            )}
          </div>

          {isReviewer && isSigned(d.status) && <FollowupStatus d={d} cycle={cycle} onChanged={load} />}

          {isReviewer && !mine && d.status === 'signed' && (
            <CountersignPanel d={d} defaultName={profile.full_name} onDone={load} />
          )}
          {!isSigned(d.status) && !mine && (
            <div className={CARD}>
              <p className="text-sm text-gray-600">{d.filer_name} hasn’t signed this yet.</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// After signing: Executive Committee flag, Drive copy, emailed copies
// ---------------------------------------------------------------------------

function explainFollowup(r: FollowupResult): string[] {
  const out: string[] = []
  if (r.archive === 'failed')
    out.push(
      `Couldn’t save to Google Drive: ${r.archive_error ?? 'unknown error'}. Check that the folder is in a shared drive and shared with the portal as Editor.`
    )
  if (r.archive === 'no_folder') out.push('No Google Drive folder is set for this cycle. Set one on the Disclosures page.')
  if (r.copies === 'email_not_set_up' || r.conflict_flag === 'email_not_set_up')
    out.push('Email isn’t set up on this portal yet, so no emails were sent.')
  if (r.copies === 'failed' || r.conflict_flag === 'failed') out.push('The email service refused the message. Try again later.')
  if (r.copies === 'no_recipients') out.push('No Executive Director or Nominating & Governance chair was found to email.')
  if (r.conflict_flag === 'no_executive_committee') out.push('No Executive Committee members were found to notify.')
  if (out.length === 0) out.push('Done.')
  return out
}

function FollowupStatus({ d, cycle, onChanged }: { d: ConflictDisclosure; cycle: DisclosureCycle; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string[] | null>(null)
  const countersigned = d.status === 'countersigned'
  const pending =
    (d.has_conflicts === true && !d.conflict_flagged_at) || (countersigned && (!d.archived_file_id || !d.copies_sent_at))

  async function retry() {
    setBusy(true)
    setMessage(null)
    try {
      setMessage(explainFollowup(await runDisclosureFollowup(d.id)))
      onChanged()
    } catch (e) {
      setMessage([e instanceof Error ? e.message : String(e)])
    } finally {
      setBusy(false)
    }
  }

  const row = (done: boolean, text: React.ReactNode) => (
    <li className="flex gap-2">
      <span className={done ? 'text-green-600' : 'text-gray-400'}>{done ? '✓' : '○'}</span>
      <span>{text}</span>
    </li>
  )

  return (
    <div className={CARD}>
      <h2 className="text-sm font-semibold text-gray-900">After signing</h2>
      <ul className="mt-2 space-y-1 text-sm text-gray-700">
        {d.has_conflicts === true &&
          row(
            !!d.conflict_flagged_at,
            d.conflict_flagged_at
              ? `Executive Committee notified of the reported conflict · ${formatStamp(d.conflict_flagged_at)}`
              : 'Executive Committee not yet notified of the reported conflict'
          )}
        {countersigned &&
          row(
            !!d.archived_file_url,
            d.archived_file_url ? (
              <>
                Saved to Google Drive · {formatStamp(d.archived_at ?? null)} ·{' '}
                <a href={d.archived_file_url} target="_blank" rel="noopener noreferrer" className="text-navy hover:underline">
                  Open ↗
                </a>
              </>
            ) : cycle.archive_folder_id ? (
              'Not saved to Google Drive yet'
            ) : (
              'Not saved to Google Drive: no folder is set for this cycle (Disclosures page)'
            )
          )}
        {countersigned &&
          row(
            !!d.copies_sent_at,
            d.copies_sent_at
              ? `Copy emailed to the Executive Director and the Nominating & Governance chair · ${formatStamp(d.copies_sent_at)}`
              : 'Copy not yet emailed to the Executive Director and the Nominating & Governance chair'
          )}
        {!countersigned && d.has_conflicts !== true && row(false, 'Saved to Google Drive and emailed once it is countersigned')}
      </ul>
      {pending && (
        <button
          type="button"
          onClick={retry}
          disabled={busy}
          className="mt-3 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          {busy ? 'Working…' : 'Try again'}
        </button>
      )}
      {message && (
        <ul className="mt-2 space-y-0.5 text-xs text-gray-600">
          {message.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function BackLink() {
  return (
    <Link to="/disclosures" className="text-sm text-navy hover:underline">
      ← Back to Disclosures
    </Link>
  )
}

// ---------------------------------------------------------------------------
// Filling in and signing
// ---------------------------------------------------------------------------

function DisclosureEditor({
  d,
  cycle,
  form,
  defaultName,
  onSigned,
}: {
  d: ConflictDisclosure
  cycle: DisclosureCycle
  form: DisclosureFormDef
  defaultName: string
  onSigned: () => void
}) {
  const [draft, setDraft] = useState<Draft>({ has_conflicts: d.has_conflicts, answers: { ...(d.answers ?? {}) } })
  const [agree, setAgree] = useState(false)
  const [name, setName] = useState(defaultName)
  const [signature, setSignature] = useState<string | null>(null)
  const [signing, setSigning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const value = JSON.stringify(draft)
  const autosave = useAutosave(value, {
    ready: true,
    enabled: !signing,
    save: async (v) => {
      const p = JSON.parse(v) as Draft
      await saveDraft(d.id, p.has_conflicts, p.answers)
    },
  })

  const setAnswer = (k: string, v: string) => setDraft((s) => ({ ...s, answers: { ...s.answers, [k]: v } }))

  async function sign() {
    setError(null)
    const problem = validateDraft(form, draft)
    if (problem) return setError(problem)
    if (!agree) return setError('Tick the box to confirm you’ve read the policy and agree.')
    if (name.trim().length < 3) return setError('Type your full name.')
    if (!signature) return setError('Draw your signature in the box.')
    if (draft.has_conflicts === null) return
    setSigning(true)
    try {
      // Only what this form asks for: Item A drops the Item B details; Item B drops the initials
      await signDisclosure(d.id, draft.has_conflicts, answersToSubmit(form, draft), name.trim(), signature)
      // A reported conflict is flagged to the Executive Committee (without the answers)
      if (draft.has_conflicts) await runDisclosureFollowup(d.id).catch(() => null)
      onSigned()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSigning(false)
    }
  }

  const choice = (on: boolean) =>
    `block cursor-pointer rounded-lg border p-4 text-sm transition-colors ${
      on ? 'border-navy bg-navy/5 ring-1 ring-navy' : 'border-gray-200 hover:border-gray-300'
    }`

  return (
    <div className="space-y-6">
      {d.prefilled_from && d.status === 'not_started' && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          We’ve filled in your answers from your last signed disclosure. Check them, change anything that’s out of date, and sign.
        </div>
      )}

      <div className={CARD}>
        <div className="text-center">
          <h2 className="text-lg font-semibold text-gray-900">{form.heading}</h2>
          <p className="text-sm text-gray-500">{form.subheading}</p>
          {form.part_label && <p className="mt-3 text-sm font-semibold text-gray-900">{form.part_label}</p>}
        </div>

        {form.position_label && (
          <div className="mt-5">
            <label className="block text-sm font-medium text-gray-700" htmlFor="position">
              {form.position_label}
            </label>
            <input
              id="position"
              value={draft.answers.position ?? ''}
              onChange={(e) => setAnswer('position', e.target.value)}
              placeholder="e.g. Director"
              className={`${INPUT} mt-1`}
            />
          </div>
        )}

        <p className="mt-4 text-sm text-gray-600">{form.instructions}</p>
        <Certifications form={form} />
        {form.disclosure_heading && <h3 className="mt-6 text-sm font-semibold text-gray-900">{form.disclosure_heading}</h3>}
        {form.disclosure_intro && <p className="mt-2 text-sm text-gray-700">{form.disclosure_intro}</p>}

        <div className="mt-5 space-y-3">
          <label className={choice(draft.has_conflicts === false)}>
            <span className="flex gap-3">
              <input
                type="radio"
                name="item"
                className="mt-1"
                checked={draft.has_conflicts === false}
                onChange={() => setDraft((s) => ({ ...s, has_conflicts: false }))}
              />
              <span>
                {form.plain_choices ? (
                  <span className="font-medium text-gray-900">{form.item_a}</span>
                ) : (
                  <>
                    <span className="font-semibold text-gray-900">A. Nothing to disclose. </span>
                    <span className="text-gray-700">{form.item_a}</span>
                  </>
                )}
              </span>
            </span>
            {form.item_a_initials && draft.has_conflicts === false && (
              <span className="mt-3 flex items-center gap-2 pl-7">
                <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Your initials</span>
                <input
                  aria-label="Your initials for Item A"
                  value={draft.answers.initials ?? ''}
                  onChange={(e) => setAnswer('initials', e.target.value.slice(0, 6))}
                  placeholder="e.g. SK"
                  className="w-24 rounded-lg border border-gray-300 px-3 py-1.5 text-sm uppercase shadow-sm placeholder:normal-case focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy"
                />
              </span>
            )}
          </label>

          <label className={choice(draft.has_conflicts === true)}>
            <span className="flex gap-3">
              <input
                type="radio"
                name="item"
                className="mt-1"
                checked={draft.has_conflicts === true}
                onChange={() => setDraft((s) => ({ ...s, has_conflicts: true }))}
              />
              <span>
                {form.plain_choices ? (
                  <span className="font-medium text-gray-900">{form.item_b_intro}</span>
                ) : (
                  <>
                    <span className="font-semibold text-gray-900">B. I have something to disclose. </span>
                    <span className="text-gray-700">{form.item_b_intro}</span>
                  </>
                )}
              </span>
            </span>
          </label>

          {draft.has_conflicts === true && (
            <div className="space-y-4 rounded-lg border border-gray-200 p-4">
              {form.categories.length > 1 && <p className="text-xs text-gray-500">Fill in whichever apply. Leave the rest blank.</p>}
              {form.categories.map((c) => (
                <div key={c.key}>
                  <label className="block text-sm font-medium text-gray-700" htmlFor={`cat-${c.key}`}>
                    {c.label}
                  </label>
                  <textarea
                    id={`cat-${c.key}`}
                    rows={2}
                    value={draft.answers[c.key] ?? ''}
                    onChange={(e) => setAnswer(c.key, e.target.value)}
                    className={`${INPUT} mt-1`}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {(form.general_questions ?? []).map((q) => (
          <div key={q.key} className="mt-5">
            <label className="block text-sm font-medium text-gray-700" htmlFor={`gq-${q.key}`}>
              {q.label}
            </label>
            <textarea
              id={`gq-${q.key}`}
              rows={3}
              value={draft.answers[q.key] ?? ''}
              onChange={(e) => setAnswer(q.key, e.target.value)}
              placeholder="Write “None” if nothing applies."
              className={`${INPUT} mt-1`}
            />
          </div>
        ))}

        {form.occupation_label && (
          <div className="mt-5">
            <label className="block text-sm font-medium text-gray-700" htmlFor="occupation">
              <span className="font-semibold text-gray-900">C. </span>
              {form.occupation_label}
            </label>
            <input
              id="occupation"
              value={draft.answers.occupation ?? ''}
              onChange={(e) => setAnswer('occupation', e.target.value)}
              className={`${INPUT} mt-1`}
            />
          </div>
        )}

        <p className="mt-4 text-right text-xs text-gray-400">{autosaveLabel(autosave)}</p>
      </div>

      {form.questionnaire && (
        <div className={CARD}>
          <QuestionnaireFields q={form.questionnaire} answers={draft.answers} setAnswer={setAnswer} inputClass={INPUT} />
          <p className="mt-4 text-right text-xs text-gray-400">{autosaveLabel(autosave)}</p>
        </div>
      )}

      {form.definitions && (
        <div className={CARD}>
          <Definitions defs={form.definitions} />
        </div>
      )}

      <div className={CARD}>
        <h2 className="text-lg font-semibold text-gray-900">Sign</h2>
        <p className="mt-3 whitespace-pre-line text-sm text-gray-700">{form.attestation}</p>
        {cycle.policy_url && (
          <a href={cycle.policy_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm text-navy hover:underline">
            Read the Conflict of Interest Policy ↗
          </a>
        )}

        <label className="mt-4 flex items-start gap-2 text-sm text-gray-700">
          <input type="checkbox" className="mt-0.5" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          I have read the policy and agree to the statement above.
        </label>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="signed-name">
              Full legal name
            </label>
            <input id="signed-name" value={name} onChange={(e) => setName(e.target.value)} className={`${INPUT} mt-1`} />
          </div>
          <div className="sm:col-span-2">
            <SignaturePad onChange={setSignature} disabled={signing} />
          </div>
        </div>

        <p className="mt-4 text-xs text-gray-500">
          Once you sign, this disclosure is locked and kept on record. If something changes later, you can file an update.
        </p>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <button
          type="button"
          onClick={sign}
          disabled={signing}
          className="mt-4 rounded-lg bg-navy px-5 py-2.5 text-sm font-medium text-white hover:bg-navy-dark disabled:opacity-50"
        >
          {signing ? 'Signing…' : 'Sign and submit'}
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Signed record
// ---------------------------------------------------------------------------

function SignatureImage({ src, alt }: { src: string | null; alt: string }) {
  if (!src) return <div className="h-14" />
  // White plate so dark ink shows in night mode too
  return (
    <div className="inline-block rounded" style={{ backgroundColor: '#ffffff', padding: '2px 6px' }}>
      <img src={src} alt={alt} className="h-14 w-auto max-w-full" />
    </div>
  )
}

function SignedView({ d, form, cycle }: { d: ConflictDisclosure; form: DisclosureFormDef; cycle: DisclosureCycle }) {
  const answer = (k: string) => (d.answers?.[k] ?? '').trim()
  // Caption under the filer's signature: their stated position, else the form's label
  const caption = (form.position_label && answer('position')) || form.filer_label || ''
  const policy = d.form_snapshot?.policy_url ?? cycle.policy_url
  const mark = (on: boolean) => (
    <span
      className={`mr-2 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[11px] ${
        on ? 'border-navy bg-navy text-white' : 'border-gray-300'
      }`}
    >
      {on ? '✓' : ''}
    </span>
  )

  return (
    <div className={CARD}>
      <div className="text-center">
        <h2 className="text-lg font-semibold text-gray-900">{form.heading}</h2>
        <p className="text-sm text-gray-500">{form.subheading}</p>
      </div>
      {form.part_label && <p className="mt-3 text-center text-sm font-semibold text-gray-900">{form.part_label}</p>}
      <p className="mt-4 text-sm text-gray-700">
        <span className="font-medium">Name:</span> {d.filer_name}
      </p>
      {form.position_label && (
        <p className="mt-1 text-sm text-gray-700">
          <span className="font-medium">{form.position_label}:</span> {answer('position') || '—'}
        </p>
      )}
      <Certifications form={form} />
      {form.disclosure_heading && <h3 className="mt-5 text-sm font-semibold text-gray-900">{form.disclosure_heading}</h3>}
      {form.disclosure_intro && <p className="mt-2 text-sm text-gray-700">{form.disclosure_intro}</p>}

      <div className="mt-4 space-y-3 text-sm text-gray-700">
        <p className="flex">
          {mark(d.has_conflicts === false)}
          <span>
            {!form.plain_choices && <b>A. </b>}
            {form.item_a}
            {form.item_a_initials && d.has_conflicts === false && (
              <span className="ml-2 whitespace-nowrap">
                Initials: <span className="font-semibold text-gray-900">{(answer('initials') || '—').toUpperCase()}</span>
              </span>
            )}
          </span>
        </p>
        <p className="flex">
          {mark(d.has_conflicts === true)}
          <span>
            {!form.plain_choices && <b>B. </b>}
            {form.item_b_intro}
          </span>
        </p>
        {d.has_conflicts === true && (
          <dl className="ml-6 space-y-2">
            {form.categories.map((c) => (
              <div key={c.key}>
                <dt className="font-medium text-gray-800">{c.label}</dt>
                <dd className="whitespace-pre-wrap text-gray-600">{answer(c.key) || '—'}</dd>
              </div>
            ))}
          </dl>
        )}
        {(form.general_questions ?? []).map((q) => (
          <div key={q.key}>
            <p className="font-medium text-gray-800">{q.label}</p>
            <p className="whitespace-pre-wrap text-gray-600">{answer(q.key) || '—'}</p>
          </div>
        ))}
        {form.occupation_label && (
          <p>
            <b>C.</b> {form.occupation_label} <span className="text-gray-900">{answer('occupation') || '—'}</span>
          </p>
        )}
        {form.questionnaire && (
          <div className="border-t border-gray-200 pt-4">
            <QuestionnaireRecord q={form.questionnaire} answers={d.answers ?? {}} />
          </div>
        )}
        {form.definitions && (
          <div className="border-t border-gray-200 pt-4">
            <Definitions defs={form.definitions} />
          </div>
        )}
        <p className="whitespace-pre-line pt-2">{form.attestation}</p>
        {policy && (
          <a href={policy} target="_blank" rel="noopener noreferrer" className="text-navy hover:underline">
            Conflict of Interest Policy ↗
          </a>
        )}
      </div>

      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <div>
          <SignatureImage src={d.signature} alt={`Signature of ${d.signed_name ?? d.filer_name}`} />
          <div className="mt-1 border-t border-gray-300 pt-1 text-sm">
            <p className="font-medium text-gray-900">{d.signed_name ?? '—'}</p>
            <p className="text-xs text-gray-500">
              {caption ? `${caption} · ` : ''}
              {d.signed_at ? `Signed ${formatStamp(d.signed_at)}` : 'Not signed yet'}
            </p>
          </div>
        </div>
        <div>
          {form.countersign_org && <p className="mb-1 text-xs font-medium text-gray-600">{form.countersign_org}</p>}
          <SignatureImage src={d.countersign_signature} alt={`Countersignature of ${d.countersign_name ?? ''}`} />
          <div className="mt-1 border-t border-gray-300 pt-1 text-sm">
            <p className="font-medium text-gray-900">{d.countersign_name ?? form.countersign_label}</p>
            <p className="text-xs text-gray-500">
              {d.countersigned_at
                ? `${d.countersign_title ?? form.countersign_label} · Countersigned ${formatStamp(d.countersigned_at)}`
                : 'Awaiting countersignature'}
            </p>
          </div>
        </div>
      </div>

      {d.review_notes && (
        <div className="mt-5 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
          <span className="font-medium">Review notes:</span> <span className="whitespace-pre-wrap">{d.review_notes}</span>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Reviewer countersignature
// ---------------------------------------------------------------------------

function CountersignPanel({
  d,
  defaultName,
  onDone,
}: {
  d: ConflictDisclosure
  defaultName: string
  onDone: () => void
}) {
  const [notes, setNotes] = useState('')
  const [name, setName] = useState(defaultName)
  const [signature, setSignature] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setError(null)
    if (d.has_conflicts && !notes.trim()) return setError('This disclosure reports a possible conflict. Note how it was reviewed or will be handled.')
    if (name.trim().length < 3) return setError('Type your full name.')
    if (!signature) return setError('Draw your signature in the box.')
    setBusy(true)
    try {
      await countersign(d.id, name.trim(), signature, notes.trim() || null)
      setSaving(true)
      // Save the PDF to Drive and email the copy; a failure shows on the record with "Try again"
      await runDisclosureFollowup(d.id).catch(() => null)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div className={`${CARD} border-navy/30`}>
      <h2 className="text-lg font-semibold text-gray-900">Countersign as reviewer</h2>
      <p className="mt-1 text-sm text-gray-600">
        {d.has_conflicts
          ? `${d.filer_name} reported a possible conflict, and the Executive Committee has been asked to decide how it is handled. Record the committee’s decision (for example, recusal from related votes), then countersign.`
          : `${d.filer_name} reported nothing to disclose. Countersign to confirm you’ve received and reviewed it.`}
      </p>
      <div className="mt-4 space-y-4">
        <div>
          <label className={LABEL} htmlFor="review-notes">
            Review notes {d.has_conflicts ? '(required)' : '(optional)'}
          </label>
          <textarea id="review-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className={`${INPUT} mt-1`} />
        </div>
        <div>
          <label className={LABEL} htmlFor="cs-name">
            Your full name
          </label>
          <input id="cs-name" value={name} onChange={(e) => setName(e.target.value)} className={`${INPUT} mt-1 sm:max-w-sm`} />
        </div>
        <SignaturePad onChange={setSignature} disabled={busy} label="Your signature" />
      </div>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      <button
        type="button"
        onClick={submit}
        disabled={busy}
        className="mt-4 rounded-lg bg-navy px-5 py-2.5 text-sm font-medium text-white hover:bg-navy-dark disabled:opacity-50"
      >
        {saving ? 'Saving the signed copy…' : busy ? 'Countersigning…' : 'Countersign'}
      </button>
    </div>
  )
}
