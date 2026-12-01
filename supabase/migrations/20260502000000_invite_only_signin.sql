-- Invite-only sign-in.
--
-- Previously handle_new_user() gave ANY new auth user (e.g. any Google account
-- that clicked "Sign in with Google") an active board_member profile. Now a new
-- auth user must match an existing profile or a pending board_invites row;
-- otherwise the sign-up is refused and no auth user is created.
--
-- invite-member pre-creates auth users AFTER inserting the board_invites row,
-- so invites keep working. A returning member signing in with Google is linked
-- to their existing auth user by email and never reaches this trigger.

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_role            public.board_role := 'board_member';
  v_name            text;
  v_invite_id       uuid;
  v_phone           text;
  v_term_start_date date;
  v_job_title       text;
  v_from_invite     boolean := false;
BEGIN
  -- Safety net: if a profile with this email already exists (e.g. identity
  -- linking edge case), do nothing — never create a duplicate.
  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(email) = lower(NEW.email)) THEN
    RETURN NEW;
  END IF;

  -- Check if there's a pending invite for this email
  SELECT id, role, full_name, phone, term_start_date, job_title
    INTO v_invite_id, v_role, v_name, v_phone, v_term_start_date, v_job_title
  FROM public.board_invites
  WHERE lower(email) = lower(NEW.email)
  LIMIT 1;

  v_from_invite := v_invite_id IS NOT NULL;

  -- Invite-only: refuse anyone who isn't on the roster and wasn't invited.
  IF NOT v_from_invite THEN
    RAISE EXCEPTION 'Not on the board roster: %', NEW.email
      USING ERRCODE = '42501',
            HINT = 'Ask an officer to invite this email address from Admin → Board Roster.';
  END IF;

  -- Fall back to sign-in metadata for name if not in invite
  IF v_name IS NULL THEN
    v_name := COALESCE(
      NEW.raw_user_meta_data ->> 'full_name',
      NEW.raw_user_meta_data ->> 'name',
      NEW.email
    );
  END IF;

  INSERT INTO public.profiles (
    id, email, full_name, role, avatar_url, phone, term_start_date, job_title, invite_pending
  )
  VALUES (
    NEW.id,
    NEW.email,
    v_name,
    v_role,
    NEW.raw_user_meta_data ->> 'avatar_url',
    v_phone,
    v_term_start_date,
    v_job_title,
    v_from_invite   -- pending until their first real sign-in
  );

  -- Delete the invite after it's been used
  DELETE FROM public.board_invites WHERE id = v_invite_id;

  RETURN NEW;
END;
$function$;
