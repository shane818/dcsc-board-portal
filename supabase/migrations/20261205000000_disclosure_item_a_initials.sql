-- DC Soccer Club disclosure form, matched to the paper form
-- ("Annual Conflict of Interest & Disclosure Statement.docx"):
--   * Item A is initialed. sign_disclosure() now requires initials when the
--     cycle's form sets item_a_initials, and keeps them with the record.
--   * Cycles opened on the earlier wording (dcsc_v1) with nothing signed yet
--     move to the new wording. Signed records keep the copy they signed.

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

  SELECT * INTO v_c FROM public.disclosure_cycles WHERE id = v_d.cycle_id;

  -- Forms that ask for initials on Item A (the DC Soccer Club form)
  IF NOT p_has_conflicts AND COALESCE((v_c.form ->> 'item_a_initials')::boolean, false)
     AND length(trim(COALESCE(p_answers ->> 'initials', ''))) NOT BETWEEN 1 AND 6 THEN
    RAISE EXCEPTION 'Initial Item A to confirm you have nothing to disclose';
  END IF;
  IF p_has_conflicts AND NOT EXISTS (
    SELECT 1 FROM jsonb_each_text(p_answers) a
    WHERE a.key NOT IN ('occupation', 'initials') AND length(trim(a.value)) > 0
  ) THEN
    RAISE EXCEPTION 'You chose Item B, so describe at least one relationship or interest';
  END IF;
  IF length(trim(COALESCE(p_signed_name, ''))) < 3 THEN
    RAISE EXCEPTION 'Type your full name to sign';
  END IF;
  IF NOT public.disclosure_signature_ok(p_signature) THEN
    RAISE EXCEPTION 'Draw your signature to sign';
  END IF;

  UPDATE public.conflict_disclosures
  SET has_conflicts = p_has_conflicts,
      -- Item A keeps only initials + occupation; Item B keeps the details (initials dropped)
      answers = CASE WHEN p_has_conflicts THEN p_answers - 'initials'
                     ELSE jsonb_strip_nulls(jsonb_build_object(
                            'occupation', p_answers -> 'occupation',
                            'initials', CASE WHEN COALESCE((v_c.form ->> 'item_a_initials')::boolean, false)
                                             THEN to_jsonb(upper(trim(p_answers ->> 'initials'))) END)) END,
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

UPDATE public.disclosure_cycles c
SET form = c.form || jsonb_build_object(
      'key', 'dcsc_v2',
      'instructions', 'Please initial in the space at the end of Item A or complete Item B, whichever is appropriate.',
      'item_a_initials', true,
      'attestation', replace(c.form ->> 'attestation', c.entity_name || '''s ', c.entity_name || '’s '),
      'filer_label', 'Board Member',
      'countersign_org', c.entity_name
    )
WHERE c.form ->> 'key' = 'dcsc_v1'
  AND NOT EXISTS (
    SELECT 1 FROM public.conflict_disclosures d
    WHERE d.cycle_id = c.id AND d.status IN ('signed', 'countersigned')
  );
