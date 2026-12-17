CREATE TABLE dev_ticket_isolations (
    project_id UUID PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    organization_id UUID NOT NULL,
    team_id UUID NOT NULL,
    environment_id UUID NOT NULL UNIQUE,
    machine_id UUID NOT NULL,
    revision UUID NOT NULL UNIQUE,
    config_digest TEXT NOT NULL,
    root TEXT NOT NULL,
    host TEXT NOT NULL,
    repository TEXT NOT NULL,
    repository_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('github', 'forgejo', 'ssh')),
    login TEXT NOT NULL,
    secret_ref TEXT UNIQUE,
    UNIQUE (machine_id, root),
    UNIQUE (host, repository_id)
);
-- Environment removal or credential revocation must never remove the isolation requirement.
