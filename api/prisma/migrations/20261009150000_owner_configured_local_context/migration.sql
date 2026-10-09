-- Owner-configured endpoints report their context through the bounded model
-- manifest. Retain the original 8K ceiling for observed Ollama weights.
ALTER TABLE "agent_local_inference_bindings"
  DROP CONSTRAINT "agent_local_inference_bindings_num_ctx_chk";

ALTER TABLE "agent_local_inference_bindings"
  ADD CONSTRAINT "agent_local_inference_bindings_num_ctx_chk" CHECK (
    "num_ctx" > 0 AND (
      "num_ctx" <= 8192 OR (
        "num_ctx" <= 1000000
        AND COALESCE("capability_snapshot" ->> 'identitySource' = 'owner_configuration', FALSE)
      )
    )
  );
