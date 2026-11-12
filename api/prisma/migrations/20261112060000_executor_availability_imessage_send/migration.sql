-- `imessage.send` (docs/standards/imessage.md) joined
-- `IMPLEMENTED_EXECUTOR_OPERATION_KEYS` without joining this CHECK, so every
-- availability request for it — the owner's own chat turn binding the send
-- tool — failed with SQLSTATE 23514 before anything could bind. Widen the
-- constraint to the implemented keys again.
ALTER TABLE "executor_availability_candidates"
  DROP CONSTRAINT "executor_availability_candidates_operation_keys_known",
  ADD CONSTRAINT "executor_availability_candidates_operation_keys_known"
    CHECK ("operation_keys" <@ ARRAY[
      'file.list', 'file.read', 'file.write', 'command.run',
      'browser.open', 'browser.observe', 'browser.act',
      'browser.connected.open', 'browser.connected.observe', 'browser.connected.act',
      'workspace.review', 'workspace.promote', 'sandbox.stop',
      'coding.launch', 'coding.attach', 'coding.observe', 'coding.prompt',
      'coding.interrupt', 'coding.close',
      'mcp.tools', 'mcp.call',
      'imessage.send'
    ]::TEXT[]);
