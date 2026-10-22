-- Never infer a missing original deadline or mailbox source from a later login/configuration.
ALTER TABLE newsletter_resume_reviews ADD COLUMN admission_recheck_by timestamp(3);
ALTER TABLE newsletter_send_authority_epochs ADD COLUMN sender_binding varchar(64)
 CHECK (sender_binding IS NULL OR sender_binding ~ '^[0-9a-f]{64}$');
CREATE FUNCTION protect_newsletter_resume_review_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF ROW(NEW.id,NEW.epoch_id,NEW.expected_epoch_id,NEW.pending_digest,NEW.pending_count,
     NEW.crm_authority_id,NEW.crm_authority_updated_at,NEW.admission_recheck_by,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.epoch_id,OLD.expected_epoch_id,OLD.pending_digest,OLD.pending_count,
     OLD.crm_authority_id,OLD.crm_authority_updated_at,OLD.admission_recheck_by,OLD.created_at) THEN
  RAISE EXCEPTION 'newsletter resume review source is immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER newsletter_resume_review_source_immutable BEFORE UPDATE ON newsletter_resume_reviews
 FOR EACH ROW EXECUTE FUNCTION protect_newsletter_resume_review_source();
-- Bound historical sources without a mailbox pin need explicit review; no old resource source is invented.
UPDATE newsletter_campaigns c SET authorization_pause='required',status='sending'
 FROM organizations o WHERE o.id=c.organization_id AND o.external_org_id IS NOT NULL
 AND c.status='sending' AND c.current_send_authority_id IS NOT NULL;
