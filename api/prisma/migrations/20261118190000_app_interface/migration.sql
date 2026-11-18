-- The app a session, and a push registration made through it, belongs to:
-- `work` (the Nessie app) or `family` (the Nessie Family app). A deployment
-- with a family address keeps the two apart; rows from before this change
-- are work (docs/standards/team-hosts.md, "Two apps, one sign-in").
ALTER TABLE "auth_sessions" ADD COLUMN "app_interface" TEXT NOT NULL DEFAULT 'work';
ALTER TABLE "device_tokens" ADD COLUMN "app_interface" TEXT NOT NULL DEFAULT 'work';
ALTER TABLE "web_push_subscriptions" ADD COLUMN "app_interface" TEXT NOT NULL DEFAULT 'work';
