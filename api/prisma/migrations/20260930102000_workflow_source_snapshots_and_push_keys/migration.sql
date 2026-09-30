-- Continuations retain their original source, never the current installation grant.
ALTER TABLE public.workflow_runs ADD COLUMN source_authority_ref uuid,
 ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public.workflow_runs ADD CONSTRAINT iso_workflow_runs_source_envelope
 CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL)
 AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public.workflow_runs
 FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('snapshot');
ALTER TABLE public.execution_environment_instances ADD COLUMN source_authority_ref uuid,
 ADD COLUMN source_authority_fence varchar(64);
ALTER TABLE public.execution_environment_instances ADD CONSTRAINT iso_execution_environment_instances_source_envelope
 CHECK((source_authority_ref IS NULL)=(source_authority_fence IS NULL)
 AND (source_authority_fence IS NULL OR source_authority_fence ~ '^[0-9a-f]{64}$')) NOT VALID;
CREATE TRIGGER isolation_020_source_envelope BEFORE INSERT OR UPDATE ON public.execution_environment_instances
 FOR EACH ROW EXECUTE FUNCTION security.guard_source_envelope('snapshot');
-- The same push notification and endpoint keys in sibling teams cannot collide.
DROP INDEX public.push_send_claims_notification_endpoint_key;
CREATE UNIQUE INDEX push_send_claims_notification_endpoint_key
 ON public.push_send_claims(organization_id,team_id,notification_key,endpoint_key);
SELECT security.record_table_contracts('public',
 ARRAY['workflow_runs','execution_environment_instances','push_send_claims']);
