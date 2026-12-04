-- Meetings get an optional end time and a video-call link.
--   ends_at   : when the meeting is scheduled to end (calendar invites use it)
--   video_url : Zoom / Google Meet / Teams link for virtual or hybrid meetings
-- Existing meetings keep working: both columns are optional.

ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS video_url text;

ALTER TABLE public.meetings
  DROP CONSTRAINT IF EXISTS meetings_ends_after_start,
  ADD CONSTRAINT meetings_ends_after_start CHECK (ends_at IS NULL OR ends_at > meeting_date);

ALTER TABLE public.meetings
  DROP CONSTRAINT IF EXISTS meetings_video_url_is_link,
  ADD CONSTRAINT meetings_video_url_is_link CHECK (video_url IS NULL OR video_url ~* '^https?://\S+$');

-- Meeting links that were typed into Location move to the new field.
UPDATE public.meetings
SET video_url = CASE WHEN location ~* '^https?://' THEN location ELSE 'https://' || location END,
    location = NULL
WHERE video_url IS NULL
  AND location ~* '^(https?://)?([a-z0-9-]+\.)*(meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com)/\S*$';
