# Release evidence and public copy

Before every submission, record each required check as verified, needs
correction, blocked or not applicable with its reason. A missing check is not
a pass. Bind evidence to the candidate revision, version, platform and channel.
Recheck affected evidence when code, metadata, screenshots or audience changes.

## Changelog and descriptions

Read the included PR descriptions, commits, changesets and existing release
notes. Either prepare one reviewed entry per change as it arrives or collate
them at release time, following the repository's method. Before shipping,
reconcile the complete candidate interval so neither approach loses changes
or includes a feature that has not shipped. Keep the repository changelog,
GitHub release, store What's New and in-app update notes consistent while
adapting their level of detail to their audiences.

Keep internal evidence separate from public prose. Public notes describe what
people can now do, what was fixed and any action they need to take. Omit
internal hostnames, network addresses, private repository/issue links, account
details, customer data, credentials, internal architecture, agent discussions
and operational diagnostics. Publicly accessible PR text is not automatically
appropriate for customers. Security disclosures follow the agreed disclosure
process. No credential is publishable through a general disclosure preference.

Do not copy PR descriptions verbatim. Judge meaning with the model, not a
keyword denylist. Inspect rendered output and links as well as source text.
If a useful note appears to disclose internal information, omit that detail
and ask the manager when its intended public treatment is genuinely unclear.
Do not hold an otherwise authorised release for harmless omitted internals.
Follow the saved final-say policy before applying proposed corrections.

Compare descriptions with actual shipped behaviour, supported platforms,
availability, pricing claims and locales. Do not invent benefits or translate
an unsupported promise. Store character limits and editable fields change:
check the current provider requirements.

## Screenshots, previews and candidate checks

Inspect existing store screenshots and previews against the candidate's real
UI and flows on the required devices and locales. File existence, timestamps,
image dimensions and upload success are insufficient. Preserve accurate assets
when nothing relevant changed and record why; replace stale assets using actual
candidate captures with demo data. Never manufacture a feature in an image.
Check cropping, legibility, locale, device/platform, privacy and accessibility.

Apple's [screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications)
and [upload rules](https://developer.apple.com/help/app-store-connect/manage-app-information/upload-app-previews-and-screenshots/)
are provider requirements, not defaults for Android or Windows. Check those
stores' current rules too. Research reference date: 15 November 2026.

Verify app/bundle/package identity, version/build monotonicity, signing,
required tests, clean installation, update from supported versions and the
main changed user flows. Check review/demo access, permission prompts,
support/privacy URLs and declarations against the implementation. Follow
[compatibility checks](compatibility.md) before signing off the release.

If a device, credential or service is unavailable, name the exact unverified
flow and pause the dependent step. A mock test cannot prove live store access,
signing validity, review acceptance or production publication.
