# Website chat translations UI review

The local UI design skill review used the installed Anthropic CLI, which
reported `claude-opus-5-5`, against six synthetic desktop/phone screenshots.
No production conversation or customer data was sent. Screenshots stay outside
Git and are attached to the PR.

## Adopted

- Put the selected translation mode's explanation immediately below its switch,
  aligned in the same full-width control group.
- Stack language controls on narrow screens rather than squeezing descriptions
  beside wide selects; display language names instead of bare codes.
- Label the preview's language and explain beside it that website mode previews
  saved Nessie text. The real website supplies its own catalogue through the adapter.
- Start the first-contact form at the top of its scrollable body so the welcome
  is not clipped beneath the header in the small preview.
- Simplify the mode introduction. Hide the legacy team-AI welcome link once the
  widget has explicit localization, because it no longer owns that welcome.

## Not adopted

- The proposed long mode labels and heading were not used: **In Nessie** and
  **On my website** name the choice directly and fit both phone and desktop.
  The adjacent help explains translation keys and the developer's connection.
- Optional versus required fields differ intentionally between the separate
  admin and public-widget fixtures. Each renders its own saved intake settings;
  there is no second form implementation to align.
- The shared TabBar's selected-state styling remains unchanged; changing the
  application's selection controls is outside this feature.

The follow-up review reported no remaining blockers. Its English welcome in a
Czech preview is the intended saved fallback: explicit localization disables
the legacy automatic welcome translator. The article correction was adopted.

## Verification

The local browser journeys cover both modes at 1280 and 390 px, translation/key
patch bodies, Czech page with English browser, a language switch retaining name,
email and draft, cleared changed consent, and exact localized consent submission.
The public guide was viewed in English and Czech at both widths. The pure locale
subpath keeps the built widget around 45 kB (about 16 kB gzip), without pulling
server validation schemas into the embed.
