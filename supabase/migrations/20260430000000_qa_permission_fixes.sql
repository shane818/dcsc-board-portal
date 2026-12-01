-- QA permission fixes: deactivation, minutes approval, meeting management.

-- ─── 1. Deactivation ─────────────────────────────────────────────────────────
-- The only profiles SELECT policy was "is_active = true", so once a member was
-- deactivated nobody could see them again: admins could not reactivate them and
-- the deactivated user's own profile came back empty. Admins may now read every
-- profile, and everyone may read their own row (so the app can tell a
-- deactivated user that their access has been removed).

DROP POLICY IF EXISTS "Officers can read all profiles" ON public.profiles;
CREATE POLICY "Officers can read all profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (public.is_officer());

DROP POLICY IF EXISTS "Users can read their own profile" ON public.profiles;
CREATE POLICY "Users can read their own profile"
  ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid());

-- ─── 2. Minutes approval ─────────────────────────────────────────────────────
-- Officers see "Approve" / "Revert to Draft", but the UPDATE policy only let the
-- minute-taker, Chair, or an admin touch a draft, so approval by a Vice Chair,
-- Secretary or Treasurer silently updated 0 rows. Officers may now move minutes
-- between draft and approved; editing the content of a draft stays locked to
-- can_edit_minutes() via the trigger below (policies alone can't express
-- "may change status but not content").

DROP POLICY IF EXISTS "Minutes updatable by minute-taker or officers" ON public.meeting_minutes;
CREATE POLICY "Minutes updatable by minute-taker or officers"
  ON public.meeting_minutes FOR UPDATE TO authenticated
  USING (
    (status = 'draft' AND (public.can_edit_minutes(meeting_id) OR public.is_officer()))
    OR (status = 'approved' AND public.is_officer())
  )
  WITH CHECK (
    (status = 'draft' AND (public.can_edit_minutes(meeting_id) OR public.is_officer()))
    OR (status = 'approved' AND public.is_officer())
  );

CREATE OR REPLACE FUNCTION public.enforce_minutes_draft_lock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- auth.uid() is null for service-role calls (edge functions); those are trusted.
  IF auth.uid() IS NOT NULL
     AND OLD.status = 'draft' AND NEW.status = 'draft'
     AND NOT public.can_edit_minutes(NEW.meeting_id) THEN
    RAISE EXCEPTION 'Only the designated minute-taker, the Chair, or an admin can edit draft minutes.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_meeting_minutes_draft_lock ON public.meeting_minutes;
CREATE TRIGGER trg_meeting_minutes_draft_lock
  BEFORE UPDATE ON public.meeting_minutes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_minutes_draft_lock();

-- ─── 3. Meeting management ───────────────────────────────────────────────────
-- Attendance, motions, roll calls, meeting delete and service history used a
-- hardcoded role list, ignoring the is_admin flag and the meeting's creator even
-- though the UI offers these actions to both. Align them with is_officer()
-- (officer role OR is_admin) plus, for meeting-scoped data, the meeting creator.

CREATE OR REPLACE FUNCTION public.can_manage_meeting(p_meeting_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_officer()
    OR EXISTS (
      SELECT 1
      FROM public.meetings m
      JOIN public.profiles p ON p.id = auth.uid()
      WHERE m.id = p_meeting_id
        AND m.created_by = auth.uid()
        AND p.is_active = true
    );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_agenda_item(p_agenda_item_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT public.can_manage_meeting(ai.meeting_id)
       FROM public.agenda_items ai
      WHERE ai.id = p_agenda_item_id),
    false
  );
$$;

-- Attendance
DROP POLICY IF EXISTS "officers can manage attendance" ON public.meeting_attendees;
DROP POLICY IF EXISTS "officers can update attendance" ON public.meeting_attendees;
DROP POLICY IF EXISTS "officers can delete attendance" ON public.meeting_attendees;

CREATE POLICY "meeting managers can add attendance"
  ON public.meeting_attendees FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_meeting(meeting_id));
CREATE POLICY "meeting managers can update attendance"
  ON public.meeting_attendees FOR UPDATE TO authenticated
  USING (public.can_manage_meeting(meeting_id))
  WITH CHECK (public.can_manage_meeting(meeting_id));
CREATE POLICY "meeting managers can delete attendance"
  ON public.meeting_attendees FOR DELETE TO authenticated
  USING (public.can_manage_meeting(meeting_id));

-- Motions
DROP POLICY IF EXISTS "officers can manage motions" ON public.agenda_item_motions;
DROP POLICY IF EXISTS "officers can update motions" ON public.agenda_item_motions;
DROP POLICY IF EXISTS "officers can delete motions" ON public.agenda_item_motions;

CREATE POLICY "meeting managers can add motions"
  ON public.agenda_item_motions FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_agenda_item(agenda_item_id));
CREATE POLICY "meeting managers can update motions"
  ON public.agenda_item_motions FOR UPDATE TO authenticated
  USING (public.can_manage_agenda_item(agenda_item_id))
  WITH CHECK (public.can_manage_agenda_item(agenda_item_id));
CREATE POLICY "meeting managers can delete motions"
  ON public.agenda_item_motions FOR DELETE TO authenticated
  USING (public.can_manage_agenda_item(agenda_item_id));

-- Roll calls
DROP POLICY IF EXISTS "officers can manage roll calls" ON public.agenda_item_roll_calls;
DROP POLICY IF EXISTS "officers can update roll calls" ON public.agenda_item_roll_calls;
DROP POLICY IF EXISTS "officers can delete roll calls" ON public.agenda_item_roll_calls;

CREATE POLICY "meeting managers can add roll calls"
  ON public.agenda_item_roll_calls FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_agenda_item(agenda_item_id));
CREATE POLICY "meeting managers can update roll calls"
  ON public.agenda_item_roll_calls FOR UPDATE TO authenticated
  USING (public.can_manage_agenda_item(agenda_item_id))
  WITH CHECK (public.can_manage_agenda_item(agenda_item_id));
CREATE POLICY "meeting managers can delete roll calls"
  ON public.agenda_item_roll_calls FOR DELETE TO authenticated
  USING (public.can_manage_agenda_item(agenda_item_id));

-- Meeting delete
DROP POLICY IF EXISTS "Officers and creators can delete meetings" ON public.meetings;
CREATE POLICY "Officers and creators can delete meetings"
  ON public.meetings FOR DELETE TO authenticated
  USING (created_by = auth.uid() OR public.is_officer());

-- Service history
DROP POLICY IF EXISTS "service_history_insert" ON public.board_service_history;
DROP POLICY IF EXISTS "service_history_update" ON public.board_service_history;
DROP POLICY IF EXISTS "service_history_delete" ON public.board_service_history;

CREATE POLICY "service_history_insert"
  ON public.board_service_history FOR INSERT TO authenticated
  WITH CHECK (public.is_officer());
CREATE POLICY "service_history_update"
  ON public.board_service_history FOR UPDATE TO authenticated
  USING (public.is_officer())
  WITH CHECK (public.is_officer());
CREATE POLICY "service_history_delete"
  ON public.board_service_history FOR DELETE TO authenticated
  USING (public.is_officer());
