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

/** The forms a portal may use. Each organization's own form stays on its own
 *  portal: DCSC gets the DC Soccer Club form; any other portal gets the
 *  standard form until its real form is added here. */
export function templatesFor(orgShortName: string): DisclosureTemplate[] {
  return orgShortName.trim().toUpperCase() === 'DCSC' ? [dcsc] : [generic]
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
