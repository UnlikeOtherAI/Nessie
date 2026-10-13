-- Only a structurally bound commercial service release may omit a human actor.
ALTER TABLE sms_operations ADD CONSTRAINT sms_operations_principal_check
CHECK (actor_user_id IS NOT NULL OR (kind = 'release'
  AND COALESCE(jsonb_typeof(input->'commercial') = 'object', false)));
