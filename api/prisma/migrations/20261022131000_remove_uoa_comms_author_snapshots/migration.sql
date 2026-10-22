-- Human author references resolve through UOA. Agent and external/provider
-- labels remain product/message data and are deliberately retained.
UPDATE comms_messages AS message SET author_label=NULL
FROM users AS person
WHERE message.author_user_id=person.id AND person.uoa_sub IS NOT NULL
  AND message.author_agent_id IS NULL AND message.author_label IS NOT NULL;
