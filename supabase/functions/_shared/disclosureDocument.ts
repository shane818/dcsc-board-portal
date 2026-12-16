// The signed conflict-of-interest disclosure as an HTML document.
//
// Shared by the portal (Print / Save as PDF) and the disclosure-followup Edge
// Function (the PDF saved to Google Drive), so both copies read the same.
// Keep this file free of imports: it runs in the browser and in Deno.

export interface DisclosureDocForm {
  heading: string
  subheading: string
  instructions: string
  item_a: string
  item_a_initials?: boolean
  item_b_intro: string
  categories: { key: string; label: string }[]
  occupation_label?: string | null
  attestation: string
  filer_label?: string
  countersign_label: string
  countersign_org?: string
  part_label?: string
  position_label?: string
  certifications_intro?: string
  certifications?: string[]
  disclosure_heading?: string
  disclosure_intro?: string
  plain_choices?: boolean
  general_questions?: { key: string; label: string }[]
  questionnaire?: {
    heading: string
    intro: string
    note?: string
    questions: { key: string; title: string; text: string; yes_no?: boolean; detail_label?: string; note?: string }[]
  } | null
  definitions?: { heading: string; items: { term: string; text: string }[]; note?: string } | null
}

export interface DisclosureDocRecord {
  id: string
  filer_name: string
  version: number
  has_conflicts: boolean | null
  answers: Record<string, string> | null
  form_snapshot: { title: string; policy_url: string | null; form: DisclosureDocForm } | null
  signed_name: string | null
  signature: string | null
  signed_at: string | null
  countersign_name: string | null
  countersign_title: string | null
  countersign_signature: string | null
  countersigned_at: string | null
  review_notes: string | null
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function para(s: string): string {
  return escapeHtml(s).replace(/\n/g, '<br>')
}

/** "Dec 16, 2026, 4:05 PM ET": always Eastern time, wherever it is rendered. */
export function formatSignedStamp(ts: string): string {
  return (
    new Date(ts).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/New_York',
    }) + ' ET'
  )
}

/**
 * The body of the signed disclosure (no <html> wrapper). Returns null when the
 * record has no signed snapshot.
 */
export function disclosureDocumentHtml(
  d: DisclosureDocRecord,
  opts: { logoUrl: string | null; portalName: string },
): string | null {
  const snap = d.form_snapshot
  if (!snap) return null
  const f = snap.form
  const box = (on: boolean) =>
    `<span style="display:inline-block;width:14px;height:14px;border:1.5px solid #333;text-align:center;line-height:13px;font-size:11px;margin-right:6px">${on ? '✓' : ''}</span>`
  const answer = (k: string) => (d.answers?.[k] ?? '').trim()
  const cats = f.categories
    .map(
      (c) =>
        `<div style="margin:8px 0 0 22px"><div style="font-weight:bold">${escapeHtml(c.label)}</div>` +
        `<div style="margin-top:2px;min-height:16px;border-bottom:1px solid #ccc">${d.has_conflicts && answer(c.key) ? para(answer(c.key)) : '&nbsp;'}</div></div>`,
    )
    .join('')
  const certs = f.certifications?.length
    ? `<p style="margin-top:12px"><b>Certification</b><br>${escapeHtml(f.certifications_intro ?? '')}</p>` +
      `<ol style="margin-top:4px">${f.certifications.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ol>`
    : ''
  const general = (f.general_questions ?? [])
    .map(
      (q) =>
        `<div style="margin-top:12px"><div style="font-weight:bold">${escapeHtml(q.label)}</div>` +
        `<div style="margin-top:2px;min-height:16px;border-bottom:1px solid #ccc">${para(answer(q.key)) || '&nbsp;'}</div></div>`,
    )
    .join('')
  const qn = f.questionnaire
  const questionnaire = qn
    ? `<h2 style="font-size:13pt;margin-top:22px">${escapeHtml(qn.heading)}</h2><p style="color:#555">${para(qn.intro)}</p>` +
      (qn.note ? `<p style="color:#555;font-size:9pt">${para(qn.note)}</p>` : '') +
      qn.questions
        .map(
          (q, i) =>
            `<div style="margin-top:10px"><b>${i + 1}. ${escapeHtml(q.title)}</b> ${para(q.text)}` +
            (q.yes_no ? `<div style="margin-top:4px">ANSWER: ${box(answer(q.key) === 'yes')}YES &nbsp; ${box(answer(q.key) === 'no')}NO</div>` : '') +
            ((!q.yes_no || answer(q.key) === 'yes') && q.detail_label
              ? `<div style="margin-top:4px">${escapeHtml(q.detail_label)}</div><div style="min-height:16px;border-bottom:1px solid #ccc">${para(answer(`${q.key}_detail`)) || '&nbsp;'}</div>`
              : '') +
            (q.note ? `<div style="color:#555;font-size:9pt;margin-top:4px">${para(q.note)}</div>` : '') +
            `</div>`,
        )
        .join('')
    : ''
  const definitions = f.definitions
    ? `<h2 style="font-size:13pt;margin-top:22px">${escapeHtml(f.definitions.heading)}</h2>` +
      f.definitions.items.map((t) => `<p style="font-size:9.5pt">“${escapeHtml(t.term)}” ${para(t.text)}</p>`).join('') +
      (f.definitions.note ? `<p style="font-size:9.5pt">☒ ${escapeHtml(f.definitions.note)}</p>` : '')
    : ''
  const caption = (f.position_label && answer('position')) || f.filer_label || 'Disclosing party'
  const sigBlock = (title: string, img: string | null, name: string | null, when: string | null, above = '') =>
    `<td style="width:50%;vertical-align:bottom;padding:12px 16px 0 0">` +
    (above ? `<div style="font-size:10pt;margin-bottom:2px">${escapeHtml(above)}</div>` : '') +
    // Only our own drawn signatures (PNG data URLs) are embedded
    (img && img.startsWith('data:image/png;base64,')
      ? `<img src="${img}" alt="" height="60" style="height:60px;max-width:100%">`
      : '<div style="height:60px"></div>') +
    `<div style="border-top:1px solid #333;padding-top:4px"><b>${escapeHtml(name ?? '')}</b><br>${escapeHtml(title)}` +
    (when ? `<br><span style="color:#555">Signed ${escapeHtml(formatSignedStamp(when))}</span>` : '') +
    `</div></td>`
  return (
    `<div style="text-align:center;margin-bottom:12px">` +
    (opts.logoUrl ? `<img src="${escapeHtml(opts.logoUrl)}" alt="" height="52" style="height:52px"><br>` : '') +
    `<h1 style="margin:8px 0 2px">${escapeHtml(f.heading)}</h1><div>${escapeHtml(f.subheading)}</div>` +
    (f.part_label ? `<div style="font-weight:bold;margin-top:6px">${escapeHtml(f.part_label)}</div>` : '') +
    `<div style="color:#555;font-size:10pt;margin-top:4px">${escapeHtml(snap.title)}${d.version > 1 ? ` · Update (version ${d.version})` : ''}</div></div>` +
    `<p><b>Name:</b> ${escapeHtml(d.filer_name)}</p>` +
    (f.position_label ? `<p><b>${escapeHtml(f.position_label)}:</b> ${escapeHtml(answer('position'))}</p>` : '') +
    `<p style="color:#555">${para(f.instructions)}</p>` +
    certs +
    (f.disclosure_heading ? `<p style="margin-top:12px"><b>${escapeHtml(f.disclosure_heading)}</b></p>` : '') +
    (f.disclosure_intro ? `<p>${para(f.disclosure_intro)}</p>` : '') +
    `<p>${box(d.has_conflicts === false)}${f.plain_choices ? '' : '<b>A.</b> '}${para(f.item_a)}` +
    (f.item_a_initials
      ? ` <span style="white-space:nowrap">Initials: <span style="display:inline-block;min-width:40px;border-bottom:1px solid #333;text-align:center;font-weight:bold">${
          d.has_conflicts === false ? escapeHtml(answer('initials').toUpperCase()) || '&nbsp;' : '&nbsp;'
        }</span></span>`
      : '') +
    `</p>` +
    `<p style="margin-top:12px">${box(d.has_conflicts === true)}${f.plain_choices ? '' : '<b>B.</b> '}${para(f.item_b_intro)}</p>${cats}` +
    general +
    (f.occupation_label
      ? `<p style="margin-top:14px"><b>C.</b> ${escapeHtml(f.occupation_label)} ${escapeHtml(answer('occupation')) || '&nbsp;'}</p>`
      : '') +
    questionnaire +
    definitions +
    `<p style="margin-top:14px">${para(f.attestation)}</p>` +
    (snap.policy_url ? `<p style="color:#555;font-size:10pt">Policy: ${escapeHtml(snap.policy_url)}</p>` : '') +
    `<table style="width:100%;border-collapse:collapse;margin-top:10px"><tr>` +
    sigBlock(caption, d.signature, d.signed_name, d.signed_at) +
    sigBlock(d.countersign_title ?? f.countersign_label, d.countersign_signature, d.countersign_name, d.countersigned_at, f.countersign_org ?? '') +
    `</tr></table>` +
    (d.review_notes ? `<p style="margin-top:14px"><b>Review notes:</b> ${para(d.review_notes)}</p>` : '') +
    `<p style="margin-top:18px;color:#777;font-size:9pt">Signed electronically in the ${escapeHtml(opts.portalName)} Board Portal. Record ID ${escapeHtml(d.id)}.</p>`
  )
}
