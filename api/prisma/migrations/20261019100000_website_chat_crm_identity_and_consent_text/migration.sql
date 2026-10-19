-- Website chat: a CRM capture that stops says so, and an agreement records
-- the words agreed to (docs/plans/2026-10-16-website-chat/api.md → Data).

-- Why visitors who give an email stopped reaching the team's CRM: the widget's
-- CRM identity lost its standing in the team (`identity_lost`) or
-- UnlikeOtherAI refused to let it act (`identity_refused`), and since when.
-- Written once per transition, by a conditional update that also advances the
-- health revision the managers' one attention alert is keyed by; cleared only
-- by a manager taking the CRM identity over.
ALTER TABLE "comms_website_chat_widgets"
    ADD COLUMN "crm_identity_problem" TEXT,
    ADD COLUMN "crm_identity_problem_at" TIMESTAMP(3),
    ADD COLUMN "crm_identity_health_revision" INTEGER NOT NULL DEFAULT 0,
    ADD CONSTRAINT "comms_website_chat_widgets_crm_identity_problem_chk"
        CHECK ("crm_identity_problem" IS NULL OR "crm_identity_problem" IN ('identity_lost', 'identity_refused')),
    ADD CONSTRAINT "comms_website_chat_widgets_crm_identity_problem_at_chk"
        CHECK (("crm_identity_problem" IS NULL) = ("crm_identity_problem_at" IS NULL));

-- The sentence beside the tick box the visitor agreed to, recorded with the
-- time and the terms address, so the agreement can be shown after the team
-- rewrites the sentence. Older agreements have none.
ALTER TABLE "comms_website_chat_visitors" ADD COLUMN "consent_text" TEXT;
