-- The unversioned writer could commit a page and crash before either audit or
-- acknowledgement. A subsequent refusal describes only the last attempt.
UPDATE approval_requests a
SET document_publication_outcome = CASE WHEN EXISTS (
  SELECT 1 FROM audit_logs l
  WHERE l.organization_id = a.organization_id AND l.action = 'kb.page.published'
    AND l.resource_type = 'knowledge_page' AND l.resource_id = a.context->>'pageId'
    AND l.outcome = 'success' AND l.metadata->>'approvalId' = a.id::text
    AND l.metadata->>'publishedVersionId' = a.context->>'versionId'
) THEN 'published'::"DocumentPublicationOutcome" END
WHERE a.action = 'knowledge.page.publish' AND a.status = 'approved'
  AND a.effect_completed_at IS NOT NULL
  AND a.document_publication_outcome IN ('changed', 'missing', 'review_required');
