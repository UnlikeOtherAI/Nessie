CREATE INDEX CONCURRENTLY comms_messages_stream_id_id_idx ON comms_messages(stream_id, id) WHERE kind = 'inbound';
