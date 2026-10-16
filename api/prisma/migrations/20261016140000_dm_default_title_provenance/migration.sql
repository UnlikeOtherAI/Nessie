-- Only newly generated DM title candidates receive this marker. Existing labels
-- stay unclassified because their provenance cannot distinguish defaults from
-- titles a person chose.
ALTER TABLE "channels"
  ADD COLUMN "default_title_kind" VARCHAR(32);

ALTER TABLE "channels"
  ADD CONSTRAINT "channels_default_title_kind_check"
  CHECK (
    "default_title_kind" IS NULL
    OR ("type" = 'dm' AND "default_title_kind" IN ('direct_message', 'group_conversation'))
  );
