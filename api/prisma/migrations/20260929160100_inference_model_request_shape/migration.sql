-- The wire shape a run speaks to a Ledger provider/model pair, decided per
-- pair on Admin › AI models (docs/standards/inference-model-availability.md →
-- "Request shape"). Null is no decision. Additive: the previous build's
-- client never selects the column.
CREATE TYPE "InferenceRequestShape" AS ENUM ('chat-completions', 'anthropic-messages');

ALTER TABLE "inference_models" ADD COLUMN "request_shape" "InferenceRequestShape";
