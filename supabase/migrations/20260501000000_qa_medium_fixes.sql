-- QA follow-up fixes (medium/low findings).
--
-- 1. Member delete: five "NOT NULL ... ON DELETE SET NULL" columns made
--    deleting any member who had created a meeting, action item, document,
--    conversation or message fail. Make them nullable (same fix as
--    meeting_minutes.drafted_by in 20260429000000).
-- 2. Announcements: add the missing DELETE policy (author or officer).
-- 3. Minute-taker: the designated minute-taker can start the minutes, and the
--    first drafter is made minute-taker server-side so a committee chair who
--    starts the minutes can't lock themselves out.
-- 4. Agenda presenters / minutes-for-review links: anyone who can manage the
--    meeting (officer/admin or the meeting's creator) can write them.
-- 5. Meeting materials: document references attached to a meeting inherit
--    that meeting's visibility (restricted-committee meetings stay private).

-- ---------------------------------------------------------------------------
-- 1. Nullable creator columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.meetings            ALTER COLUMN created_by  DROP NOT NULL;
ALTER TABLE public.action_items        ALTER COLUMN created_by  DROP NOT NULL;
ALTER TABLE public.document_references ALTER COLUMN uploaded_by DROP NOT NULL;
ALTER TABLE public.conversations       ALTER COLUMN created_by  DROP NOT NULL;
ALTER TABLE public.messages            ALTER COLUMN sender_id   DROP NOT NULL;

-- agenda_item_presenters.profile_id is ON DELETE SET NULL, but the
-- presenter_one_of check requires a profile OR a guest name, so deleting a
-- member who presented anywhere failed. Keep their name on past agendas by
-- turning them into a named (guest) presenter just before the profile goes.
CREATE OR REPLACE FUNCTION public.preserve_presenter_names_on_profile_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.agenda_item_presenters
  SET profile_id = NULL,
      guest_name = COALESCE(NULLIF(trim(OLD.full_name), ''), OLD.email, 'Former member')
  WHERE profile_id = OLD.id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_preserve_presenters ON public.profiles;
CREATE TRIGGER trg_profiles_preserve_presenters
  BEFORE DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.preserve_presenter_names_on_profile_delete();

-- ---------------------------------------------------------------------------
-- 2. Announcements DELETE
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authors and officers can delete announcements" ON public.announcements;
CREATE POLICY "Authors and officers can delete announcements"
  ON public.announcements FOR DELETE TO authenticated
  USING (author_id = auth.uid() OR public.is_officer());

-- ---------------------------------------------------------------------------
-- 3. Minute-taker can start minutes; drafter auto-assigned as minute-taker
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Officers and committee chairs can draft minutes" ON public.meeting_minutes;
CREATE POLICY "Officers, committee chairs and minute-takers can draft minutes"
  ON public.meeting_minutes FOR INSERT TO authenticated
  WITH CHECK (
    drafted_by = auth.uid()
    AND (
      public.is_officer()
      OR EXISTS (
        SELECT 1 FROM public.committee_memberships
        WHERE profile_id = auth.uid() AND role = 'chair'
      )
      OR EXISTS (
        SELECT 1 FROM public.meetings m
        WHERE m.id = meeting_id AND m.minute_taker_id = auth.uid()
      )
    )
  );

CREATE OR REPLACE FUNCTION public.assign_minute_taker_on_draft()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.drafted_by IS NOT NULL THEN
    UPDATE public.meetings
    SET minute_taker_id = NEW.drafted_by
    WHERE id = NEW.meeting_id AND minute_taker_id IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_meeting_minutes_assign_taker ON public.meeting_minutes;
CREATE TRIGGER trg_meeting_minutes_assign_taker
  AFTER INSERT ON public.meeting_minutes
  FOR EACH ROW EXECUTE FUNCTION public.assign_minute_taker_on_draft();

-- ---------------------------------------------------------------------------
-- 4. Presenters and minutes-for-review follow meeting management rights
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "officers can insert agenda presenters" ON public.agenda_item_presenters;
DROP POLICY IF EXISTS "officers can update agenda presenters" ON public.agenda_item_presenters;
DROP POLICY IF EXISTS "officers can delete agenda presenters" ON public.agenda_item_presenters;
DROP POLICY IF EXISTS "members can read agenda presenters" ON public.agenda_item_presenters;

CREATE POLICY "meeting managers can insert agenda presenters"
  ON public.agenda_item_presenters FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_agenda_item(agenda_item_id));
CREATE POLICY "meeting managers can update agenda presenters"
  ON public.agenda_item_presenters FOR UPDATE TO authenticated
  USING (public.can_manage_agenda_item(agenda_item_id))
  WITH CHECK (public.can_manage_agenda_item(agenda_item_id));
CREATE POLICY "meeting managers can delete agenda presenters"
  ON public.agenda_item_presenters FOR DELETE TO authenticated
  USING (public.can_manage_agenda_item(agenda_item_id));
-- Read: same visibility as the meeting (was a hard-coded role list incl. staff)
CREATE POLICY "members can read agenda presenters"
  ON public.agenda_item_presenters FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.agenda_items ai
      JOIN public.meetings m ON m.id = ai.meeting_id
      WHERE ai.id = agenda_item_presenters.agenda_item_id
        AND (m.committee_id IS NULL OR public.is_committee_member(m.committee_id) OR public.is_officer())
    )
  );

DROP POLICY IF EXISTS "Officers can manage minutes-for-review links" ON public.meeting_minutes_for_review;
CREATE POLICY "Meeting managers can manage minutes-for-review links"
  ON public.meeting_minutes_for_review FOR ALL TO authenticated
  USING (public.can_manage_meeting(reviewing_meeting_id))
  WITH CHECK (public.can_manage_meeting(reviewing_meeting_id));

-- ---------------------------------------------------------------------------
-- 5. Meeting materials inherit meeting visibility
-- ---------------------------------------------------------------------------
-- Backfill: materials attached to a committee meeting get that committee.
UPDATE public.document_references d
SET committee_id = m.committee_id
FROM public.meetings m
WHERE d.meeting_id = m.id
  AND d.committee_id IS NULL
  AND m.committee_id IS NOT NULL;

DROP POLICY IF EXISTS "Document refs filtered by committee membership" ON public.document_references;
CREATE POLICY "Document refs filtered by committee membership"
  ON public.document_references FOR SELECT TO authenticated
  USING (
    uploaded_by = auth.uid()
    OR (
      -- meeting materials: visible only if the meeting itself is visible
      -- (the subquery runs under the caller's meetings RLS)
      (meeting_id IS NULL OR EXISTS (SELECT 1 FROM public.meetings m WHERE m.id = meeting_id))
      AND (committee_id IS NULL OR public.is_committee_member(committee_id) OR public.is_officer())
    )
  );
