-- Zoom meeting passcode for catalog locations. Invitation links use ?pwd= so
-- clients can join without typing the code. Admin edits rewrite default_link.
ALTER TABLE public.tenants_meetinglocation
  ADD COLUMN IF NOT EXISTS zoom_passcode TEXT;

COMMENT ON COLUMN public.tenants_meetinglocation.zoom_passcode IS
  'Human-readable Zoom meeting passcode. Applied as the pwd query param on Zoom default_link URLs.';
