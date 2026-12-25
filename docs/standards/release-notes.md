# Release notes

Every PR adds at least one immutable English entry in `admin/release-notes/YYYY/MM/`.
Choose the audience for each entry during review. Split mixed changes into separate entries.

| `audience` | Who reads it |
| --- | --- |
| `system` | Everyone, including web, macOS, Windows, iOS and Android. |
| `ios` | Only people using the iPhone or iPad app. |
| `android` | Only people using the Android app. |
| `internal` | Human platform super-admins with the UnlikeOtherAI team selected, in News → Internal notes. |

Write public entries about a feature someone can use or a bug they could recognise.
Keep database changes, cryptography, infrastructure, internal refactoring and
other maintenance in `internal`. If unsure, keep the entry internal. Avoid
secrets, customer data and sensitive implementation details in every entry.
The build uses the explicit audience. It never guesses from the wording.
Entries from before this requirement have no audience and remain internal.

Use a unique dated filename, such as `2026-11-07-admin-release-notes.json`:

```json
{
  "schema": 1,
  "audience": "system",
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

The web and desktop archive and automated desktop download titles include
only `system` entries. Only their catalog contributes to the admin bundle ID.
An entry for mobile or internal readers alone cannot change that digest.

The API reads the internal history from the server revision. News returns a
capability flag only. Each page of `GET /api/v1/billing-platform/news/internal-release-notes`
checks the current human super-admin flag and selected team's UOA binding.
Responses use private, no-store caching. These notes never enter public
indexes, the automatic dialog or the installed app's resources.

The build creates deduplicated, content-addressed note objects and monthly
indexes inside the existing durable admin release archive. A small immutable
catalog at `/.nessie-native-admin/notes/<bundle-hash>.json` binds the complete
note set to that exact bundle. Archive publication writes note objects before
the catalog and publishes the version pointer last. Notes are excluded from
the native runtime inventory and startup download. Only reviewed catalogs, their referenced objects and runtime resources are
served from the archive. The server retains original files for rollback.
Previously downloaded public copies cannot be recalled.

The update dialog compares the offered bundle catalog with the accepted bundle
catalog and shows only added entry IDs, newest first. Unchanged months need no
index downloads. Note bodies load ten at a time, only after Show release notes;
Load more reads the next page. A failed or cancelled page does not advance the
reader. Older versions without a catalog use an empty baseline; other failures
show a translated retry action. A target predating notes explains their absence.

This comparison is independent of the publication cadence. To move to explicit
releases, change the deployment trigger and build the chosen release revision.
Its catalog already includes the system entries in that revision. Comparing it with
the previous published version combines those PR notes in one update, preserving
the individual titles and provenance. Do not squash, rewrite or duplicate the
source entries when grouping a release. No deployment-trigger change is part of
this feature. Builds and retries cannot invent or advance production versions.

## iOS and Android

Each binary packages system entries plus its own platform entries from the
build revision. On opening a signed-in native screen, the app checks the
installed version and build number once per account on this device. The first
snapshot shows up to ten recent changes. Later updates show only new IDs,
including changes from skipped versions. An empty difference opens no sheet.
The **Don’t show these updates again** switch silences future sheets. News →
Release notes always opens the installed history and the same switch, offline
as well as online. News article notification preferences remain independent.

## Web and desktop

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
release. History begins with the first reviewed catalog.
The reader fetches its compact version index on demand and loads notes only
when a version is expanded.

The release allocator rebuilds `/.nessie-native-admin/release-history.json`
under its existing lock from numbered archive records. A reserved number
without a descriptor is omitted until its record is written. The index uses
`Cache-Control: no-store`, and older immutable catalogs and objects supply the
notes. Rolling back to a numbered bundle keeps its original place in the list.

The focused gates and desktop/phone headless journey are listed in
[focused gates](../testing/focused-gates.md#admin-release-versions-and-native-updates).
