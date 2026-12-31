-- Lets admins view an already-issued Mountain Duck app password.
-- The login check still uses password_hash. This column stores an encrypted copy.

ALTER TABLE public.drive_device_credentials
  ADD COLUMN IF NOT EXISTS password_encrypted text;
