// ---- Enum types matching SQL enums ----

export type BoardRole =
  | 'chair'
  | 'vice_chair'
  | 'secretary'
  | 'treasurer'
  | 'board_member'
  | 'staff'
  | 'guest'

export type OfficerRole = Extract<BoardRole, 'chair' | 'vice_chair' | 'secretary' | 'treasurer'>

export type CommitteeRole = 'chair' | 'vice_chair' | 'member' | 'ex_officio' | 'at_large' | 'other'

export type MeetingStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled'

export type AgendaItemStatus = 'pending' | 'discussed' | 'tabled' | 'approved'

export type ActionItemStatus = 'pending' | 'in_progress' | 'completed' | 'overdue'

export type ActionItemPriority = 'low' | 'medium' | 'high'

export type AnnouncementAudience = 'all_board' | 'committee' | 'executives'

export type AuditAction = 'view' | 'create' | 'update' | 'delete' | 'download' | 'login'

export type MeetingMinutesStatus = 'draft' | 'approved'

// ---- Row types ----

export interface Profile {
  id: string
  email: string
  full_name: string
  role: BoardRole
  phone: string | null
  avatar_url: string | null
  is_active: boolean
  term_start_date: string | null
  job_title: string | null
  is_standard_attendee: boolean
  invite_pending: boolean
  accepted_at: string | null
  is_admin: boolean
  created_at: string
  updated_at: string
}

export type ServiceEntryType = 'board_officer' | 'committee'

export interface ServiceHistoryEntry {
  id: string
  profile_id: string
  fiscal_year: string
  entry_type: ServiceEntryType
  board_role: BoardRole | null
  committee_id: string | null
  committee_role: CommitteeRole | null
  notes: string | null
  created_at: string
  committee?: { name: string } | null
}

export interface Committee {
  id: string
  name: string
  description: string | null
  drive_folder_id: string | null
  chair_id: string | null
  is_active: boolean
  is_restricted: boolean
  created_at: string
}

export interface CommitteeMembership {
  id: string
  profile_id: string
  committee_id: string
  role: CommitteeRole
  role_label: string | null
  joined_at: string
}

export type MeetingFormat = 'in_person' | 'virtual' | 'hybrid'

export interface Meeting {
  id: string
  committee_id: string | null
  title: string
  description: string | null
  meeting_date: string
  location: string | null
  gcal_event_id: string | null
  gcal_event_link: string | null
  status: MeetingStatus
  meeting_format: MeetingFormat | null
  adjourned_at: string | null
  minute_taker_id: string | null
  /** Scheduled end (optional); calendar invites fall back to the agenda's length. */
  ends_at: string | null
  /** Zoom / Google Meet / Teams link for virtual or hybrid meetings. */
  video_url: string | null
  created_by: string | null
  created_at: string
}

export type VoteType = 'voice' | 'roll_call'
export type VoteResult = 'carried' | 'failed' | 'tabled'
export type VoteChoice = 'yes' | 'no' | 'abstain'
export type AttendanceMode = 'in_person' | 'virtual' | 'absent'
export type AttendeeCategory = 'board_member' | 'staff' | 'guest'

export interface MeetingMinutesForReview {
  id: string
  reviewing_meeting_id: string
  minutes_id: string
  added_by: string | null
  created_at: string
}

export type VoteScope = 'board' | 'committee'

export interface AgendaItem {
  id: string
  meeting_id: string
  title: string
  description: string | null
  presenter_id: string | null
  order_position: number
  duration_minutes: number | null
  status: AgendaItemStatus
  drive_file_url: string | null
  requires_approval: boolean
  requires_committee_approval: boolean
  created_at: string
  updated_at: string
}

export interface AgendaItemPresenter {
  id: string
  agenda_item_id: string
  profile_id: string | null
  guest_name: string | null
  order_position: number
  created_at: string
}

/** A presenter resolved for display: either a member (with full_name) or a guest. */
export interface ResolvedPresenter {
  profile_id: string | null
  guest_name: string | null
  full_name: string
}

export interface AgendaItemMotion {
  id: string
  agenda_item_id: string
  motion_by: string | null
  seconded_by: string | null
  vote_type: VoteType
  yes_count: number | null
  no_count: number | null
  abstain_count: number | null
  result: VoteResult | null
  notes: string | null
  recorded_by: string | null
  vote_scope: VoteScope
  created_at: string
  updated_at: string
}

export interface AgendaItemRollCall {
  id: string
  agenda_item_id: string
  profile_id: string
  vote: VoteChoice
  vote_scope: VoteScope
}

export interface MeetingAttendee {
  id: string
  meeting_id: string
  profile_id: string | null
  attendance_mode: AttendanceMode
  attendee_category: AttendeeCategory
  guest_name: string | null
  guest_organization: string | null
  guest_title: string | null
  /** Guests only: used to add them to the calendar invite */
  guest_email: string | null
  created_at: string
  updated_at: string
}

/** A regular guest of a committee: not a portal member, but invited to its meetings. */
export interface CommitteeGuest {
  id: string
  committee_id: string
  name: string
  email: string | null
  title: string | null
  organization: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface MeetingAttendeeWithProfile extends MeetingAttendee {
  profile: { full_name: string; role: BoardRole; job_title: string | null } | null
}

export interface ActionItem {
  id: string
  meeting_id: string | null
  agenda_item_id: string | null
  title: string
  description: string | null
  assignee_id: string
  due_date: string | null
  status: ActionItemStatus
  priority: ActionItemPriority
  created_by: string | null
  source_resource_id: string | null
  created_at: string
  updated_at: string
  completed_at: string | null
}

export interface Announcement {
  id: string
  title: string
  body: string
  author_id: string
  target_audience: AnnouncementAudience
  target_committee_id: string | null
  is_pinned: boolean
  published_at: string
  expires_at: string | null
  created_at: string
}

export interface DocumentReference {
  id: string
  drive_file_id: string
  drive_folder_id: string | null
  filename: string
  mime_type: string | null
  committee_id: string | null
  meeting_id: string | null
  uploaded_by: string | null
  description: string | null
  created_at: string
}

export interface AuditLogEntry {
  id: string
  profile_id: string | null
  action: AuditAction
  resource_type: string
  resource_id: string | null
  metadata: Record<string, unknown>
  ip_address: string | null
  created_at: string
}

export interface MeetingMinutes {
  id: string
  meeting_id: string
  content: string
  status: MeetingMinutesStatus
  drive_file_id: string | null
  drive_file_url: string | null
  drafted_by: string | null
  approved_by: string | null
  approved_at: string | null
  created_at: string
  updated_at: string
}

/** Informal rich-text (HTML) notes for a meeting — one per meeting. */
export interface MeetingNotes {
  id: string
  meeting_id: string
  content_html: string
  updated_by: string | null
  created_at: string
  updated_at: string
}

// ---- Utility types ----

/** Membership with joined committee data */
export interface CommitteeMembershipWithCommittee extends CommitteeMembership {
  committee: Committee
}

/** Meeting with committee name */
export interface MeetingWithCommittee extends Meeting {
  committee: { name: string } | null
}

/** Announcement with author info */
export interface AnnouncementWithAuthor extends Announcement {
  /** null when the author has been deactivated (hidden by profiles RLS) */
  author: { full_name: string; avatar_url: string | null } | null
}

/** Meeting with committee name and creator */
export interface MeetingWithDetails extends Meeting {
  committee: { name: string } | null
  creator: { full_name: string } | null
  minute_taker: { full_name: string } | null
}

/** Action item with assignee and creator names */
export interface ActionItemWithAssignee extends ActionItem {
  /** null when unassigned, or the person has been deactivated */
  assignee: { full_name: string } | null
  creator: { full_name: string } | null
  source?: { title: string; drive_url: string | null } | null
}

/** Agenda item with presenter name and motion data */
export interface AgendaItemWithPresenter extends AgendaItem {
  /** Legacy single presenter (kept for safety; prefer `presenters`). */
  presenter: { full_name: string } | null
  /** All presenters (members + guests), ordered. */
  presenters: ResolvedPresenter[]
}

export interface AgendaItemMotionWithNames extends AgendaItemMotion {
  motion_by_profile: { full_name: string } | null
  seconded_by_profile: { full_name: string } | null
}

/** Meeting minutes with drafter and approver names */
export interface MeetingMinutesWithDrafter extends MeetingMinutes {
  drafter: { full_name: string } | null
  approver: { full_name: string } | null
}

export interface BoardResource {
  id: string
  title: string
  description: string | null
  drive_url: string | null
  category: string
  sort_order: number
  is_folder: boolean
  parent_id: string | null
  action_tag: ResourceActionTag | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export type ResourceActionTag = 'to_do' | 'to_vote' | 'to_review'

/** A seat on the board roster — the authoritative governance record,
 *  independent of login accounts. Optionally linked to a profile. */
export interface BoardRosterEntry {
  id: string
  first_name: string
  last_name: string
  joined_date: string | null
  term_expiration: string | null
  term_number: number | null
  /** Original spreadsheet code (e.g. "G&S", "F&A"); kept for reference. */
  committee: string | null
  /** Expanded canonical committees the member serves on. */
  committees: string[]
  /** Role per committee, keyed by committee name (e.g. {"Finance":"Chair"}). */
  committee_roles: Record<string, string>
  leadership: string | null
  profile_id: string | null
  sort_order: number
  is_active: boolean
  created_at: string
  updated_at: string
  /** Login-account status, populated by useBoardRoster (not a DB column). */
  account_status?: 'active' | 'pending' | 'none'
}

// ---- Google Drive types ----

/** File metadata returned from Google Drive API via the Edge Function */
export interface DriveFile {
  id: string
  name: string
  mimeType: string
  size: string
  modifiedTime: string
  webViewLink: string
  iconLink: string
  thumbnailLink?: string
}

/** File view URL returned by the Edge Function url endpoint */
export interface DriveFileUrl {
  webViewLink: string
  name: string
  mimeType: string
}

// ---- Messaging ----

export interface Conversation {
  id: string
  name: string | null
  committee_id: string | null
  auto_created: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface ConversationMember {
  id: string
  conversation_id: string
  profile_id: string
  last_read_at: string
  joined_at: string
}

export interface Message {
  id: string
  conversation_id: string
  sender_id: string | null
  body: string
  created_at: string
}

export interface ConversationWithDetails extends Conversation {
  members: (ConversationMember & {
    profile: Pick<Profile, 'id' | 'full_name' | 'avatar_url'>
  })[]
  last_message: Pick<Message, 'body' | 'created_at' | 'sender_id'> | null
  my_last_read_at?: string
}

export interface MessageReaction {
  id: string
  message_id: string
  profile_id: string
  emoji: string
  created_at: string
}

export interface ReactionGroup {
  emoji: string
  count: number
  reacted: boolean          // whether current user reacted with this emoji
  profiles: string[]        // full_name list for tooltip
}

export interface MessageWithSender extends Message {
  sender: Pick<Profile, 'id' | 'full_name' | 'avatar_url'> | null
}

// ---- Conflict-of-interest disclosures ----

export type DisclosureStatus = 'not_started' | 'draft' | 'signed' | 'countersigned'

/** The wording of a disclosure form (stored on each cycle, and copied onto each signed disclosure). */
export interface DisclosureFormDef {
  key: string
  heading: string
  subheading: string
  instructions: string
  item_a: string
  item_b_intro: string
  categories: { key: string; label: string }[]
  occupation_label: string | null
  attestation: string
  countersign_label: string
  /** Item A must be initialed (stored as answers.initials) */
  item_a_initials?: boolean
  /** Caption under the filer's signature, e.g. "Board Member" */
  filer_label?: string
  /** Line above the countersignature, e.g. the organization's legal name */
  countersign_org?: string

  // ---- Optional sections (the DC SCORES form uses these) ----
  /** Section labels, e.g. "Part I – Conflicts of Interest" */
  part_label?: string
  /** Asked of everyone at the top (answers.position) */
  position_label?: string
  /** Statements the filer certifies by signing, shown before Items A/B */
  certifications_intro?: string
  certifications?: string[]
  /** Heading over the Item A / Item B choice */
  disclosure_heading?: string
  /** Sentence under that heading, before the choices */
  disclosure_intro?: string
  /** Show Items A/B as the plain wording, without the "A. Nothing to disclose." labels */
  plain_choices?: boolean
  /** Questions everyone answers, whether Item A or B (answers[key]) */
  general_questions?: { key: string; label: string }[]
  /** Yes/no questionnaire (answers[key] = 'yes' | 'no', answers[`${key}_detail`]) */
  questionnaire?: DisclosureQuestionnaire
  /** Reference definitions shown at the end */
  definitions?: { heading: string; items: { term: string; text: string }[]; note?: string }
}

export interface DisclosureQuestion {
  key: string
  /** "Payments by DC SCORES (the “Organization”)." */
  title: string
  text: string
  /** false = an open question answered in the detail box only (optional) */
  yes_no: boolean
  detail_label?: string
  note?: string
}

export interface DisclosureQuestionnaire {
  heading: string
  intro: string
  note?: string
  questions: DisclosureQuestion[]
}

export interface DisclosureCycle {
  id: string
  title: string
  entity_name: string
  policy_url: string | null
  form: DisclosureFormDef
  opens_on: string
  due_on: string
  reviewer_ids: string[]
  /** Google Drive folder where countersigned disclosures are saved as PDFs */
  archive_folder_id?: string | null
  created_by: string | null
  created_at: string
}

export interface ConflictDisclosure {
  id: string
  cycle_id: string
  profile_id: string | null
  filer_name: string
  filer_email: string | null
  version: number
  status: DisclosureStatus
  has_conflicts: boolean | null
  answers: Record<string, string>
  prefilled_from: string | null
  form_snapshot: { title: string; entity_name: string; policy_url: string | null; form: DisclosureFormDef } | null
  signed_name: string | null
  signature: string | null
  signed_at: string | null
  countersigned_by: string | null
  countersign_name: string | null
  countersign_title: string | null
  countersign_signature: string | null
  countersigned_at: string | null
  review_notes: string | null
  reminded_at: string | null
  /** Set by the disclosure-followup function */
  archived_file_id?: string | null
  archived_file_url?: string | null
  archived_at?: string | null
  copies_sent_at?: string | null
  conflict_flagged_at?: string | null
  created_at: string
  updated_at: string
}

/** One row of disclosure_tracker(): latest version per person. */
export interface DisclosureTrackerRow {
  disclosure_id: string
  profile_id: string | null
  filer_name: string
  filer_email: string | null
  version: number
  status: DisclosureStatus
  signed_at: string | null
  countersigned_at: string | null
  countersign_name: string | null
  /** Only returned to reviewers, and only once signed. */
  has_conflicts: boolean | null
  reminded_at: string | null
}

// ---- Helpers ----

const OFFICER_ROLES: ReadonlySet<string> = new Set<string>([
  'chair',
  'vice_chair',
  'secretary',
  'treasurer',
])

export function isOfficerRole(role: BoardRole): role is OfficerRole {
  return OFFICER_ROLES.has(role)
}

/** Admin access = a board officer role (always) OR the is_admin flag (explicit grant).
 *  Staff are NOT automatically admin — they must have is_admin set. */
export function hasAdminAccess(profile: Pick<Profile, 'role' | 'is_admin'>): boolean {
  return OFFICER_ROLES.has(profile.role) || profile.is_admin === true
}
