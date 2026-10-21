-- Website chat, a Clients channel on a team's own website
-- (docs/plans/2026-10-16-website-chat/api.md → Data).
--
-- Deliberately alone in its own migration and unused by any DDL here:
-- PostgreSQL forbids a new enum value being *used* in the transaction that adds
-- it, and Prisma runs one migration file in a single transaction. The tables
-- that hold the widget, its visitors and their events ship in
-- 20261016140100_comms_website_chat.
--
-- A replica of the previous build never meets a `web` endpoint: only this
-- release's code creates one, after the swap.
ALTER TYPE "CommsEndpointProvider" ADD VALUE IF NOT EXISTS 'web';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'website_chat_changed';
ALTER TYPE "CommsActivityKind" ADD VALUE IF NOT EXISTS 'website_chat_installed';
