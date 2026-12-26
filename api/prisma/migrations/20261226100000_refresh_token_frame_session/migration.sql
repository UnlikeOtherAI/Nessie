-- Bind embedded Site Agent frame refresh tokens to their own channel so a
-- frame token can never be replayed as a host cookie and a host cookie can
-- never be consumed or revoked through the frame refresh/end endpoints.
ALTER TABLE "refresh_tokens" ADD COLUMN "frame_session" BOOLEAN NOT NULL DEFAULT false;
