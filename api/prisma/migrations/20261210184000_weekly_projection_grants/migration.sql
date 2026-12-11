CREATE TABLE weekly_projection_grants (
  id UUID PRIMARY KEY,
  trigger_id UUID NOT NULL REFERENCES agent_triggers(id) ON DELETE CASCADE ON UPDATE CASCADE,
  launch_revision TEXT NOT NULL, organization_id UUID NOT NULL, team_id UUID NOT NULL,
  user_id UUID NOT NULL, subject TEXT NOT NULL, calendar_id UUID NOT NULL,
  channel_id UUID NOT NULL, thread_id UUID NOT NULL, operation TEXT NOT NULL,
  cron TEXT NOT NULL, timezone TEXT NOT NULL,
  granted_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, withdrawn_at TIMESTAMP(3)
);
CREATE INDEX weekly_projection_grants_trigger_id_granted_at_idx ON weekly_projection_grants(trigger_id, granted_at);
CREATE UNIQUE INDEX weekly_projection_one_active ON weekly_projection_grants(trigger_id) WHERE withdrawn_at IS NULL;
