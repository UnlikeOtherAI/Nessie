-- Background releases are service operations, never fabricated human actors.
ALTER TABLE sms_operations ALTER COLUMN actor_user_id DROP NOT NULL;

-- Preserve any earlier worker receipt as the shared SMS operation, including uncertain egress.
INSERT INTO sms_operations (id, organization_id, number_id, actor_user_id, key, kind, state, input, created_at, updated_at)
SELECT md5(r.organization_id::text || ':' || r.incident_id)::uuid,
  r.organization_id, r.number_id, NULL, md5(r.organization_id::text || ':' || r.incident_id)::uuid, 'release',
  CASE r.state WHEN 'ended' THEN 'succeeded' WHEN 'provider_released' THEN 'released_billing_pending' ELSE 'uncertain' END,
  jsonb_build_object('commercial', jsonb_build_object('incidentId', r.incident_id, 'resourceId', r.resource_id,
    'accountSid', r.account_sid, 'providerSid', r.phone_number_sid), 'priorStatus', 'paused'),
  r.dispatched_at, CURRENT_TIMESTAMP
FROM commercial_phone_releases r
ON CONFLICT (organization_id, key) DO NOTHING;
-- Historical receipts remain as evidence. New releases use sms_operations exclusively.
