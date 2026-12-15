import { supabase } from './supabase'
import { openPrintWindow } from './download'
import { org } from '../config/org'
import type {
  ConflictDisclosure,
  DisclosureCycle,
  DisclosureFormDef,
  DisclosureStatus,
  DisclosureTrackerRow,
} from '../types/database'

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message)
}

// ---- Reads ----

export async function listCycles(): Promise<DisclosureCycle[]> {
  const { data, error } = await supabase
    .from('disclosure_cycles')
    .select('*')
    .order('opens_on', { ascending: false })
  fail(error)
  return (data ?? []) as DisclosureCycle[]
}

export async function getCycle(id: string): Promise<DisclosureCycle> {
  const { data, error } = await supabase.from('disclosure_cycles').select('*').eq('id', id).single()
  fail(error)
  return data as DisclosureCycle
}

/** The person's own disclosures (every version), newest first. */
export async function listMyDisclosures(profileId: string): Promise<ConflictDisclosure[]> {
  const { data, error } = await supabase
    .from('conflict_disclosures')
    .select('*')
    .eq('profile_id', profileId)
    .order('created_at', { ascending: false })
  fail(error)
  return (data ?? []) as ConflictDisclosure[]
}

/** Latest version per cycle from a person's disclosures. */
export function latestPerCycle(rows: ConflictDisclosure[]): Map<string, ConflictDisclosure> {
  const out = new Map<string, ConflictDisclosure>()
  for (const d of rows) {
    const cur = out.get(d.cycle_id)
    if (!cur || d.version > cur.version) out.set(d.cycle_id, d)
  }
  return out
}

export async function getDisclosure(id: string): Promise<ConflictDisclosure> {
  const { data, error } = await supabase.from('conflict_disclosures').select('*').eq('id', id).single()
  fail(error)
  return data as ConflictDisclosure
}

/** All versions of one person's disclosure in a cycle (visible to them and reviewers). */
export async function listVersions(cycleId: string, profileId: string): Promise<ConflictDisclosure[]> {
  const { data, error } = await supabase
    .from('conflict_disclosures')
    .select('id, version, status, signed_at, countersigned_at')
    .eq('cycle_id', cycleId)
    .eq('profile_id', profileId)
    .order('version', { ascending: false })
  fail(error)
  return (data ?? []) as ConflictDisclosure[]
}

/** Signed disclosures waiting for this reviewer (not their own). */
export async function listAwaitingCountersign(cycleIds: string[], myId: string): Promise<ConflictDisclosure[]> {
  if (cycleIds.length === 0) return []
  const { data, error } = await supabase
    .from('conflict_disclosures')
    .select('*')
    .in('cycle_id', cycleIds)
    .eq('status', 'signed')
    .neq('profile_id', myId)
    .order('signed_at', { ascending: true })
  fail(error)
  return (data ?? []) as ConflictDisclosure[]
}

export async function getTracker(cycleId: string): Promise<DisclosureTrackerRow[]> {
  const { data, error } = await supabase.rpc('disclosure_tracker', { p_cycle_id: cycleId })
  fail(error)
  return ((data ?? []) as DisclosureTrackerRow[]).sort((a, b) => a.filer_name.localeCompare(b.filer_name))
}

// ---- Writes (all through database functions that enforce the rules) ----

export async function openCycle(p: {
  title: string
  entityName: string
  policyUrl: string | null
  form: DisclosureFormDef
  opensOn: string
  dueOn: string
  reviewerIds: string[]
  filerIds: string[]
}): Promise<string> {
  const { data, error } = await supabase.rpc('open_disclosure_cycle', {
    p_title: p.title,
    p_entity_name: p.entityName,
    p_policy_url: p.policyUrl,
    p_form: p.form,
    p_opens_on: p.opensOn,
    p_due_on: p.dueOn,
    p_reviewer_ids: p.reviewerIds,
    p_filer_ids: p.filerIds,
  })
  fail(error)
  return data as string
}

export async function addFilers(cycleId: string, profileIds: string[]): Promise<number> {
  const { data, error } = await supabase.rpc('add_disclosure_filers', {
    p_cycle_id: cycleId,
    p_profile_ids: profileIds,
  })
  fail(error)
  return data as number
}

export async function removeFiler(disclosureId: string): Promise<void> {
  const { error } = await supabase.rpc('remove_disclosure_filer', { p_disclosure_id: disclosureId })
  fail(error)
}

export async function deleteCycle(cycleId: string): Promise<void> {
  const { error } = await supabase.rpc('delete_disclosure_cycle', { p_cycle_id: cycleId })
  fail(error)
}

export async function saveDraft(id: string, hasConflicts: boolean | null, answers: Record<string, string>) {
  const { error } = await supabase.rpc('save_disclosure_draft', {
    p_disclosure_id: id,
    p_has_conflicts: hasConflicts,
    p_answers: answers,
  })
  fail(error)
}

export async function signDisclosure(
  id: string,
  hasConflicts: boolean,
  answers: Record<string, string>,
  signedName: string,
  signature: string
) {
  const { error } = await supabase.rpc('sign_disclosure', {
    p_disclosure_id: id,
    p_has_conflicts: hasConflicts,
    p_answers: answers,
    p_signed_name: signedName,
    p_signature: signature,
  })
  fail(error)
}

export async function startUpdate(cycleId: string): Promise<string> {
  const { data, error } = await supabase.rpc('start_disclosure_update', { p_cycle_id: cycleId })
  fail(error)
  return data as string
}

export async function countersign(id: string, name: string, signature: string, notes: string | null) {
  const { error } = await supabase.rpc('countersign_disclosure', {
    p_disclosure_id: id,
    p_name: name,
    p_signature: signature,
    p_notes: notes,
  })
  fail(error)
}

/** Emails everyone in the cycle who hasn't signed yet. */
export async function sendReminders(cycleId: string): Promise<{ sent: number; failed: string[]; skipped: number }> {
  const { data: s } = await supabase.auth.getSession()
  const token = s.session?.access_token
  if (!token) throw new Error('Please sign in again')
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/disclosure-reminders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cycle_id: cycleId, portal_url: window.location.origin, org_name: org.shortName }),
  })
  let body: { error?: string; sent?: number; failed?: string[]; skipped?: number } = {}
  try {
    body = await res.json()
  } catch {
    /* not JSON */
  }
  if (res.status === 404) throw new Error('Reminder emails aren’t set up on this portal yet.')
  if (!res.ok) throw new Error(body.error ?? `Reminders failed (${res.status})`)
  return { sent: body.sent ?? 0, failed: body.failed ?? [], skipped: body.skipped ?? 0 }
}

// ---- Display helpers ----

export function todayYmd(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** "Aug 31, 2027" from a date-only string, without time-zone shifts. */
export function formatDay(ymdStr: string): string {
  const [y, m, d] = ymdStr.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatStamp(ts: string | null): string {
  if (!ts) return ''
  return new Date(ts).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function isSigned(s: DisclosureStatus): boolean {
  return s === 'signed' || s === 'countersigned'
}

export const STATUS_LABEL: Record<DisclosureStatus, string> = {
  not_started: 'Not started',
  draft: 'In progress',
  signed: 'Signed',
  countersigned: 'Countersigned',
}

export const STATUS_STYLE: Record<DisclosureStatus, string> = {
  not_started: 'bg-gray-100 text-gray-600',
  draft: 'bg-amber-50 text-amber-700',
  signed: 'bg-blue-50 text-blue-700',
  countersigned: 'bg-green-50 text-green-700',
}

/** Label for a tracker row; an unsigned version 2+ means a signed disclosure is on file. */
export function trackerLabel(r: Pick<DisclosureTrackerRow, 'status' | 'version'>): string {
  if (r.version > 1 && !isSigned(r.status)) return 'Signed · update in progress'
  return STATUS_LABEL[r.status]
}

export function isOutstanding(r: Pick<DisclosureTrackerRow, 'status' | 'version'>): boolean {
  return r.version === 1 && !isSigned(r.status)
}

// ---- Printable copy ----

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function para(s: string): string {
  return esc(s).replace(/\n/g, '<br>')
}

/** Opens the signed disclosure as a printable page (Save as PDF from the print dialog). */
export function printDisclosure(d: ConflictDisclosure): boolean {
  const snap = d.form_snapshot
  if (!snap) return false
  const f = snap.form
  const box = (on: boolean) =>
    `<span style="display:inline-block;width:14px;height:14px;border:1.5px solid #333;text-align:center;line-height:13px;font-size:11px;margin-right:6px">${on ? '✓' : ''}</span>`
  const answer = (k: string) => (d.answers?.[k] ?? '').trim()
  const cats = f.categories
    .map(
      (c) =>
        `<div style="margin:8px 0 0 22px"><div style="font-weight:bold">${esc(c.label)}</div>` +
        `<div style="margin-top:2px;min-height:16px;border-bottom:1px solid #ccc">${d.has_conflicts && answer(c.key) ? para(answer(c.key)) : '&nbsp;'}</div></div>`
    )
    .join('')
  const certs = f.certifications?.length
    ? `<p style="margin-top:12px"><b>Certification</b><br>${esc(f.certifications_intro ?? '')}</p>` +
      `<ol style="margin-top:4px">${f.certifications.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>`
    : ''
  const general = (f.general_questions ?? [])
    .map(
      (q) =>
        `<div style="margin-top:12px"><div style="font-weight:bold">${esc(q.label)}</div>` +
        `<div style="margin-top:2px;min-height:16px;border-bottom:1px solid #ccc">${para(answer(q.key)) || '&nbsp;'}</div></div>`
    )
    .join('')
  const qn = f.questionnaire
  const questionnaire = qn
    ? `<h2 style="font-size:13pt;margin-top:22px">${esc(qn.heading)}</h2><p style="color:#555">${para(qn.intro)}</p>` +
      (qn.note ? `<p style="color:#555;font-size:9pt">${para(qn.note)}</p>` : '') +
      qn.questions
        .map(
          (q, i) =>
            `<div style="margin-top:10px"><b>${i + 1}. ${esc(q.title)}</b> ${para(q.text)}` +
            (q.yes_no ? `<div style="margin-top:4px">ANSWER: ${box(answer(q.key) === 'yes')}YES &nbsp; ${box(answer(q.key) === 'no')}NO</div>` : '') +
            ((!q.yes_no || answer(q.key) === 'yes') && q.detail_label
              ? `<div style="margin-top:4px">${esc(q.detail_label)}</div><div style="min-height:16px;border-bottom:1px solid #ccc">${para(answer(`${q.key}_detail`)) || '&nbsp;'}</div>`
              : '') +
            (q.note ? `<div style="color:#555;font-size:9pt;margin-top:4px">${para(q.note)}</div>` : '') +
            `</div>`
        )
        .join('')
    : ''
  const definitions = f.definitions
    ? `<h2 style="font-size:13pt;margin-top:22px">${esc(f.definitions.heading)}</h2>` +
      f.definitions.items.map((t) => `<p style="font-size:9.5pt">“${esc(t.term)}” ${para(t.text)}</p>`).join('') +
      (f.definitions.note ? `<p style="font-size:9.5pt">☒ ${esc(f.definitions.note)}</p>` : '')
    : ''
  const caption = (f.position_label && answer('position')) || f.filer_label || 'Disclosing party'
  const sigBlock = (title: string, img: string | null, name: string | null, when: string | null, above = '') =>
    `<td style="width:50%;vertical-align:bottom;padding:12px 16px 0 0">` +
    (above ? `<div style="font-size:10pt;margin-bottom:2px">${esc(above)}</div>` : '') +
    (img ? `<img src="${img}" alt="" style="height:60px;max-width:100%">` : '<div style="height:60px"></div>') +
    `<div style="border-top:1px solid #333;padding-top:4px"><b>${esc(name ?? '')}</b><br>${esc(title)}` +
    (when ? `<br><span style="color:#555">Signed ${esc(formatStamp(when))}</span>` : '') +
    `</div></td>`
  const html =
    `<div style="text-align:center;margin-bottom:12px">` +
    `<img src="${esc(new URL(org.logoPath, window.location.origin).href)}" alt="" style="height:52px"><br>` +
    `<h1 style="margin:8px 0 2px">${esc(f.heading)}</h1><div>${esc(f.subheading)}</div>` +
    (f.part_label ? `<div style="font-weight:bold;margin-top:6px">${esc(f.part_label)}</div>` : '') +
    `<div style="color:#555;font-size:10pt;margin-top:4px">${esc(snap.title)}${d.version > 1 ? ` · Update (version ${d.version})` : ''}</div></div>` +
    `<p><b>Name:</b> ${esc(d.filer_name)}</p>` +
    (f.position_label ? `<p><b>${esc(f.position_label)}:</b> ${esc(answer('position'))}</p>` : '') +
    `<p style="color:#555">${para(f.instructions)}</p>` +
    certs +
    (f.disclosure_heading ? `<p style="margin-top:12px"><b>${esc(f.disclosure_heading)}</b></p>` : '') +
    (f.disclosure_intro ? `<p>${para(f.disclosure_intro)}</p>` : '') +
    `<p>${box(d.has_conflicts === false)}${f.plain_choices ? '' : '<b>A.</b> '}${para(f.item_a)}` +
    (f.item_a_initials
      ? ` <span style="white-space:nowrap">Initials: <span style="display:inline-block;min-width:40px;border-bottom:1px solid #333;text-align:center;font-weight:bold">${
          d.has_conflicts === false ? esc(answer('initials').toUpperCase()) || '&nbsp;' : '&nbsp;'
        }</span></span>`
      : '') +
    `</p>` +
    `<p style="margin-top:12px">${box(d.has_conflicts === true)}${f.plain_choices ? '' : '<b>B.</b> '}${para(f.item_b_intro)}</p>${cats}` +
    general +
    (f.occupation_label
      ? `<p style="margin-top:14px"><b>C.</b> ${esc(f.occupation_label)} ${esc(answer('occupation')) || '&nbsp;'}</p>`
      : '') +
    questionnaire +
    definitions +
    `<p style="margin-top:14px">${para(f.attestation)}</p>` +
    (snap.policy_url ? `<p style="color:#555;font-size:10pt">Policy: ${esc(snap.policy_url)}</p>` : '') +
    `<table style="width:100%;border-collapse:collapse;margin-top:10px"><tr>` +
    sigBlock(caption, d.signature, d.signed_name, d.signed_at) +
    sigBlock(
      d.countersign_title ?? f.countersign_label,
      d.countersign_signature,
      d.countersign_name,
      d.countersigned_at,
      f.countersign_org ?? ''
    ) +
    `</tr></table>` +
    (d.review_notes ? `<p style="margin-top:14px"><b>Review notes:</b> ${para(d.review_notes)}</p>` : '') +
    `<p style="margin-top:18px;color:#777;font-size:9pt">Signed electronically in the ${esc(org.shortName)} Board Portal. Record ID ${esc(d.id)}.</p>`
  return openPrintWindow(`${d.filer_name} – ${snap.title}`, html)
}
