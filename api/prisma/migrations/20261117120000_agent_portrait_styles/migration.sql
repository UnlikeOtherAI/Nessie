SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- Agent portrait styles (docs/standards/agent-portraits.md).

-- Where an agent's portrait came from, and the style it was drawn in.
ALTER TABLE "agents" ADD COLUMN "avatar_origin" TEXT;
ALTER TABLE "agents" ADD COLUMN "avatar_style" JSONB;
ALTER TABLE agents ADD CONSTRAINT agents_avatar_origin_known
  CHECK (avatar_origin IS NULL OR avatar_origin IN ('generated', 'stock', 'uploaded'));

-- A listing's portrait in each house style, drawn once and copied into installs.
CREATE TABLE "agent_listing_portraits" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "preset" TEXT NOT NULL,
    "attachment_id" UUID NOT NULL,
    "background_color" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "agent_listing_portraits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_listing_portraits_preset_known" CHECK ("preset" IN (
      'friendly-professionals', 'photo-professionals', 'woodland-guides', 'retro-helpers', 'enchanted-desk',
      'little-nessies'
    ))
);
CREATE UNIQUE INDEX "agent_listing_portraits_listing_id_preset_key" ON "agent_listing_portraits"("listing_id", "preset");
CREATE INDEX "agent_listing_portraits_attachment_id_idx" ON "agent_listing_portraits"("attachment_id");
ALTER TABLE "agent_listing_portraits" ADD CONSTRAINT "agent_listing_portraits_listing_id_fkey"
  FOREIGN KEY ("listing_id") REFERENCES "agent_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "agent_listing_portraits" ADD CONSTRAINT "agent_listing_portraits_attachment_id_fkey"
  FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The portrait style is now the organisation's and the team's setting. A
-- person's own level had no control left to see or change it, so it would
-- silently override the team's choice; those rows go.
DELETE FROM scoped_settings WHERE key = 'agentAvatar.style' AND scope = 'user';

-- A free-text style written before presets existed is that team's Custom style.
UPDATE scoped_settings
SET value = jsonb_build_object('preset', 'custom', 'custom', left(btrim(value #>> '{}'), 200))
WHERE key = 'agentAvatar.style'
  AND value IS NOT NULL
  AND jsonb_typeof(value) = 'string'
  AND btrim(value #>> '{}') <> '';
UPDATE scoped_settings
SET value = NULL
WHERE key = 'agentAvatar.style'
  AND value IS NOT NULL
  AND jsonb_typeof(value) = 'string';
