import type { DisclosureFormDef } from '../types/database'
import { org } from '../config/org'

/**
 * Disclosure form templates. When an officer opens a cycle, the chosen
 * template is filled in with the organization's legal name and stored on the
 * cycle, and each signed disclosure keeps a copy of the exact wording signed.
 * Edit a template only for future cycles; past records are unaffected.
 */
export interface DisclosureTemplate {
  key: string
  name: string
  description: string
  defaultEntityName: string
  build: (entity: string) => DisclosureFormDef
}

// Wording follows "Annual Conflict of Interest & Disclosure Statement.docx"
// (DC Soccer Club board governance files) word for word.
const dcsc: DisclosureTemplate = {
  key: 'dcsc_v2',
  name: 'DC Soccer Club form',
  description: 'The Stoddert Soccer League, Inc. annual statement (Items A, B and C).',
  defaultEntityName: 'Stoddert Soccer League, Inc.',
  build: (entity) => ({
    key: 'dcsc_v2',
    heading: 'Annual Conflict-of-Interest Disclosure Statement',
    subheading: `${entity} [DBA DC Soccer Club]`,
    instructions: 'Please initial in the space at the end of Item A or complete Item B, whichever is appropriate.',
    item_a: `I am not aware of any relationship or interest or situation involving my family or myself which might result in, or give the appearance of being, a conflict of interest between such family member or me on one hand and ${entity} on the other.`,
    item_a_initials: true,
    item_b_intro: `The following are relationships, interests or situations involving me or a member of my family that I consider might result in or appear to be an actual, apparent or potential conflict of interest between such family members or myself on one hand and ${entity} on the other.`,
    categories: [
      { key: 'for_profit', label: 'For-profit corporate directorships, positions and employment with:' },
      { key: 'nonprofit', label: 'Nonprofit trusteeships or positions:' },
      { key: 'memberships', label: 'Memberships in the following organizations:' },
      {
        key: 'contracts',
        label: 'Contracts, grants, business activities and investments with or in the following organizations:',
      },
      { key: 'other', label: 'Other relationships and activities:' },
    ],
    occupation_label: 'My primary business or occupation at this time is:',
    attestation: `I have read and understand ${entity}’s Conflict of Interest Policy and agree to be bound by it. I will promptly inform the Executive Director, Board Chair or such other member of the Board of ${entity} designated in the Conflicts of Interest Policy of any material change that develops in the information contained in the foregoing statement.`,
    filer_label: 'Board Member',
    countersign_label: 'Executive Director',
    countersign_org: entity,
  }),
}

const generic: DisclosureTemplate = {
  key: 'generic_v1',
  name: 'Standard nonprofit form',
  description: 'A general annual conflict-of-interest statement, for use until an organization adds its own.',
  defaultEntityName: '',
  build: (entity) => ({
    key: 'generic_v1',
    heading: 'Annual Conflict of Interest Disclosure Statement',
    subheading: entity,
    instructions:
      'Each director and the Executive Director completes this statement every year. Complete Item A or Item B, whichever applies, and Item C. "Family" means your spouse or domestic partner, parents, siblings, children and grandchildren, and their spouses.',
    item_a: `Neither I nor any member of my family has any interest, relationship or situation that results in, or could appear to result in, a conflict of interest with ${entity}.`,
    item_b_intro: `The following interests, relationships or situations involving me or a member of my family might result in, or appear to result in, an actual, potential or apparent conflict of interest with ${entity}.`,
    categories: [
      {
        key: 'for_profit',
        label: `Employment, officer or director positions with for-profit companies that do business, or seek to do business, with ${entity}:`,
      },
      {
        key: 'nonprofit',
        label: `Board, trustee or staff positions with other nonprofit organizations, especially ones with a similar mission or that fund or are funded by ${entity}:`,
      },
      {
        key: 'financial',
        label: `Ownership, investments or other financial interests in any organization that has a transaction or arrangement with ${entity}:`,
      },
      {
        key: 'transactions',
        label: `Contracts, grants, sales, leases or other business dealings between ${entity} and me, a family member, or a business either of us is connected with:`,
      },
      {
        key: 'relationships',
        label: `Family or business relationships with any other director, officer or key employee of ${entity}:`,
      },
      {
        key: 'gifts',
        label: `Gifts, loans or favors worth more than $100 received from anyone doing business with ${entity}:`,
      },
      { key: 'other', label: 'Other relationships and activities:' },
    ],
    occupation_label: 'My primary business or occupation at this time is:',
    attestation: `I have read and understand the Conflict of Interest Policy of ${entity} and agree to comply with it. I will promptly inform the Executive Director or Board Chair of any material change to the information in this statement.`,
    countersign_label: 'Executive Director',
  }),
}

// Wording follows "DC SCORES Board Conflict of Interest Acknowledgment Form.pdf"
// (DC SCORES shared drive, COI Acknowledgment - Blank Form). Only obvious typos
// are fixed, and references to the paper ("in bold", "the appendix attached",
// the mailing address placeholder) are adapted to the portal.
const dcscores: DisclosureTemplate = {
  key: 'dcscores_v1',
  name: 'DC SCORES form',
  description: 'The DC SCORES disclosure form: Part I (conflicts of interest), Part II (annual independence questionnaire) and Part III (definitions).',
  defaultEntityName: 'DC SCORES',
  build: (entity) => ({
    key: 'dcscores_v1',
    heading: 'Disclosure Form',
    subheading: `${entity} (“Organization”)`,
    part_label: 'Part I – Conflicts of Interest',
    instructions: 'Terms such as Family Members, Key Employee and Related Organization are defined in Part III at the end of this form.',
    position_label: 'Position (e.g., employee/volunteer/director)',
    certifications_intro: 'By signing this form below, I certify that:',
    certifications: [
      `I have received a copy of ${entity}’ conflicts of interest policy;`,
      'I have read and understand the policy;',
      'I agree to comply with the policy;',
      'I agree to report promptly any changes in the information reported on this form, or any new information relevant to a conflict of interest; and',
      `I understand that ${entity} is charitable and in order to maintain its federal tax exemption it must engage primarily in activities that accomplish one or more of its exempt purposes and not engage in activities and transactions that provide impermissible benefits to individuals or entities.`,
    ],
    disclosure_heading: 'Conflict of Interest Disclosure',
    disclosure_intro: `Please certify below that you either have nothing to report under ${entity}’ conflicts of interest policy, or describe below anything you believe could give rise to an actual or possible conflict of interest under the policy:`,
    plain_choices: true,
    item_a: 'I have nothing to report.',
    item_b_intro: 'I have the following matters to report.',
    categories: [
      {
        key: 'conflicts',
        label: 'Please specify below any conflicts of interest that are apparent to you, including those beyond the ambit of your answer to the other questions in this questionnaire.',
      },
    ],
    general_questions: [
      {
        key: 'affiliations',
        label: 'For the purposes of determining possible future conflicts of interest, please specify other nonprofit and for-profit boards on which you and/or your spouse sit, any for-profit businesses for which you or a family member is an officer, a director, or a majority shareholder, and the name of your employer and any businesses you or a family member own.',
      },
    ],
    occupation_label: null,
    questionnaire: {
      heading: 'Part II – Annual Independence Questionnaire',
      intro: `As you may be aware, the IRS Form 990’s section on governance asks questions related to your independence. In order to assist us in completing the Form 990, we ask that you please complete the following questionnaire. We recognize that many of the questions below are technical and that they may overlap with information provided in response to the Conflicts of Interest Questionnaire. Please contact ${entity}’ Board Secretary if you are uncertain about any question or your response to such question and please answer every question (cross-references to prior responses are acceptable where appropriate).`,
      note: 'Note: A member of the governing body is not considered to lack independence merely because of the following circumstances: i) The member is a donor to the Organization, regardless of the amount of the contribution; ii) The member has taken a bona fide vow of poverty and either: (a) receives compensation as an agent of a religious order or a section 501(d) religious or apostolic organization, but only under circumstances in which the member does not receive taxable income or (b) belongs to a religious order that receives sponsorship or payments from the organization that do not constitute taxable income to the member; or iii) The member receives financial benefits from the Organization solely in the capacity of being a member of the charitable or other class served by the organization in the exercise of its exempt function, so long as the financial benefits comply with the organization’s terms of membership.',
      questions: [
        {
          key: 'q1',
          title: `Payments by ${entity} (the “Organization”).`,
          text: `Have you been compensated as an officer or employee of ${entity} since the beginning of ${entity}’ most recently completed tax year?`,
          yes_no: true,
          detail_label: 'If you answered “Yes,” please describe such compensation:',
        },
        {
          key: 'q2',
          title: 'Payments by a Related Organization.',
          text: `Have you been compensated as an officer or employee of a Related Organization since the beginning of ${entity}’ most recently completed tax year?`,
          yes_no: true,
          detail_label: 'If you answered “Yes,” please describe such compensation:',
        },
        {
          key: 'q3',
          title: 'Payments to Independent Contractors.',
          text: `Have you received total compensation or other payments exceeding $10,000 from ${entity} or from a Related Organization as an independent contractor, other than reimbursement of expenses under an accountable plan or reasonable compensation for services provided in the capacity as a member of the governing body, since the beginning of ${entity}’ most recently completed tax year?`,
          yes_no: true,
          detail_label: 'If you answered “Yes,” please describe such compensation:',
        },
        {
          key: 'q4',
          title: 'Transactions with the Organization.',
          text: `Have you, or any of your family members, been involved in a transaction with ${entity} in one of the following threshold amounts (whether directly or indirectly through affiliation with another organization) since the beginning of ${entity}’ most recently completed tax year?\ni) Greater than $100,000 in the aggregate;\n-OR-\nii) A single transaction in which the amount involved exceeded the greater of $10,000 or 1% of ${entity}’ total revenue for the year.`,
          yes_no: true,
          detail_label: 'If you answered “Yes,” please describe such transaction(s):',
        },
        {
          key: 'q5',
          title: 'Family Relationship.',
          text: `Have any of your family members been employed as an officer, director, trustee or key employee of ${entity} since the beginning of ${entity}’ most recently completed tax year?`,
          yes_no: true,
          detail_label: 'If you answered “Yes,” please describe such family members’ employment:',
        },
        {
          key: 'q6',
          title: 'Employment Business Relationship.',
          text: `Have you, or any family member, been employed since the beginning of ${entity}’ most recently completed tax year by either a sole proprietorship or an organization, other than ${entity}, with which an officer, director, trustee, or key employee of ${entity} is associated?`,
          yes_no: true,
          detail_label: 'If you answered “Yes,” please describe such business relationship:',
        },
        {
          key: 'q7',
          title: 'Transaction Business Relationship.',
          text: `Have you, or any family member, directly or indirectly, made one or more contracts of sale, lease, license, loan, performance of services or other transaction involving transfers of cash or property valued in excess of $10,000 in the aggregate with an officer, director, trustee or key employee of ${entity} since the beginning of the ${entity}’ most recently completed tax year?`,
          yes_no: true,
          detail_label: 'If you answered “Yes,” please describe such business relationship:',
          note: 'For the purpose of question 7, “indirectly” means a transaction with an organization with which either you or the officer, director, trustee or key employee is associated as a trustee, director, officer, key employee or greater-than-35% owner.',
        },
        {
          key: 'q8',
          title: 'Investment Business Relationship.',
          text: `Have you, or any family member, been a greater-than-10% owner in the same business or investment entity as any officer, director, trustee or key employee of ${entity} since the beginning of ${entity}’ most recently completed tax year?`,
          yes_no: true,
          detail_label: 'If you answered “Yes,” please describe such business relationship:',
          note: 'Ownership is measured by stock ownership – either voting power or value – of a corporation, profits or capital interest in a partnership or limited liability company, membership interest in a nonprofit organization or beneficial interest in a trust. Note that ownership includes indirect ownership, for example, ownership in an entity that has ownership in the entity in question. There may be ownership through multiple tiers of entities.',
        },
        {
          key: 'q9',
          title: 'Other Relationships.',
          text: `Are there any other transactions or relationships that are not addressed elsewhere in this questionnaire, involving you or any family member, that could affect your ability to exercise independent judgment in making decisions as a member of the ${entity}’ governing body?`,
          yes_no: false,
          detail_label: 'Describe any such transactions or relationships (leave blank if none):',
        },
      ],
    },
    definitions: {
      heading: 'Part III – Definitions',
      items: [
        {
          term: 'Accountable Plan',
          text: 'means a reimbursement or other expense allowance for business expenses incurred by the employee in connection with the performance of services as an employee which can be substantiated as bona fide expenses related to the employer’s business and which requires the employee to return any moneys paid by the employer which are in excess of the expenses substantiated.',
        },
        {
          term: 'Compensation',
          text: '(or being “compensated”) means all forms of cash and noncash payments or benefits provided in exchange for services, including salary and wages, bonuses, severance payments, deferred payments, retirement benefits, fringe benefits and other financial arrangements or transactions such as personal vehicles, meals, housing, personal and family educational benefits, below-market loans, payment of personal or family travel, entertainment and personal use of the organization’s property.',
        },
        {
          term: 'Control',
          text: 'means:\n(i) In the case of nonprofit organizations:\n(a) In the case of a parent/subsidiary relationship: (1) the power to remove and replace a majority of the organization’s or other organization’s directors or trustees or (2) management or board overlap where a majority of the subsidiary organization’s directors or trustees are trustees, directors, officers, employees or agents of the parent organization.\n(b) In the case of a brother/sister relationship: the same persons constitute a majority of the members of the governing body of both organizations.\n(ii) In the case of stock corporations and other organizations with owners or persons having beneficial interests, whether such organization is taxable or tax-exempt: (1) ownership of more than 50% of the stock (by voting power or value) of a corporation; (2) ownership of more than 50% of the profits or capital interests in a partnership; (3) ownership of more than 50% of the profits or capital interest in a limited liability company treated as a partnership for federal income tax purposes, regardless of the designation under state law of the ownership interests as stock, membership interests, or otherwise; (4) being a managing partner or managing member in a partnership or limited liability company which has three or fewer managing partners or managing members (regardless of which partner or member has the most actual control); (5) being a general partner in a limited partnership which has three or fewer general partners (regardless of which partner has the most actual control); (6) being the sole member of a disregarded entity (an entity that is wholly owned by the organization that is not a separate entity for Federal tax purposes) or (7) ownership of more than 50% of the beneficial interest in a trust.',
        },
        {
          term: 'Director',
          text: 'means a member of the organization’s governing body, but only if the member has any voting rights. A member of an advisory board that does not exercise any governance authority over the organization is not considered a director or a trustee.',
        },
        {
          term: 'Family Members',
          text: 'means the family of an individual which only includes his or her spouse, grandparents, great-grandparents, brothers and sisters (whether whole or half-blood), children (whether natural or adopted), grandchildren, great-grandchildren and spouses of grandparents, great-grandparents, brothers, sisters, children, grandchildren and great-grandchildren and any person residing in the same household as the individual.',
        },
        {
          term: 'Independent Contractor',
          text: `means a person who provides services to ${entity} but who is not treated as an employee.`,
        },
        {
          term: 'Key Employee',
          text: `means an employee of ${entity}, other than an officer, director or trustee, who meets all three of the following tests:\n(i) Receives reportable compensation from ${entity} and all Related Organizations in excess of $150,000 for the calendar year ending with or within ${entity}’ tax year.\n(ii) (a) has responsibilities, powers or influence over ${entity} as a whole similar to those of officers, directors or trustees; (b) manages a discrete segment or activity of ${entity} that represents 10% or more of the activities, assets, income or expenses of ${entity}, as compared to ${entity} as a whole; or (c) has or shares authority to control or determine 10% or more of ${entity}’ capital expenditures, operating budget or compensation for employees.\n(iii) Is one of the 20 employees (which satisfy (i) and (ii) above) with the highest reportable compensation from ${entity}’ and Related Organizations for the calendar year ending with or within ${entity}’ most recent tax year.`,
        },
        {
          term: 'Officer',
          text: `means a person elected or appointed to manage ${entity}’ daily operations, such as president, vice-president, secretary or treasurer, as determined by the organizational documents and state law. For purposes of this questionnaire, an officer includes any top management official and top financial official.`,
        },
        {
          term: 'Related Organization',
          text: `means any organization over which ${entity} has Control.`,
        },
      ],
      note: 'The Organization has no Related Organizations.',
    },
    attestation: `I hereby certify that the information set forth above is true and complete to the best of my knowledge.\n\nBy signing below, I affirm that my answers to the foregoing questions are true and accurate to the best of my knowledge. I understand that the Organization will rely on my answers in completing its Form 990.\n\nI will promptly advise ${entity} if, after the date hereof, I become aware of any information that would change my responses to this questionnaire.`,
    countersign_label: 'Executive Director',
  }),
}

/** The forms a portal may use. Each organization's own form stays on its own
 *  portal: DCSC gets the DC Soccer Club form, DC SCORES gets the DC SCORES
 *  form, and any other portal gets the standard form. */
export function templatesFor(orgShortName: string): DisclosureTemplate[] {
  const s = orgShortName.trim().toUpperCase()
  if (s === 'DCSC') return [dcsc]
  if (s === 'DC SCORES') return [dcscores]
  return [generic]
}

// ---- Answers: what a form requires, and what gets submitted ----

type DraftLike = { has_conflicts: boolean | null; answers: Record<string, string> }

const filled = (s: string | undefined) => !!(s ?? '').trim()

/** The first problem that stops this draft being signed, or null. */
export function validateDraft(form: DisclosureFormDef, draft: DraftLike): string | null {
  const a = draft.answers
  if (form.position_label && !filled(a.position)) return 'Fill in your position.'
  if (draft.has_conflicts === null)
    return form.plain_choices
      ? `Choose “${form.item_a}” or “${form.item_b_intro}”`
      : 'Choose Item A or Item B.'
  if (draft.has_conflicts && !form.categories.some((c) => filled(a[c.key])))
    return form.plain_choices
      ? 'You chose to report matters, so describe at least one.'
      : 'You chose Item B, so describe at least one relationship or interest.'
  if (draft.has_conflicts === false && form.item_a_initials && !filled(a.initials))
    return 'Initial Item A to confirm you have nothing to disclose.'
  for (const q of form.general_questions ?? []) if (!filled(a[q.key])) return 'Answer every question in Part I (write “None” if nothing applies).'
  if (form.occupation_label && !filled(a.occupation)) return 'Fill in Item C (your primary business or occupation).'
  const qs = form.questionnaire?.questions ?? []
  for (const [i, q] of qs.entries()) {
    if (!q.yes_no) continue
    if (a[q.key] !== 'yes' && a[q.key] !== 'no') return `Answer Yes or No to Part II, question ${i + 1}.`
    if (a[q.key] === 'yes' && !filled(a[`${q.key}_detail`])) return `Describe your “Yes” answer to Part II, question ${i + 1}.`
  }
  return null
}

/** Only the answers this form asks for, trimmed of anything that no longer applies. */
export function answersToSubmit(form: DisclosureFormDef, draft: DraftLike): Record<string, string> {
  const a = draft.answers
  const out: Record<string, string> = {}
  const keep = (k: string) => {
    if (filled(a[k])) out[k] = a[k].trim()
  }
  if (form.position_label) keep('position')
  if (draft.has_conflicts) form.categories.forEach((c) => keep(c.key))
  else if (form.item_a_initials) keep('initials')
  for (const q of form.general_questions ?? []) keep(q.key)
  if (form.occupation_label) keep('occupation')
  for (const q of form.questionnaire?.questions ?? []) {
    if (q.yes_no) {
      keep(q.key)
      if (a[q.key] === 'yes') keep(`${q.key}_detail`)
    } else keep(`${q.key}_detail`)
  }
  return out
}

// ---- Fiscal year (start month set per portal in org config) ----

const FY_START_MONTH = org.fiscalYearStartMonth - 1 // 0-based

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December']

/** "August 1" */
export const fiscalYearStartText = `${MONTH_NAMES[FY_START_MONTH]} 1`

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** The calendar year in which the current fiscal year started. */
export function fiscalYearStartYear(today = new Date()): number {
  return today.getMonth() >= FY_START_MONTH ? today.getFullYear() : today.getFullYear() - 1
}

/** "FY2026–27" */
export function fiscalYearLabel(startYear: number): string {
  return `FY${startYear}–${String((startYear + 1) % 100).padStart(2, '0')}`
}

/** Suggested dates for a new cycle: opens today; due on the last day of the
 *  fiscal year's first month if we're still in it, otherwise 30 days from today. */
export function suggestedCycleDates(today = new Date()): { opensOn: string; dueOn: string; title: string } {
  const fy = fiscalYearStartYear(today)
  const firstMonthEnd = new Date(fy, FY_START_MONTH + 1, 0) // day 0 = last day of the start month
  const due = today <= firstMonthEnd ? firstMonthEnd : new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30)
  return {
    opensOn: ymd(today),
    dueOn: ymd(due),
    title: `${fiscalYearLabel(fy)} Conflict of Interest Disclosure`,
  }
}
