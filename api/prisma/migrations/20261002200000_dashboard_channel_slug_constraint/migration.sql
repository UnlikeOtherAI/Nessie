-- Dashboard-owned channels are addressed through their dashboard, never a
-- generic channel slug. Ordinary standard channels retain the required slug.
ALTER TABLE "channels" DROP CONSTRAINT "channels_standard_slug_required";
ALTER TABLE "channels" ADD CONSTRAINT "channels_standard_slug_required"
  CHECK ("type" <> 'standard' OR "slug" IS NOT NULL OR "dashboard_id" IS NOT NULL);
