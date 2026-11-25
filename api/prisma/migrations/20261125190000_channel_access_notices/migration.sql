-- Human posting checks still apply to every ordinary message. Only the server's
-- single-use, transaction-bound membership notice may pass the posting guard.
BEGIN;
DROP TRIGGER messages_admin_only_channel_guard ON messages;
CREATE TRIGGER messages_admin_only_channel_guard
  BEFORE INSERT ON messages
  FOR EACH ROW WHEN (NOT (
    NEW.role = 'system' AND NEW.user_id IS NOT NULL AND NEW.agent_id IS NULL
    AND NEW.root_message_id IS NULL AND NOT NEW.requires_confirmation AND NOT NEW.is_announcement
    AND COALESCE(NEW.metadata->>'channelAccess', '') IN ('requested', 'granted')
    AND NEW.id::text IS NOT DISTINCT FROM current_setting('nessie.channel_access_notice', TRUE)
  ))
  EXECUTE FUNCTION guard_admin_only_channel_message();
COMMIT;
