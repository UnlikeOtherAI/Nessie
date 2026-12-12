# Release notes

Every PR adds one English JSON entry under `admin/release-notes/YYYY/MM/`.
This includes fixes, features, documentation, dependency updates and internal work.
Explain the concrete change; internal work should say that it has no visible effect.
Do not include secrets, private customer information or operational credentials:
release notes are public static files.

Use a unique dated filename, such as `2026-11-07-admin-release-notes.json`:

```json
{
  "schema": 1,
  "title": "Read what changed before updating Nessie",
  "changes": ["Open release notes from the update prompt before choosing Update."],
  "pullRequest": 1234
}
```

`pullRequest` is optional while preparing the PR; add the real PR number after
creation when available. Never invent one. The filename is the stable entry ID;
Git history links it to its originating PR even without that optional number.
Titles are at most 160 characters. Include 1–40 concrete changes, each at most
2,000 characters, within a 32 KiB entry. Entries are plain text, not HTML.
The year and month directories must match the valid date in the filename.

`pnpm lint:release-notes`, included in required CI Lint, validates the format,
requires an added entry on every branch and rejects edits, renames or deletions
of entries already on the base branch. A merge queue candidate is checked one
pull request at a time, so each pull request in a batch needs its own entry.
There is no no-note exemption. Correct
published history by adding a new entry. The gate includes uncommitted and
untracked entries locally. It uses the PR base, `origin/main` or `main`;
`RELEASE_NOTES_BASE` supplies a specific comparison ref for isolated checks.
On `main`, it validates the complete catalog; contributing branches already
passed the required new-entry check. Run `rg` over the dated source tree to
find an entry by wording, date or PR number. No shared changelog needs editing.

## Publication and future grouped releases

Today verified `main` is published continuously. The admin image includes all
note entries in its source revision. Their catalog digest participates in the
immutable admin bundle identity, so a note-only change also publishes a new
admin version. CI already scopes `admin/` changes to the admin image.

The build creates deduplicated, content-addressed note objects and monthly
indexes inside the existing durable admin release archive. A small immutable
catalog at `/.nessie-native-admin/notes/<bundle-hash>.json` binds the complete
note set to that exact bundle. Archive publication writes note objects before
the catalog and publishes the version pointer last. Notes are excluded from
the native runtime inventory and startup download. Historical catalogs and
objects remain available after blue-green replacement or rollback.

The update dialog compares the offered bundle catalog with the accepted bundle
catalog and shows only added entry IDs, newest first. Unchanged months need no
index downloads. Note bodies load ten at a time, only after Show release notes;
Load more reads the next page. A failed or cancelled page does not advance the
reader. Older versions without a catalog use an empty baseline; other failures
show a translated retry action. A target predating notes explains their absence.

This comparison is independent of the publication cadence. To move to explicit
releases, change the deployment trigger and build the chosen release revision.
Its catalog already includes all PR entries in that revision. Comparing it with
the previous published version combines those PR notes in one update, preserving
the individual titles and provenance. Do not squash, rewrite or duplicate the
source entries when grouping a release. No deployment-trigger change is part of
this feature. Builds and retries cannot invent or advance production versions.

## Dialog and language

The update prompt is the home and in-context doorway. Not now retains the
accepted version and dismissal behavior. Show release notes expands the same
centred dialog; Hide release notes collapses it. Header and decision buttons stay
visible while the body scrolls. Both states fit within 80% of the dynamic
viewport height and the shared safe-area/keyboard bounds; expansion also caps
the width at 80% of the viewport. Notes have English
language markup; all controls, loading, empty and recovery messages are translated
in every supported locale. There is no machine translation of note content.

An accepted bundle from before this feature keeps its existing update prompt.
The new controls appear after the person accepts a bundle containing them, and
are then available for subsequent update offers. The cache never replaces an
accepted interface without that decision.

## Release history

Open News in the account menu and choose Release notes. The reader shows
numbered admin versions newest first, ten at a time. Each release uses the
same catalog comparison as the update prompt, against the previous numbered
release. The earliest catalog can include changes from before numbering began.
The reader fetches its compact version index on demand and loads notes only
when a version is expanded.

The release allocator rebuilds `/.nessie-native-admin/release-history.json`
under its existing lock from numbered archive records. A reserved number
without a descriptor is omitted until its record is written. The index uses
`Cache-Control: no-store`, and older immutable catalogs and objects supply the
notes. Rolling back to a numbered bundle keeps its original place in the list.

The focused gates and desktop/phone headless journey are listed in
[focused gates](../testing/focused-gates.md#admin-release-versions-and-native-updates).
