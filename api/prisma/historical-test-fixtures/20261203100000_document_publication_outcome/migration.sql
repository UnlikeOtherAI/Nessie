BEGIN;
CREATE TYPE "DocumentPublicationOutcome" AS ENUM ('published', 'changed', 'denied', 'missing', 'review_required');
ALTER TABLE approval_requests ADD COLUMN document_publication_outcome "DocumentPublicationOutcome";

-- Deploy drains the old API and worker before this runs. Pending legacy cards cannot
-- identify the reviewed revision. Preserve completed decisions and their audit history.
UPDATE approval_requests
SET status = 'expired', document_publication_outcome = 'review_required',
    resolved_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
WHERE action = 'knowledge.page.publish' AND status = 'pending';

-- A legacy resolver may have committed its decision before the drain. Keep that
-- decision and its note, but close any remaining delivery without replaying it.
UPDATE approval_requests
SET document_publication_outcome = 'review_required', effect_completed_at = CURRENT_TIMESTAMP,
    effect_claimed_at = NULL, effect_retry_at = NULL, updated_at = CURRENT_TIMESTAMP
WHERE action = 'knowledge.page.publish' AND status = 'approved'
  AND effect_completed_at IS NULL AND effect_actor_context IS NOT NULL;

COMMIT;
