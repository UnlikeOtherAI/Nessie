# iOS device updates and saved sign-ins

An iOS update preserves login storage only within the same application identity.
The previous Nessie app, `com.km.nessie`, and the current UnlikeOtherAI app,
`com.unlikeotherai.nessie`, have different containers and Apple teams. Both
display as Nessie. Installing or launching the current app cannot read the
previous app's session. The first version without a web page also asks everybody
to sign in once, because it does not import the page's cookie. It removes that
cookie and the page's storage ten seconds after a start, and tries again at the
next start if that failed. The embedded browser's own data stays.

Use the repository installer for direct iPhone/iPad delivery, from the root:

```sh
node scripts/install-ios-device.mjs --device <UDID> --app <path/to/Nessie.app>
```

It pins the current bundle identifier and UnlikeOtherAI Apple team independently
of the checkout configuration, verifies the artifact's identity and signature,
reads the device's installed app identities, then installs in place and
launches only after a successful install. It never uninstalls either app or
copies credentials between containers. `--check-only` runs the same preflight
without installing or launching anything.
The inventory uses `--include-all-apps` and requires confirmation that default
(distribution-installed) apps were included. TestFlight and App Store copies
must participate in the same identity checks as development installs;
`devicectl`'s default query lists developer-installed apps only.

If legacy Nessie is installed, the default stops before changing the device,
including when a current copy is already present. Establish which app the
person was using. To update an existing current copy deliberately, name it:

```sh
node scripts/install-ios-device.mjs --device <UDID> --app <path/to/Nessie.app> \
  --replacing-bundle-id com.unlikeotherai.nessie
```

Naming `com.km.nessie` as the replacement target refuses the different bundle;
it cannot turn a migration into an update. When the person explicitly requests
the new app identity and it is not installed, `--new-app` permits that separate
installation. Explain that they must sign in there using UOA or the existing
one-off login-code flow. Preserve the original app and session. Do not change
the Apple team, bundle identifier or storage origin to impersonate an update.

## Nessie Family

The installer also knows Nessie Family, `works.nessie.family`, the second app
built from `mobile/` (`NESSIE_APP_VARIANT=family`). Both identities are pinned
in the script, not read from the checkout. Name the family app explicitly:

```sh
node scripts/install-ios-device.mjs --device <UDID> --app <path/to/NessieFamily.app> \
  --bundle-id works.nessie.family
```

Without `--bundle-id` the installer expects Nessie, so a family artifact is
refused, and so is a Nessie artifact named as the family app. Each app keeps
its own container and sign-in: `--replacing-bundle-id` naming the other app is
refused in both directions, and the legacy `com.km.nessie` rule applies to
Nessie only. Both apps installed side by side is the normal state. The result
line prints the artifact's version and build, for example `0.1.3 (26)`.

## Verification

Run `node --test scripts/install-ios-device.test.mjs`. The portable command
fixtures cover legacy-only and dual installations, Nessie Family installs and
updates, either app named over the other's container, explicit current updates,
fresh installs, separate installations, invalid signatures/teams, unreadable
or restricted inventory, distribution-installed legacy apps, stale expectations,
read-only preflight and install failure. They
verify that refused operations never install or launch, successful updates
never uninstall, and failed installs never launch a stale binary. These are
machine-interface tests, not browser or native UI automation.

On a connected physical device, run `--check-only` against the exact signed
artifact. Check both the ambiguous refusal and the explicit current-app target
when both apps are installed. For a task that changes native app inputs, also
perform the actual same-identity update: sign in, terminate, install in place,
launch and verify the selected team and session after access-token renewal.
Do not compile or reinstall an unchanged app merely to test installer logic.

## 7 November 2026 incident

The iPad Air 13-inch (M3) had legacy build 23 (`0.1.2`) and current build 25
(`0.1.3`) installed together. The 10:03 installation launched the current
identity. The legacy app's storage still held a renewable session issued at
09:55, before installation. The current container retained its own older
storage from 3 November and received a fresh sign-in at 10:05. The two stored
bearers belonged to the same person. The installer had switched applications;
it had not erased the original login. The installed artifact's source was
`56e48b2be8cc520b91bebb2fa3948aff9db75d83`.

Only app identifiers, session timestamps and storage metadata are evidence
here. Credential values and private device-container copies are never committed.

The Mac's primary checkout was stale and still configured legacy bundle
`com.km.nessie`, KiloMayo team `59S95D279D` and build 23. Two unexpired legacy
Nessie provisioning profiles also remained in Xcode's user profile directory.
Their presence is not release authority. Work from a current dedicated worktree
and use the pinned installer; never select a team by the first matching local
certificate, provisioning profile, old build artifact or app display name.
The primary checkout had an unresolved merge and was left intact.

Installer revision `7c59748c317be36ce227af83888e4847f87283ea` passed its 11
command-fixture tests on Maxis (Node 24) and dictator (Node 22). On dictator,
the real read-only CLI verified the signed build 25 artifact and connected
physical iPad, accepted the current update target and refused a legacy target.
By that check, the device inventory had changed to contain only the current
app. Reopening the legacy app returned “not installed,” so a rendered legacy
session and an actual reinstall/renewal are not claimed. No native app inputs
changed, and no app was built or reinstalled for this fix.

## Development-machine audit, 7 November 2026

Read-only SSH checks inspected registered worktrees, release configurations,
local signing metadata and installed application signatures:

| Host | Legacy release configuration | Signing findings |
| --- | --- | --- |
| dictator (Mac) | 8 registered checkouts, including the primary checkout, still use `com.km.nessie`, team `59S95D279D` and build 23. The primary generated Xcode project and EAS submission settings also retain the old team. | A usable KiloMayo Apple Development identity expires in July 2027; two legacy Nessie provisioning profiles remain unexpired. `/Applications/Nessie.app` has bundle ID `com.unlikeotherai.nessie.desktop` but is signed by KiloMayo's Apple Development identity, team `59S95D279D`. `/Applications/Nessie Executor.app` uses UnlikeOtherAI Developer ID team `23B7GTLBN7`. |
| Minis | 13 registered checkouts, including `C:\Users\ondre\Projects\Nessie`, retain the legacy bundle/team/build. The primary EAS settings and Mac App Store configuration also retain the old release identity. | No Nessie signing files were found in the registered worktrees, UnlikeOtherAI configuration directory, Downloads, `.expo` or `.eas`, and no matching signing certificates were found in the Windows personal certificate stores. The installed `AppData\Local\Nessie\nessie-desktop.exe` has a valid UnlikeOtherAI Authenticode signature. |
| Maxis | The primary checkout uses `com.unlikeotherai.nessie`, team `23B7GTLBN7` and build 25. No registered checkout's readable mobile configuration uses the legacy identifier. | Apple signing material was not audited on this Windows host. |

The Mac primary checkout has an unresolved merge; Minis' primary checkout also
has uncommitted work. Neither was reset, updated or removed. Signing identities
and profiles were inspected without exporting private keys or deleting shared
credentials. The scan does not claim to cover arbitrary unregistered clones,
external archives or cloud signing accounts.
