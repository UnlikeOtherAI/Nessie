-- Facebook and Instagram channels in Clients, and agents on them
-- (docs/plans/2026-09-28-comms/meta-channels.md §4).
--
-- Deliberately alone in its own migration and unused by any DDL here:
-- PostgreSQL forbids a new enum value being *used* in the transaction that adds
-- it, and Prisma runs one migration file in a single transaction. The tables,
-- columns, partial indexes and constraints that reference these values ship in
-- 20260928200100_comms_meta_channels.
--
-- `clients_attention` is written and read in the same deploy: no push payload
-- or realtime frame names it, and a replica of the previous build selects bell
-- rows only through its own `visibleUserAlertWhere`, which has no arm for it.
ALTER TYPE "CommsEndpointProvider" ADD VALUE IF NOT EXISTS 'facebook';
ALTER TYPE "ChannelSystemType" ADD VALUE IF NOT EXISTS 'client_channel';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'sender_paused';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'endpoint_disconnected';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'agent_access_changed';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'automation_paused';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'automation_resumed';
ALTER TYPE "UserAlertKind" ADD VALUE IF NOT EXISTS 'clients_attention';
