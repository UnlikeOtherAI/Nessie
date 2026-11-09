-- Claude Code and Codex, signed in on a paired Nessie Computer, offered as
-- local-inference hosts of role `local_cli` (executor docs/local-cli-engines.md).
ALTER TABLE "local_inference_hosts"
  ADD COLUMN "cli_engine" TEXT,
  ADD COLUMN "cli_profile_id" UUID,
  ADD COLUMN "cli_withdrawn_reason" TEXT,
  ADD COLUMN "cli_withdrawn_at" TIMESTAMP(3);

-- A CLI host borrows its executor's machine key, exactly like an executor
-- local-weights host, and carries no personal-plan delegation.
ALTER TABLE "local_inference_hosts" DROP CONSTRAINT "local_inference_host_transport_authority_chk";
ALTER TABLE "local_inference_hosts" ADD CONSTRAINT "local_inference_host_transport_authority_chk" CHECK (
  ("role" = 'local_weights' AND "personal_profile_id" IS NULL AND "personal_team_id" IS NULL AND "personal_delegation_id" IS NULL
    AND (("transport" = 'executor' AND "executor_id" IS NOT NULL AND "public_key" IS NULL AND "public_key_fingerprint" IS NULL)
      OR ("transport" = 'desktop' AND "executor_id" IS NULL AND "public_key" IS NOT NULL AND "public_key_fingerprint" IS NOT NULL)))
  OR ("role" = 'chatgpt' AND "transport" = 'executor' AND "executor_id" IS NOT NULL
    AND "personal_profile_id" IS NOT NULL AND "personal_team_id" IS NOT NULL AND "personal_delegation_id" IS NOT NULL
    AND "public_key" IS NOT NULL AND "public_key_fingerprint" IS NOT NULL)
  OR ("role" = 'local_cli' AND "transport" = 'executor' AND "executor_id" IS NOT NULL
    AND "personal_profile_id" IS NULL AND "personal_team_id" IS NULL AND "personal_delegation_id" IS NULL
    AND "public_key" IS NULL AND "public_key_fingerprint" IS NULL)
);

-- Only a CLI host names an engine, an account or a withdrawal; a withdrawal
-- always names both its reason and its time.
ALTER TABLE "local_inference_hosts" ADD CONSTRAINT "local_inference_host_cli_chk" CHECK (
  (("role" = 'local_cli') = ("cli_engine" IS NOT NULL))
  AND ("cli_engine" IS NULL OR "cli_engine" IN ('claude-code', 'codex'))
  AND ("role" = 'local_cli' OR ("cli_profile_id" IS NULL AND "cli_withdrawn_reason" IS NULL))
  AND (("cli_withdrawn_reason" IS NULL) = ("cli_withdrawn_at" IS NULL))
  AND ("cli_withdrawn_reason" IS NULL OR "cli_withdrawn_reason" IN ('switched_off', 'signed_out', 'not_installed'))
);

-- One host per (executor, engine, account). NULL is the CLI's own account, and
-- Postgres keeps NULLs distinct in a unique index, so it is folded to one value.
CREATE UNIQUE INDEX "local_inference_hosts_cli_engine_unique" ON "local_inference_hosts" (
  "executor_id", "cli_engine", COALESCE("cli_profile_id", '00000000-0000-0000-0000-000000000000'::uuid)
) WHERE "role" = 'local_cli';
