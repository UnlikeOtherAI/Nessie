# Nessie Computer — Nessie-side delivery

Status: in delivery, 8 November 2026. The product contract lives in the public
repository: [`executor/docs/plans/2026-11-08-nessie-computer.md`](../../executor/docs/plans/2026-11-08-nessie-computer.md).
That document wins over this one; this one lists what the Nessie repository
owns in it.

## Nessie owns

1. **Name.** Every admin, web and doc string calls the app **Nessie Computer**;
   "Nessie Executor" and "executor" leave user-visible copy (identifiers, routes
   and table names stay). All seven admin locales.
2. **Add a computer.** `?create=1&code=<8 digits>` opens the wizard on the code
   step with the code filled in (a one-shot intent, stripped on capture). After
   the code preview the wizard shows the computer's name and OS and asks
   **Connect** before claiming. No fingerprint is shown. The stale pending
   notice ("confirm on your computer") is replaced.
3. **Truthful promises.** Help and install copy describe what the computer
   enforces: folders shared, programs allowed (defaults: UnlikeOtherAI apps,
   Claude Code, Codex, T3 Code; others need the owner's approval on the
   computer), websites, local apps. No "nothing changes until you approve it".
4. **Paused on the computer.** Heartbeat `ownerPaused` is stored on the
   computer, shown as its own presence ("Paused on the computer"), distinct
   from Nessie's **Turned off**, and availability answers `owner_paused`.
5. **Who can send work here.** `POST /api/executor-daemon/audience` (signed,
   current connection epoch) answers `ExecutorDaemonAudienceResponseSchema`
   from the computer's grants inside its team, names resolved at read time.
6. **Documents sync everything.** Folder sync mirrors every document the owner
   can read in the team, sensitive and restricted included; the
   `includeSensitive` choice and its organisation/team lock go away; agent-private
   homes stay out. The Allow step stays one deep-linked click.
7. **Doorways into the app.** "Open Nessie Computer" (`nessie-computer://open?…`)
   where the web sends a person to the computer.
8. **ChatGPT plans.** Copy says "ChatGPT plan", never "personal"; funding unchanged.
9. **AI already on the computer (§12).** Claude Code and Codex a computer offers
   are `local_cli` hosts, shown as "Claude Code on {computer}" wherever
   computer-hosted models are offered, bound and shared like local weights,
   funded by the owner's own plan, and refused in plain words when the computer
   is offline, paused there, the engine is turned off there or signed out
   ([CLI engines](../standards/local-ollama-agents.md#claude-code-and-codex-on-a-computer)).

The executor submodule pin advances to the integrated `feat/nessie-computer`
revision in the same PR.
