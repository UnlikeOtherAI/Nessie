-- Website chat: an agreement records the words agreed to
-- (docs/plans/2026-10-16-website-chat/api.md → Data).

-- The sentence beside the tick box the visitor agreed to, recorded with the
-- time and the terms address, so the agreement can be shown after the team
-- rewrites the sentence. Older agreements have none.
ALTER TABLE "comms_website_chat_visitors" ADD COLUMN "consent_text" TEXT;
