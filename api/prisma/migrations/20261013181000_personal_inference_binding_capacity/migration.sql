-- Preserve physical limits while admitting factual source-specific cloud capacity.
ALTER TABLE agent_local_inference_bindings DROP CONSTRAINT agent_local_inference_bindings_num_ctx_chk;
ALTER TABLE agent_local_inference_bindings ADD CONSTRAINT agent_local_inference_bindings_num_ctx_chk CHECK (
  num_ctx > 0 AND (
    num_ctx <= 8192 OR
    (num_ctx <= 1000000 AND COALESCE(capability_snapshot ->> 'identitySource' = 'owner_configuration', FALSE)) OR
    (num_ctx <= 2000000 AND COALESCE(inference_source ->> 'kind' = 'chatgpt', FALSE)
      AND personal_principal IS NOT NULL AND capability_snapshot ->> 'providerModelId' IS NOT NULL)
  )
);
