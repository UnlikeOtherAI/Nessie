-- Existing inference pools take the turns a new pool now starts with.
--
-- Every source on a computer has a pool of its own, and each pool ran one turn
-- at a time (two for a Claude Code or Codex account). Two agents on one ChatGPT
-- plan therefore queued behind each other. New pools start at 4 turns for a
-- Claude Code or Codex account and 2 for a ChatGPT plan
-- (startingLocalInferenceCapacity). A pool still at its old starting number is
-- raised to the new one; a pool whose owner chose another number keeps it. The
-- revision moves so each connected computer applies the new number at its next
-- report. Model-server pools are untouched: one GPU, the owner's choice.

UPDATE local_inference_resources AS resource
SET capacity = 4, control_revision = resource.control_revision + 1, updated_at = now()
WHERE resource.capacity = 2
  AND EXISTS (
    SELECT 1 FROM local_inference_hosts AS host
    WHERE host.inference_resource_id = resource.id AND host.role = 'local_cli'
  );

UPDATE local_inference_resources AS resource
SET capacity = 2, control_revision = resource.control_revision + 1, updated_at = now()
WHERE resource.capacity = 1
  AND resource.inference_source ->> 'kind' = 'chatgpt';
