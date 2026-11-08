-- The computer's owner paused this team on the computer itself (heartbeat
-- `ownerPaused`). Null while not paused; set from the first paused heartbeat
-- and cleared by the first heartbeat without the field. It is the computer's
-- own decision, distinct from Nessie's `paused` status ("Turned off").
ALTER TABLE "executors" ADD COLUMN "owner_paused_at" TIMESTAMP(3);

-- Folder sync mirrors every document the owner can read in the team,
-- sensitive and restricted included (docs/standards/folder-sync.md → "What is
-- mirrored"). The organisation and team lock that could keep sensitive spaces
-- out is gone with the choice it locked, so its stored values go too.
DELETE FROM "scoped_settings" WHERE "key" = 'folderSync.includeSensitive';
