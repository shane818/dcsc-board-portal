-- What happens after a conflict-of-interest disclosure is signed.
--
--   * A cycle can name a Google Drive folder. When a disclosure is countersigned,
--     the disclosure-followup Edge Function saves a PDF there and emails it to
--     the Executive Director and the chair of the Nominating and Governance
--     committee. A reported conflict is flagged to the Executive Committee.
--     These columns record what was done, so the function never repeats a step.
--     Only the function (service role) writes them.
--   * The chair of the Nominating and Governance committee is a reviewer, so
--     countersign_disclosure() now gives that person a proper title. A job
--     title is used only for staff: for board members job_title holds their
--     employer.
--   * set_disclosure_archive_folder(): officers and the cycle's reviewers set
--     or clear the folder.

ALTER TABLE public.disclosure_cycles
  ADD COLUMN IF NOT EXISTS archive_folder_id text
    CHECK (archive_folder_id IS NULL OR archive_folder_id ~ '^[A-Za-z0-9_-]{10,}$');

COMMENT ON COLUMN public.disclosure_cycles.archive_folder_id IS
  'Google Drive folder (shared with the portal as Editor) where countersigned disclosures are saved as PDFs.';

ALTER TABLE public.conflict_disclosures
  ADD COLUMN IF NOT EXISTS archived_file_id    text,
  ADD COLUMN IF NOT EXISTS archived_file_url   text,
  ADD COLUMN IF NOT EXISTS archived_at         timestamptz,
  ADD COLUMN IF NOT EXISTS copies_sent_at      timestamptz,
  ADD COLUMN IF NOT EXISTS conflict_flagged_at timestamptz;

-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_disclosure_archive_folder(p_cycle_id uuid, p_folder_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_folder text := NULLIF(trim(COALESCE(p_folder_id, '')), '');
BEGIN
  IF NOT (public.is_officer() OR public.is_disclosure_reviewer(p_cycle_id)) THEN
    RAISE EXCEPTION 'Only officers and this cycle''s reviewers can change its Drive folder' USING ERRCODE = '42501';
  END IF;
  IF v_folder IS NOT NULL AND v_folder !~ '^[A-Za-z0-9_-]{10,}$' THEN
    RAISE EXCEPTION 'That doesn''t look like a Google Drive folder';
  END IF;
  UPDATE public.disclosure_cycles SET archive_folder_id = v_folder WHERE id = p_cycle_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cycle not found';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_disclosure_archive_folder(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_disclosure_archive_folder(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Countersign: same rules as before; the title now covers the chair of the
-- Nominating and Governance committee.

CREATE OR REPLACE FUNCTION public.countersign_disclosure(
  p_disclosure_id uuid,
  p_name          text,
  p_signature     text,
  p_notes         text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_d     public.conflict_disclosures%ROWTYPE;
  v_me    public.profiles%ROWTYPE;
  v_title text;
BEGIN
  SELECT * INTO v_d FROM public.conflict_disclosures WHERE id = p_disclosure_id FOR UPDATE;
  IF NOT FOUND OR NOT public.is_disclosure_reviewer(v_d.cycle_id) THEN
    RAISE EXCEPTION 'Only this cycle''s reviewers can countersign' USING ERRCODE = '42501';
  END IF;
  IF v_d.profile_id = auth.uid() THEN
    RAISE EXCEPTION 'Another reviewer has to countersign your own disclosure';
  END IF;
  IF v_d.status <> 'signed' THEN
    RAISE EXCEPTION 'Only a signed disclosure that hasn''t been countersigned can be countersigned';
  END IF;
  IF length(trim(COALESCE(p_name, ''))) < 3 THEN
    RAISE EXCEPTION 'Type your full name to countersign';
  END IF;
  IF NOT public.disclosure_signature_ok(p_signature) THEN
    RAISE EXCEPTION 'Draw your signature to countersign';
  END IF;
  IF v_d.has_conflicts AND length(trim(COALESCE(p_notes, ''))) = 0 THEN
    RAISE EXCEPTION 'This disclosure reports a possible conflict; note how it was reviewed or handled';
  END IF;

  SELECT * INTO v_me FROM public.profiles WHERE id = auth.uid();
  v_title := CASE v_me.role
    WHEN 'chair' THEN 'Board Chair'
    WHEN 'vice_chair' THEN 'Board Vice Chair'
    WHEN 'secretary' THEN 'Board Secretary'
    WHEN 'treasurer' THEN 'Board Treasurer'
    -- Then the Nominating & Governance chair; a job title only for staff (for board
    -- members job_title holds their employer)
    ELSE COALESCE(
      (SELECT 'Chair, ' || k.name || ' Committee'
         FROM public.committee_memberships cm
         JOIN public.committees k ON k.id = cm.committee_id
        WHERE cm.profile_id = auth.uid()
          AND cm.role = 'chair'
          AND k.is_active
          AND k.name ILIKE '%governance%'
        ORDER BY k.name
        LIMIT 1),
      CASE WHEN v_me.role = 'staff' THEN NULLIF(trim(v_me.job_title), '') END,
      'Reviewer'
    )
  END;

  UPDATE public.conflict_disclosures
  SET status = 'countersigned',
      countersigned_by = auth.uid(),
      countersign_name = trim(p_name),
      countersign_title = v_title,
      countersign_signature = p_signature,
      countersigned_at = now(),
      review_notes = NULLIF(trim(COALESCE(p_notes, '')), '')
  WHERE id = p_disclosure_id;
END;
$$;
