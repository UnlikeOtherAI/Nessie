-- A saved local-model choice uses the context its provider reports for that
-- model, or the one its computer's owner entered when the provider reports none.
ALTER TABLE agent_local_inference_bindings DROP CONSTRAINT agent_local_inference_bindings_num_ctx_chk;
ALTER TABLE agent_local_inference_bindings ADD CONSTRAINT agent_local_inference_bindings_num_ctx_chk CHECK (
  num_ctx > 0 AND num_ctx <= 2000000
);

CREATE TABLE "local_inference_model_contexts" (
  "host_id" UUID NOT NULL,
  "model_name" TEXT NOT NULL,
  "context_tokens" INTEGER NOT NULL,
  "set_by_user_id" UUID NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "local_inference_model_contexts_pkey" PRIMARY KEY ("host_id", "model_name"),
  CONSTRAINT "local_inference_model_contexts_tokens_chk" CHECK ("context_tokens" > 0 AND "context_tokens" <= 1000000),
  CONSTRAINT "local_inference_model_contexts_host_id_fkey" FOREIGN KEY ("host_id")
    REFERENCES "local_inference_hosts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
