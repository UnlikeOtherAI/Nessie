-- A team-visible space created through the public route could omit team_id.
-- Its project already determines the team; restore that audience so disclosure
-- receipts remain readable by that team without relaxing unknown-source checks.
UPDATE knowledge_spaces AS space
SET team_id = project.team_id
FROM projects AS project
WHERE space.project_id = project.id
  AND space.visibility = 'team'
  AND space.team_id IS NULL
  AND project.team_id IS NOT NULL;

-- Older anchor projects name their team through teams.project_id.
UPDATE knowledge_spaces AS space
SET team_id = team.id
FROM teams AS team
WHERE space.project_id = team.project_id
  AND space.visibility = 'team'
  AND space.team_id IS NULL;
