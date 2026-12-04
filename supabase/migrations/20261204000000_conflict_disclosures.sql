-- Annual conflict-of-interest disclosures.
--
-- Each year an officer opens a disclosure cycle (title, dates, the form's
-- wording, reviewers, and who must file). Every filer gets a disclosure row.
-- Filers fill it in, then sign (typed name + drawn signature); a reviewer
-- (Executive Director / Board Chair) countersigns. Signed records are kept
-- permanently and can't be edited; a mid-year change is filed as a new version.
--
-- Privacy: a disclosure's answers are visible only to the filer and the
-- cycle's reviewers. Officers see status only, through disclosure_tracker().
-- The tables have no insert/update/delete policies: every change goes through
-- the SECURITY DEFINER functions below, which enforce the rules.

CREATE TYPE public.disclosure_status AS ENUM ('not_started', 'draft', 'signed', 'countersigned');

CREATE TABLE public.disclosure_cycles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL CHECK (length(trim(title)) > 0),
  entity_name   text NOT NULL CHECK (length(trim(entity_name)) > 0),
  policy_url    text CHECK (policy_url IS NULL OR policy_url ~ '^https?://\S+$'),
  -- The form's wording (statements, categories), as shown to filers
  form          jsonb NOT NULL,
  opens_on      date NOT NULL,
  due_on        date NOT NULL,
  reviewer_ids  uuid[] NOT NULL CHECK (cardinality(reviewer_ids) > 0),
  created_by    uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT disclosure_cycles_due_after_open CHECK (due_on >= opens_on)
);

COMMENT ON TABLE public.disclosure_cycles IS
  'One annual conflict-of-interest disclosure round. form holds the wording filers see; reviewer_ids countersign and may read answers.';

CREATE TABLE public.conflict_disclosures (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id               uuid NOT NULL REFERENCES public.disclosure_cycles (id) ON DELETE CASCADE,
  -- Kept even if the member is later removed (name/email snapshot below)
  profile_id             uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  filer_name             text NOT NULL,
  filer_email            text,
  version                integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  status                 public.disclosure_status NOT NULL DEFAULT 'not_started',
  has_conflicts          boolean,
  answers                jsonb NOT NULL DEFAULT '{}'::jsonb,
  prefilled_from         uuid REFERENCES public.conflict_disclosures (id) ON DELETE SET NULL,
  -- Exact wording the person signed (title, entity, policy link, form)
  form_snapshot          jsonb,
  signed_name            text,
  signature              text,
  signed_at              timestamptz,
  countersigned_by       uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  countersign_name       text,
  countersign_title      text,
  countersign_signature  text,
  countersigned_at       timestamptz,
  review_notes           text,
  reminded_at            timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conflict_disclosures_one_version UNIQUE (cycle_id, profile_id, version),
  CONSTRAINT conflict_disclosures_signed_complete CHECK (
    status NOT IN ('signed', 'countersigned')
    OR (signed_name IS NOT NULL AND signature IS NOT NULL AND signed_at IS NOT NULL
        AND has_conflicts IS NOT NULL AND form_snapshot IS NOT NULL)
  ),
  CONSTRAINT conflict_disclosures_countersign_complete CHECK (
    status <> 'countersigned'
    OR (countersign_name IS NOT NULL AND countersign_signature IS NOT NULL AND countersigned_at IS NOT NULL)
  )
);

CREATE INDEX conflict_disclosures_profile_idx ON public.conflict_disclosures (profile_id, cycle_id);
CREATE INDEX conflict_disclosures_cycle_idx ON public.conflict_disclosures (cycle_id, status);

CREATE TRIGGER trg_conflict_disclosures_updated_at
  BEFORE UPDATE ON public.conflict_disclosures
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.conflict_disclosures IS
  'A person''s conflict-of-interest disclosure for one cycle. Answers are private to the filer and the cycle reviewers. Signed rows are never edited; updates add a new version.';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_disclosure_reviewer(p_cycle_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.disclosure_cycles c
    JOIN public.profiles p ON p.id = auth.uid() AND p.is_active = true
    WHERE c.id = p_cycle_id
      AND auth.uid() = ANY (c.reviewer_ids)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_member()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_active = true);
$$;

-- Validates a drawn signature (PNG data URL, bounded size)
CREATE OR REPLACE FUNCTION public.disclosure_signature_ok(p_sig text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_sig IS NOT NULL
     AND p_sig LIKE 'data:image/png;base64,%'
     AND length(p_sig) BETWEEN 200 AND 400000;
$$;

-- Adds a filer's disclosure row for a cycle, pre-filled from their latest
-- signed disclosure in an earlier cycle. Internal: callers check permissions.
CREATE OR REPLACE FUNCTION public.disclosure_add_filer(p_cycle_id uuid, p_profile_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_prev    public.conflict_disclosures%ROWTYPE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_profile_id AND is_active = true;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.conflict_disclosures WHERE cycle_id = p_cycle_id AND profile_id = p_profile_id) THEN
    RETURN false;
  END IF;

  SELECT d.* INTO v_prev
  FROM public.conflict_disclosures d
  JOIN public.disclosure_cycles c ON c.id = d.cycle_id
  WHERE d.profile_id = p_profile_id
    AND d.cycle_id <> p_cycle_id
    AND d.status IN ('signed', 'countersigned')
  ORDER BY d.signed_at DESC
  LIMIT 1;

  INSERT INTO public.conflict_disclosures (
    cycle_id, profile_id, filer_name, filer_email, has_conflicts, answers, prefilled_from
  ) VALUES (
    p_cycle_id, p_profile_id, v_profile.full_name, v_profile.email,
    v_prev.has_conflicts, COALESCE(v_prev.answers, '{}'::jsonb), v_prev.id
  );
  RETURN true;
END;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security: read-only access; all writes go through functions
-- ---------------------------------------------------------------------------

ALTER TABLE public.disclosure_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conflict_disclosures ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view disclosure cycles"
  ON public.disclosure_cycles FOR SELECT
  TO authenticated
  USING (public.is_active_member());

CREATE POLICY "Filers and reviewers can view disclosures"
  ON public.conflict_disclosures FOR SELECT
  TO authenticated
  USING (profile_id = auth.uid() OR public.is_disclosure_reviewer(cycle_id));

-- ---------------------------------------------------------------------------
-- Officer / reviewer actions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.open_disclosure_cycle(
  p_title        text,
  p_entity_name  text,
  p_policy_url   text,
  p_form         jsonb,
  p_opens_on     date,
  p_due_on       date,
  p_reviewer_ids uuid[],
  p_filer_ids    uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id  uuid;
  v_pid uuid;
BEGIN
  IF NOT public.is_officer() THEN
    RAISE EXCEPTION 'Only officers can open a disclosure cycle' USING ERRCODE = '42501';
  END IF;
  IF p_form IS NULL OR jsonb_typeof(p_form) <> 'object' THEN
    RAISE EXCEPTION 'The form is missing';
  END IF;
  IF (SELECT count(*) FROM public.profiles WHERE id = ANY (p_reviewer_ids) AND is_active = true)
     <> cardinality(p_reviewer_ids) OR cardinality(p_reviewer_ids) = 0 THEN
    RAISE EXCEPTION 'Choose at least one reviewer; every reviewer must be an active member';
  END IF;

  INSERT INTO public.disclosure_cycles (
    title, entity_name, policy_url, form, opens_on, due_on, reviewer_ids, created_by
  ) VALUES (
    trim(p_title), trim(p_entity_name), NULLIF(trim(COALESCE(p_policy_url, '')), ''),
    p_form, p_opens_on, p_due_on, p_reviewer_ids, auth.uid()
  )
  RETURNING id INTO v_id;

  FOREACH v_pid IN ARRAY COALESCE(p_filer_ids, '{}') LOOP
    PERFORM public.disclosure_add_filer(v_id, v_pid);
  END LOOP;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_disclosure_filers(p_cycle_id uuid, p_profile_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_pid   uuid;
  v_count integer := 0;
BEGIN
  IF NOT (public.is_officer() OR public.is_disclosure_reviewer(p_cycle_id)) THEN
    RAISE EXCEPTION 'Only officers and reviewers can add people' USING ERRCODE = '42501';
  END IF;
  FOREACH v_pid IN ARRAY COALESCE(p_profile_ids, '{}') LOOP
    IF public.disclosure_add_filer(p_cycle_id, v_pid) THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

-- Removes someone who shouldn't file (e.g. a duplicate profile). Only rows
-- nobody has signed can be removed.
CREATE OR REPLACE FUNCTION public.remove_disclosure_filer(p_disclosure_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_d public.conflict_disclosures%ROWTYPE;
BEGIN
  SELECT * INTO v_d FROM public.conflict_disclosures WHERE id = p_disclosure_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Disclosure not found';
  END IF;
  IF NOT (public.is_officer() OR public.is_disclosure_reviewer(v_d.cycle_id)) THEN
    RAISE EXCEPTION 'Only officers and reviewers can remove people' USING ERRCODE = '42501';
  END IF;
  IF v_d.status IN ('signed', 'countersigned') THEN
    RAISE EXCEPTION 'A signed disclosure is kept permanently and can''t be removed';
  END IF;
  IF v_d.version > 1 THEN
    RAISE EXCEPTION 'This is an update to a signed disclosure; the person can finish or leave it';
  END IF;
  DELETE FROM public.conflict_disclosures WHERE id = p_disclosure_id;
END;
$$;

-- Deletes a cycle opened by mistake. Refused once anyone has signed.
CREATE OR REPLACE FUNCTION public.delete_disclosure_cycle(p_cycle_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_officer() THEN
    RAISE EXCEPTION 'Only officers can delete a disclosure cycle' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.conflict_disclosures
    WHERE cycle_id = p_cycle_id AND status IN ('signed', 'countersigned')
  ) THEN
    RAISE EXCEPTION 'Someone has already signed in this cycle, so it is kept permanently';
  END IF;
  DELETE FROM public.disclosure_cycles WHERE id = p_cycle_id;
END;
$$;

-- Status of everyone in a cycle (latest version per person). Officers see
-- status only; reviewers also see whether a conflict was disclosed.
CREATE OR REPLACE FUNCTION public.disclosure_tracker(p_cycle_id uuid)
RETURNS TABLE (
  disclosure_id     uuid,
  profile_id        uuid,
  filer_name        text,
  filer_email       text,
  version           integer,
  status            public.disclosure_status,
  signed_at         timestamptz,
  countersigned_at  timestamptz,
  countersign_name  text,
  has_conflicts     boolean,
  reminded_at       timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reviewer boolean := public.is_disclosure_reviewer(p_cycle_id);
BEGIN
  IF NOT (public.is_officer() OR v_reviewer) THEN
    RAISE EXCEPTION 'Only officers and reviewers can see the tracker' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT DISTINCT ON (d.profile_id, d.filer_name)
    d.id, d.profile_id, d.filer_name, d.filer_email, d.version, d.status,
    d.signed_at, d.countersigned_at, d.countersign_name,
    CASE WHEN v_reviewer AND d.status IN ('signed', 'countersigned') THEN d.has_conflicts END,
    d.reminded_at
  FROM public.conflict_disclosures d
  WHERE d.cycle_id = p_cycle_id
  ORDER BY d.profile_id, d.filer_name, d.version DESC;
END;
$$;

-- ---------------------------------------------------------------------------
-- Filer actions
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.save_disclosure_draft(
  p_disclosure_id uuid,
  p_has_conflicts boolean,
  p_answers       jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
    RAISE EXCEPTION 'Answers must be an object';
  END IF;
  UPDATE public.conflict_disclosures
  SET has_conflicts = p_has_conflicts,
      answers = p_answers,
      status = 'draft'
  WHERE id = p_disclosure_id
    AND profile_id = auth.uid()
    AND status IN ('not_started', 'draft');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This disclosure can''t be edited (it may already be signed)' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sign_disclosure(
  p_disclosure_id uuid,
  p_has_conflicts boolean,
  p_answers       jsonb,
  p_signed_name   text,
  p_signature     text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_d public.conflict_disclosures%ROWTYPE;
  v_c public.disclosure_cycles%ROWTYPE;
BEGIN
  SELECT * INTO v_d FROM public.conflict_disclosures WHERE id = p_disclosure_id FOR UPDATE;
  IF NOT FOUND OR v_d.profile_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'You can only sign your own disclosure' USING ERRCODE = '42501';
  END IF;
  IF v_d.status NOT IN ('not_started', 'draft') THEN
    RAISE EXCEPTION 'This disclosure is already signed';
  END IF;
  IF p_has_conflicts IS NULL THEN
    RAISE EXCEPTION 'Choose Item A (nothing to disclose) or Item B (disclose below)';
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
    RAISE EXCEPTION 'Answers must be an object';
  END IF;
  IF p_has_conflicts AND NOT EXISTS (
    SELECT 1 FROM jsonb_each_text(p_answers) a
    WHERE a.key <> 'occupation' AND length(trim(a.value)) > 0
  ) THEN
    RAISE EXCEPTION 'You chose Item B, so describe at least one relationship or interest';
  END IF;
  IF length(trim(COALESCE(p_signed_name, ''))) < 3 THEN
    RAISE EXCEPTION 'Type your full name to sign';
  END IF;
  IF NOT public.disclosure_signature_ok(p_signature) THEN
    RAISE EXCEPTION 'Draw your signature to sign';
  END IF;

  SELECT * INTO v_c FROM public.disclosure_cycles WHERE id = v_d.cycle_id;

  UPDATE public.conflict_disclosures
  SET has_conflicts = p_has_conflicts,
      -- Item B details only count when Item B is chosen
      answers = CASE WHEN p_has_conflicts THEN p_answers
                     ELSE jsonb_strip_nulls(jsonb_build_object('occupation', p_answers -> 'occupation')) END,
      signed_name = trim(p_signed_name),
      signature = p_signature,
      signed_at = now(),
      status = 'signed',
      form_snapshot = jsonb_build_object(
        'title', v_c.title,
        'entity_name', v_c.entity_name,
        'policy_url', v_c.policy_url,
        'form', v_c.form
      )
  WHERE id = p_disclosure_id;
END;
$$;

-- Starts an update to a signed disclosure (a material change mid-year).
CREATE OR REPLACE FUNCTION public.start_disclosure_update(p_cycle_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_latest public.conflict_disclosures%ROWTYPE;
  v_id     uuid;
BEGIN
  SELECT * INTO v_latest
  FROM public.conflict_disclosures
  WHERE cycle_id = p_cycle_id AND profile_id = auth.uid()
  ORDER BY version DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'You don''t have a disclosure in this cycle' USING ERRCODE = '42501';
  END IF;
  IF v_latest.status NOT IN ('signed', 'countersigned') THEN
    RETURN v_latest.id; -- an unsigned version is already open
  END IF;

  INSERT INTO public.conflict_disclosures (
    cycle_id, profile_id, filer_name, filer_email, version, status, has_conflicts, answers, prefilled_from
  ) VALUES (
    p_cycle_id, auth.uid(), v_latest.filer_name, v_latest.filer_email, v_latest.version + 1,
    'draft', v_latest.has_conflicts, v_latest.answers, v_latest.id
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Reviewer action
-- ---------------------------------------------------------------------------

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
    ELSE COALESCE(NULLIF(trim(v_me.job_title), ''), 'Reviewer')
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

-- ---------------------------------------------------------------------------
-- Grants: signed-in users only (each function checks who may act)
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.is_disclosure_reviewer(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_member() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.disclosure_add_filer(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.open_disclosure_cycle(text, text, text, jsonb, date, date, uuid[], uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.add_disclosure_filers(uuid, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_disclosure_filer(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_disclosure_cycle(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.disclosure_tracker(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_disclosure_draft(uuid, boolean, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sign_disclosure(uuid, boolean, jsonb, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.start_disclosure_update(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.countersign_disclosure(uuid, text, text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_disclosure_reviewer(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_member() TO authenticated;
GRANT EXECUTE ON FUNCTION public.open_disclosure_cycle(text, text, text, jsonb, date, date, uuid[], uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_disclosure_filers(uuid, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_disclosure_filer(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_disclosure_cycle(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.disclosure_tracker(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_disclosure_draft(uuid, boolean, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sign_disclosure(uuid, boolean, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_disclosure_update(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.countersign_disclosure(uuid, text, text, text) TO authenticated;

-- Tables are read-only for clients (RLS also limits rows)
REVOKE ALL ON public.disclosure_cycles FROM anon, authenticated;
REVOKE ALL ON public.conflict_disclosures FROM anon, authenticated;
GRANT SELECT ON public.disclosure_cycles TO authenticated;
GRANT SELECT ON public.conflict_disclosures TO authenticated;
