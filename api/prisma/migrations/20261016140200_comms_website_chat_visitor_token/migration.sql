-- Website chat: a visitor's widget names itself by its bearer token on every
-- public call (docs/plans/2026-10-16-website-chat/api.md → Public routes). The
-- token is stored as its sha256; this index finds the one visitor a token
-- names without reading every visitor of the widget, and makes "one token, one
-- visitor" the database's fact. The table is new in this release and empty on
-- every existing install, so the plain index build locks nothing that serves.
CREATE UNIQUE INDEX "comms_website_chat_visitors_token_hash_key"
    ON "comms_website_chat_visitors"("token_hash");
