BEGIN;

-- Invitation alerts retain actionable references and Nessie's read state, not
-- UOA-owned labels, inviter identity or expiry snapshots.
UPDATE user_alerts
   SET metadata = metadata - 'teamName' - 'orgName' - 'invitedBy' - 'expiresAt'
 WHERE kind = 'team_invitation'
   AND metadata IS NOT NULL
   AND jsonb_typeof(metadata) = 'object'
   AND metadata ?| ARRAY['teamName', 'orgName', 'invitedBy', 'expiresAt'];

ALTER TABLE user_alerts
  ADD CONSTRAINT user_alerts_invitation_metadata_has_no_uoa_labels
  CHECK (
    kind <> 'team_invitation'
    OR metadata IS NULL
    OR jsonb_typeof(metadata) <> 'object'
    OR NOT (metadata ?| ARRAY['teamName', 'orgName', 'invitedBy', 'expiresAt'])
  );

COMMIT;
