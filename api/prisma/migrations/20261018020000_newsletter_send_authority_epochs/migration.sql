CREATE TABLE newsletter_send_authority_epochs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid NOT NULL REFERENCES newsletter_campaigns(id) ON DELETE CASCADE,
 organization_id uuid NOT NULL, team_id uuid NOT NULL, user_id uuid NOT NULL, actor_context jsonb NOT NULL,
 previous_epoch_id uuid, kind text NOT NULL CHECK (kind IN ('initial','historical','resume')),
 content_revision integer NOT NULL, sender_connection_id uuid, created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(id,campaign_id)
);
CREATE INDEX newsletter_send_authority_epochs_campaign_id_created_at_idx ON newsletter_send_authority_epochs(campaign_id,created_at);
ALTER TABLE newsletter_campaigns ADD COLUMN current_send_authority_id uuid REFERENCES newsletter_send_authority_epochs(id) ON DELETE SET NULL,
 ADD COLUMN authorization_pause text CHECK (authorization_pause IN ('required','unavailable'));
CREATE TABLE newsletter_send_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), campaign_id uuid NOT NULL, authority_epoch_id uuid NOT NULL,
 recipient_id uuid NOT NULL, claimed_at timestamp(3) NOT NULL, message_id text,
 outcome text NOT NULL DEFAULT 'claimed' CHECK (outcome IN ('claimed','dispatching','released','sent','bounced','failed','unknown','skipped')),
 failure text, settled_at timestamp(3), UNIQUE(recipient_id,claimed_at),
 FOREIGN KEY(authority_epoch_id,campaign_id) REFERENCES newsletter_send_authority_epochs(id,campaign_id) ON DELETE CASCADE
);
CREATE INDEX newsletter_send_attempts_campaign_id_authority_epoch_id_idx ON newsletter_send_attempts(campaign_id,authority_epoch_id);
ALTER TABLE newsletter_recipients ADD COLUMN active_send_attempt_id uuid UNIQUE REFERENCES newsletter_send_attempts(id) ON DELETE SET NULL;
CREATE TABLE newsletter_resume_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), epoch_id uuid NOT NULL UNIQUE REFERENCES newsletter_send_authority_epochs(id) ON DELETE CASCADE,
 expected_epoch_id uuid, crm_authority_id uuid NOT NULL, crm_authority_updated_at timestamp(3) NOT NULL, pending_digest text NOT NULL, pending_count integer NOT NULL,
 cursor uuid, checked_count integer NOT NULL DEFAULT 0, completed_at timestamp(3), created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- Preserve only the original references already admitted by 654; no current-login inference.
INSERT INTO newsletter_send_authority_epochs(campaign_id,organization_id,team_id,user_id,actor_context,kind,content_revision,sender_connection_id)
 SELECT id,organization_id,team_id,sent_by_user_id,send_actor_context,'historical',content_revision,sender_connection_id
 FROM newsletter_campaigns WHERE status IN ('scheduled','sending') AND sent_by_user_id IS NOT NULL
 AND send_actor_context IS NOT NULL AND send_actor_context <> 'null'::jsonb;
UPDATE newsletter_campaigns c SET current_send_authority_id=e.id
 FROM newsletter_send_authority_epochs e WHERE e.campaign_id=c.id;
UPDATE newsletter_campaigns SET authorization_pause='required'
 WHERE status='sending' AND current_send_authority_id IS NULL;

-- Existing in-flight deliveries retain their original epoch and exact Message-ID. Never retry an unknown result.
INSERT INTO newsletter_send_attempts(campaign_id,authority_epoch_id,recipient_id,claimed_at,message_id,outcome)
 SELECT r.campaign_id,c.current_send_authority_id,r.id,r.claimed_at,r.message_id,
   CASE WHEN r.message_id IS NULL THEN 'claimed' ELSE 'dispatching' END
 FROM newsletter_recipients r JOIN newsletter_campaigns c ON c.id=r.campaign_id
 WHERE r.state='sending' AND r.claimed_at IS NOT NULL AND c.current_send_authority_id IS NOT NULL;
UPDATE newsletter_recipients r SET active_send_attempt_id=a.id
 FROM newsletter_send_attempts a WHERE a.recipient_id=r.id AND a.claimed_at=r.claimed_at;

-- Original authority and dispatch bindings are append-only, including when a replacement is confirmed.
CREATE FUNCTION protect_newsletter_send_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME = 'newsletter_send_authority_epochs' THEN
  RAISE EXCEPTION 'newsletter authority epochs are immutable';
 END IF;
 IF ROW(NEW.id,NEW.campaign_id,NEW.authority_epoch_id,NEW.recipient_id,NEW.claimed_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.campaign_id,OLD.authority_epoch_id,OLD.recipient_id,OLD.claimed_at)
   OR (OLD.message_id IS NOT NULL AND NEW.message_id IS DISTINCT FROM OLD.message_id) THEN
  RAISE EXCEPTION 'newsletter attempt source is immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER newsletter_epoch_immutable BEFORE UPDATE ON newsletter_send_authority_epochs
 FOR EACH ROW EXECUTE FUNCTION protect_newsletter_send_source();
CREATE TRIGGER newsletter_attempt_source_immutable BEFORE UPDATE ON newsletter_send_attempts
 FOR EACH ROW EXECUTE FUNCTION protect_newsletter_send_source();
