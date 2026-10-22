ALTER TABLE realtime_events ADD COLUMN team_id uuid;
CREATE INDEX idx_realtime_events_team_replay ON realtime_events (organization_id,team_id,id);
