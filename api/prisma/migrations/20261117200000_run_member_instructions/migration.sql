SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- What a run was told about the person it works for, pinned at its first
-- admission (docs/standards/member-agent-rules.md): whether they are
-- supervised, their age band and the guidance the team's admins wrote that
-- applies to this agent. Retries and resumes reuse it; later edits apply to
-- the next run. Null until the run is admitted.
ALTER TABLE runs ADD COLUMN member_instructions_snapshot JSONB;
