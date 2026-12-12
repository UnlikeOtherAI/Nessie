# Stores and authentication

Official guidance checked 15 November 2026. Recheck the relevant provider's
current requirements before changing a release. Use existing signing identity;
new credentials or an alternate account are not an identity migration.

## Apple

Prefer [App Store Connect APIs](https://developer.apple.com/app-store-connect/api/)
for supported metadata, testing, submission and release operations. Distinguish
upload/processing, TestFlight review, App Store review and availability. Use a
Mac with the required signing and provisioning setup for Apple builds.

Select [API key type](https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api)
by required operations: team keys span the team's apps; individual keys inherit
the user's app permissions but cannot use provisioning, finance or notaryTool.
Never describe a team key as app-scoped. Keep private keys in protected custody
and generate authentication outside model context. App-specific passwords are
not a universal replacement for App Store Connect browser authentication.

The person can perform the initial browser login and trusted-device approval.
Use Nessie's sign-in handoff; [Apple verification](https://support.apple.com/en-us/102660)
may be needed again. Never promise permanent access, disable two-factor
authentication or request verification codes in conversation. Resume the same
release after successful reauthentication and reconcile outstanding operations.

For [reviewer correspondence](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/reply-to-app-review-messages),
verify an actually supported operation; do not confuse customer-review replies
with App Review messages. Use the authorised browser when needed. Preserve the
reviewer's objection and attachments, inspect the issue, and follow the saved
authority for replies/fixes/resubmission. Ask about new product/legal decisions.

[Manual or scheduled release](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option/)
separates approval from publication; a requested date does not guarantee review
completion. [Phased release](https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases)
spreads automatic updates over seven days. People may still manually download
the update; pausing is not a universal rollback or a block on every install.

## Android

Inspect existing Play tracks, app identity, version codes and signing setup.
Use the [Google Play Developer API](https://developers.google.com/android-publisher/getting_started)
with the service account or OAuth access actually granted. Reuse
[Play App Signing](https://developer.android.com/studio/publish/app-signing)
where already configured; upload and app-signing keys have different purposes.
Never replace the established app-signing identity to solve an upload failure.

Group coherent metadata/build/track changes through the provider's
[edits workflow](https://developers.google.com/android-publisher/edits), verify
the edit and commit result, and reconcile concurrent console changes before
retrying. Check whether first publication, declarations or other steps require
Play Console. API access does not guarantee every console action is supported.

Use test tracks, managed publication and
[staged rollout](https://support.google.com/googleplay/android-developer/answer/6346149)
according to the agreement. Halting prevents further rollout to new users but
does not remove versions already installed. A repaired release needs the
appropriate new version code; inspect live track state before changing it.

## Windows and direct desktop distribution

Identify MSIX versus MSI/EXE and Store versus direct distribution. Follow the
matching [Microsoft publishing path](https://learn.microsoft.com/en-us/windows/apps/publish/)
and [MSI/EXE submission API](https://learn.microsoft.com/en-us/windows/apps/publish/store-submission-api)
where applicable. Account enrollment, first publication and some changes may
need Partner Center. Reuse the existing publisher and signing service; verify
signature, timestamp, package identity, install and upgrade before submission.

For direct macOS distribution, verify Developer ID signing, notarization and
the downloaded package's launch path. For Windows direct downloads, verify
the exact signed installer and update feed. For any direct download, publish
immutable artifacts, verify public hashes, and preserve the updater's existing
signature and version rules. A GitHub release is not proof of store approval.
