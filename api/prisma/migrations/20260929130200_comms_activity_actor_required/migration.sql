-- Every Clients decision names who made it: a person or an agent.
-- 20260929130100_comms_meta_channels made `actor_user_id` nullable so an
-- agent's hand-over can be recorded with `actor_agent_id`; without this a
-- writer that forgot both would store a decision nobody made. Every row
-- written before that migration has `actor_user_id`, so the check validates.
ALTER TABLE "comms_activities"
  ADD CONSTRAINT "comms_activities_actor_chk"
  CHECK ("actor_user_id" IS NOT NULL OR "actor_agent_id" IS NOT NULL);
