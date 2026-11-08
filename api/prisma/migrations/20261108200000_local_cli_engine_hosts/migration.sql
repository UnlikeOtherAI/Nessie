-- Claude Code and Codex, installed and signed in on a paired computer, are
-- offered to Nessie as local-inference hosts of role `local_cli`
-- (executor/docs/local-cli-engines.md): one per executor, engine and account.
-- `cli_profile_id` is null for the CLI's own default account and names an
-- account added in Nessie Computer otherwise. `withdrawn_at` records that the
-- computer's owner turned the engine off there ("Turned off on {computer}"),
-- which is neither offline nor a revocation.
ALTER TABLE "local_inference_hosts"
  ADD COLUMN "cli_engine" TEXT,
  ADD COLUMN "cli_profile_id" UUID,
  ADD COLUMN "withdrawn_at" TIMESTAMP(3);

ALTER TABLE "local_inference_hosts" DROP CONSTRAINT "local_inference_host_transport_authority_chk";
ALTER TABLE "local_inference_hosts" ADD CONSTRAINT "local_inference_host_transport_authority_chk" CHECK (
  ("role" = 'local_weights' AND "personal_profile_id" IS NULL AND "personal_team_id" IS NULL AND "personal_delegation_id" IS NULL
    AND "cli_engine" IS NULL AND "cli_profile_id" IS NULL
    AND (("transport" = 'executor' AND "executor_id" IS NOT NULL AND "public_key" IS NULL AND "public_key_fingerprint" IS NULL)
      OR ("transport" = 'desktop' AND "executor_id" IS NULL AND "public_key" IS NOT NULL AND "public_key_fingerprint" IS NOT NULL)))
  OR ("role" = 'chatgpt' AND "transport" = 'executor' AND "executor_id" IS NOT NULL
    AND "personal_profile_id" IS NOT NULL AND "personal_team_id" IS NOT NULL AND "personal_delegation_id" IS NOT NULL
    AND "public_key" IS NOT NULL AND "public_key_fingerprint" IS NOT NULL
    AND "cli_engine" IS NULL AND "cli_profile_id" IS NULL)
  OR ("role" = 'local_cli' AND "transport" = 'executor' AND "executor_id" IS NOT NULL
    AND "cli_engine" IN ('claude-code', 'codex')
    AND "personal_profile_id" IS NULL AND "personal_team_id" IS NULL AND "personal_delegation_id" IS NULL
    AND "public_key" IS NULL AND "public_key_fingerprint" IS NULL)
);
ALTER TABLE "local_inference_hosts" ADD CONSTRAINT "local_inference_host_withdrawal_chk"
  CHECK ("withdrawn_at" IS NULL OR "role" = 'local_cli');

-- One host per engine connection; the default account (null profile) is one row too.
CREATE UNIQUE INDEX "local_inference_hosts_local_cli_unique"
  ON "local_inference_hosts" ("executor_id", "cli_engine", "cli_profile_id") NULLS NOT DISTINCT
  WHERE "role" = 'local_cli';
