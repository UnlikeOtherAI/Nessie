-- A Clients channel's responding agent is an `event` trigger on
-- `clients.customer_message` (`agent_triggers`, with its one-live-per-channel
-- partial unique index `agent_triggers_internal_event_one_live`), so the
-- channel's agent access rows and their role enum go
-- (docs/plans/2026-09-28-comms/event-triggers.md §7, C§2.4).
--
-- No row is carried over: the feature has never been configured on a live
-- deployment, and a role a manager chose there is chosen again on the
-- channel's page. The previous release still reads this table, so the drop is
-- listed in `deploy-incompatible-migrations.json` and its replicas drain first.

-- DropForeignKey
ALTER TABLE "comms_endpoint_agent_access" DROP CONSTRAINT "comms_endpoint_agent_access_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "comms_endpoint_agent_access" DROP CONSTRAINT "comms_endpoint_agent_access_endpoint_id_fkey";

-- DropForeignKey
ALTER TABLE "comms_endpoint_agent_access" DROP CONSTRAINT "comms_endpoint_agent_access_organization_id_agent_id_fkey";

-- DropTable: its indexes go with it, the partial
-- `comms_endpoint_agent_access_one_responder` included.
DROP TABLE "comms_endpoint_agent_access";

-- DropEnum
DROP TYPE "CommsAgentMode";
