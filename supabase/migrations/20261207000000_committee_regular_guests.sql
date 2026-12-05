-- Regular guests of a committee: people who aren't portal members (no profile)
-- but attend a committee's meetings repeatedly. Their emails go on the
-- committee's calendar invites, and they're listed as expected guests on the
-- committee's attendance list.
--
-- Also adds an email to one-off meeting guests, so they can be invited too.

CREATE TABLE public.committee_guests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES public.committees(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(trim(name)) > 0),
  email        text CHECK (email IS NULL OR email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  title        text,
  organization text,
  created_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_committee_guests_committee ON public.committee_guests(committee_id);
-- One entry per email per committee (case-insensitive)
CREATE UNIQUE INDEX committee_guests_email_unique
  ON public.committee_guests (committee_id, lower(email)) WHERE email IS NOT NULL;

CREATE TRIGGER set_committee_guests_updated_at
  BEFORE UPDATE ON public.committee_guests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.committee_guests ENABLE ROW LEVEL SECURITY;

-- Who manages a committee's regular guests: the same officers who manage its
-- members (board officers only for restricted committees), plus the
-- committee's own chair or vice chair.
CREATE OR REPLACE FUNCTION public.can_manage_committee_guests(p_committee_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
           WHEN public.committee_is_restricted(p_committee_id) THEN public.is_board_officer()
           ELSE public.is_officer()
         END
    OR EXISTS (
      SELECT 1
      FROM public.committee_memberships cm
      JOIN public.profiles p ON p.id = cm.profile_id
      WHERE cm.committee_id = p_committee_id
        AND cm.profile_id = auth.uid()
        AND cm.role IN ('chair', 'vice_chair')
        AND p.is_active = true
    );
$$;

REVOKE ALL ON FUNCTION public.can_manage_committee_guests(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_committee_guests(uuid) TO authenticated;

-- Read: same visibility as the committee's member list
CREATE POLICY "Read committee guests (restricted-aware)"
  ON public.committee_guests FOR SELECT
  TO authenticated
  USING (
    NOT public.committee_is_restricted(committee_id)
    OR public.is_board_officer()
    OR public.is_member_of_committee(committee_id)
  );

CREATE POLICY "Committee managers can add guests"
  ON public.committee_guests FOR INSERT
  TO authenticated
  WITH CHECK (public.can_manage_committee_guests(committee_id));

CREATE POLICY "Committee managers can update guests"
  ON public.committee_guests FOR UPDATE
  TO authenticated
  USING (public.can_manage_committee_guests(committee_id))
  WITH CHECK (public.can_manage_committee_guests(committee_id));

CREATE POLICY "Committee managers can remove guests"
  ON public.committee_guests FOR DELETE
  TO authenticated
  USING (public.can_manage_committee_guests(committee_id));

-- One-off meeting guests can have an email too (used for calendar invites)
ALTER TABLE public.meeting_attendees
  ADD COLUMN IF NOT EXISTS guest_email text
    CHECK (guest_email IS NULL OR guest_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');

COMMENT ON COLUMN public.meeting_attendees.guest_email IS
  'Guest''s email (guests only), so they can be added to the meeting''s calendar invite.';
