-- Broaden message_reactions and attachments delta-sync triggers to cover
-- in-place UPDATEs (attachment filename/scan/removed_at or reaction edits).

SET lock_timeout = '5s';

DROP TRIGGER IF EXISTS message_reactions_touch_message_updated_at ON "message_reactions";
CREATE TRIGGER message_reactions_touch_message_updated_at
  AFTER INSERT OR UPDATE OR DELETE ON "message_reactions"
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_message_updated_at();

DROP TRIGGER IF EXISTS attachments_touch_message_updated_at ON "attachments";
CREATE TRIGGER attachments_touch_message_updated_at
  AFTER INSERT OR UPDATE OR DELETE ON "attachments"
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_message_updated_at();
