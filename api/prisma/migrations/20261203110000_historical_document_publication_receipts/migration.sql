-- Reconstruct only the result of an approved, unversioned document publication.
-- Never change the decision, its note, its delivery timestamps or the document.
WITH legacy AS (
  SELECT a.id, a.organization_id, a.action, a.context, a.effect_completed_at,
    a.effect_actor_context, a.resolution_note, a.document_publication_outcome,
    substring(a.resolution_note FROM '(?:^| · )effect: ([^·]+)$') AS delivery_note
  FROM approval_requests a
  WHERE a.action = 'knowledge.page.publish' AND a.status = 'approved'
    AND (a.document_publication_outcome IS NULL OR a.document_publication_outcome = 'review_required')
), receipts AS (
  SELECT a.id, CASE
    -- The old provider committed before it wrote its audit or acknowledged delivery.
    -- A successful audit for this exact approval and version survives a later edit or retry.
    WHEN EXISTS (
      SELECT 1 FROM audit_logs l
      WHERE l.organization_id = a.organization_id AND l.action = 'kb.page.published'
        AND l.resource_type = 'knowledge_page' AND l.resource_id = a.context->>'pageId'
        AND l.outcome = 'success' AND l.metadata->>'approvalId' = a.id::text
        AND l.metadata->>'publishedVersionId' = a.context->>'versionId'
    ) THEN 'published'
    -- The drain marked formerly unfinished deliveries review_required. Their preserved
    -- notes can be entirely the approver's own words, including an apparent effect suffix.
    WHEN a.document_publication_outcome IS NULL AND (
      a.effect_completed_at IS NOT NULL OR (
        -- Before durable delivery there was no completion timestamp. The legacy inline
        -- writer emitted approval.approved only after recording its effect or failure.
        a.effect_actor_context IS NULL AND a.resolution_note NOT LIKE '%effect failed:%'
        AND EXISTS (
          SELECT 1 FROM audit_logs l
          WHERE l.organization_id = a.organization_id AND l.action = 'approval.approved'
            AND l.resource_type = 'approval' AND l.resource_id = a.id::text AND l.outcome = 'success'
            AND l.metadata->>'action' = a.action
        )
      )
    ) THEN CASE
      WHEN a.delivery_note = 'published' THEN 'published'
      -- A later refusal does not rule out an earlier attempt committing before its error.
      WHEN a.resolution_note LIKE '%effect failed:%' THEN NULL
      WHEN a.delivery_note = 'page no longer exists' THEN 'missing'
      WHEN a.delivery_note = 'draft superseded by a newer version — re-request publication' THEN 'changed'
      WHEN a.delivery_note = 'approval context malformed — publish not attempted' THEN 'review_required'
    END
  END::"DocumentPublicationOutcome" AS outcome
  FROM legacy a
)
UPDATE approval_requests a SET document_publication_outcome = receipts.outcome
FROM receipts WHERE a.id = receipts.id
  AND a.document_publication_outcome IS DISTINCT FROM receipts.outcome;
