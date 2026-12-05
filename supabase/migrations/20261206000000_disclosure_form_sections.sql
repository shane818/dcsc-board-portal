-- Disclosure forms with extra sections (the DC SCORES form): a Position field,
-- questions everyone answers, and a yes/no questionnaire (Part II).
--
-- sign_disclosure now:
--   * requires answers.position when the form has position_label;
--   * requires every general_questions answer;
--   * requires Yes/No on every yes_no questionnaire question, and a description for each Yes;
--   * checks Item B against the form's own category keys (same result for the existing forms);
--   * on Item A, keeps everything except the Item B details (previously only occupation + initials,
--     which is all the existing forms ask for outside Item B).
-- Forms without these sections behave exactly as before.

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
  v_d        public.conflict_disclosures%ROWTYPE;
  v_c        public.disclosure_cycles%ROWTYPE;
  v_cat_keys text[];
  v_answers  jsonb;
  v_q        jsonb;
  v_n        int := 0;
  v_initials boolean;
BEGIN
  SELECT * INTO v_d FROM public.conflict_disclosures WHERE id = p_disclosure_id FOR UPDATE;
  IF NOT FOUND OR v_d.profile_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'You can only sign your own disclosure' USING ERRCODE = '42501';
  END IF;
  IF v_d.status NOT IN ('not_started', 'draft') THEN
    RAISE EXCEPTION 'This disclosure is already signed';
  END IF;
  IF p_has_conflicts IS NULL THEN
    RAISE EXCEPTION 'Choose whether you have anything to disclose';
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'object' THEN
    RAISE EXCEPTION 'Answers must be an object';
  END IF;

  SELECT * INTO v_c FROM public.disclosure_cycles WHERE id = v_d.cycle_id;
  v_initials := COALESCE((v_c.form ->> 'item_a_initials')::boolean, false);
  v_cat_keys := ARRAY(SELECT c ->> 'key' FROM jsonb_array_elements(COALESCE(v_c.form -> 'categories', '[]'::jsonb)) c);

  IF v_c.form ? 'position_label' AND length(trim(COALESCE(p_answers ->> 'position', ''))) = 0 THEN
    RAISE EXCEPTION 'Fill in your position';
  END IF;

  -- Forms that ask for initials on Item A (the DC Soccer Club form)
  IF NOT p_has_conflicts AND v_initials
     AND length(trim(COALESCE(p_answers ->> 'initials', ''))) NOT BETWEEN 1 AND 6 THEN
    RAISE EXCEPTION 'Initial Item A to confirm you have nothing to disclose';
  END IF;
  IF p_has_conflicts AND NOT EXISTS (
    SELECT 1 FROM unnest(v_cat_keys) k WHERE length(trim(COALESCE(p_answers ->> k, ''))) > 0
  ) THEN
    RAISE EXCEPTION 'You chose to disclose, so describe at least one relationship or interest';
  END IF;

  FOR v_q IN SELECT q FROM jsonb_array_elements(COALESCE(v_c.form -> 'general_questions', '[]'::jsonb)) q LOOP
    IF length(trim(COALESCE(p_answers ->> (v_q ->> 'key'), ''))) = 0 THEN
      RAISE EXCEPTION 'Answer every question in Part I (write "None" if nothing applies)';
    END IF;
  END LOOP;

  FOR v_q IN SELECT q FROM jsonb_array_elements(COALESCE(v_c.form #> '{questionnaire,questions}', '[]'::jsonb)) q LOOP
    v_n := v_n + 1;
    CONTINUE WHEN NOT COALESCE((v_q ->> 'yes_no')::boolean, false);
    IF COALESCE(p_answers ->> (v_q ->> 'key'), '') NOT IN ('yes', 'no') THEN
      RAISE EXCEPTION 'Answer Yes or No to Part II, question %', v_n;
    END IF;
    IF p_answers ->> (v_q ->> 'key') = 'yes'
       AND length(trim(COALESCE(p_answers ->> ((v_q ->> 'key') || '_detail'), ''))) = 0 THEN
      RAISE EXCEPTION 'Describe your "Yes" answer to Part II, question %', v_n;
    END IF;
  END LOOP;

  IF length(trim(COALESCE(p_signed_name, ''))) < 3 THEN
    RAISE EXCEPTION 'Type your full name to sign';
  END IF;
  IF NOT public.disclosure_signature_ok(p_signature) THEN
    RAISE EXCEPTION 'Draw your signature to sign';
  END IF;

  -- Item A drops the Item B details (and keeps initials only on forms that ask for them,
  -- uppercased); Item B drops the initials.
  IF p_has_conflicts THEN
    v_answers := p_answers - 'initials';
  ELSE
    v_answers := (p_answers - v_cat_keys) - 'initials';
    IF v_initials THEN
      v_answers := v_answers || jsonb_build_object('initials', upper(trim(p_answers ->> 'initials')));
    END IF;
  END IF;

  UPDATE public.conflict_disclosures
  SET has_conflicts = p_has_conflicts,
      answers = jsonb_strip_nulls(v_answers),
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
