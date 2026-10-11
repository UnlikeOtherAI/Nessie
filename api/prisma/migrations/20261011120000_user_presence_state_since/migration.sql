-- When a person's current presence state began, for "Online since 9:12".
-- Nullable and unread by the previous release, so it is safe across the swap;
-- existing rows fill in at their next change of state.
ALTER TABLE "user_presence" ADD COLUMN "state_since" TIMESTAMP(3);
