# The native Nessie Family apps

Nessie Family on iPhone, iPad and Android is native throughout: sign-in, the
tab bar or side column, and every screen. The only step on the web is the
provider's sign-in page, in the system's sign-in sheet on iOS and a browser tab
on Android. Both apps are walked over one example family, the Carters, served
by `mobile/test/family-native/server.mjs`: it signs in the way the real routes
do (a page that hands back a code at `nessie-family://auth/callback`, a renewal
credential that works once) and answers the family's routes from
`households.mjs`. Nothing here needs a Nessie server or a real sign-in.

The people are `parent` (Sarah), `jo` (the other grown-up), `tom` (a child of
10 to 12), `mia` (a child of 6 to 7) and `alex` (signed in, with no family
yet). The walk steers the server with `POST /__reset`, `POST /__who?person=`,
`POST /__credential?person=` and `POST /__set?...`, and reads what it holds
with `GET /__state`; the top of `server.mjs` lists them. The server prints each
request with its status, so a change that did not reach it shows there.

The screens are drawn with the family design system. `pnpm lint:family-ui`
checks that its generated colours and sizes are current and that every
component is there on the web, in SwiftUI and in Compose; `pnpm --filter
@nessie/family-ui test` checks its contrast and the hour grid.

## iPhone and iPad

On a Mac with Xcode, XcodeGen and Node:

```sh
mobile/test/family-native/run.sh
```

It builds the whole app into a probe (`FamilyRootController`, the root the
family variant mounts), makes an iPhone and an iPad simulator for the run and
walks 37 journeys on each, one device after the other (`Tests/`):

- `FamilySignInTests`: signing in on the sign-in sheet and out again, a stored
  sign-in, a spent one, a sign-in that arrives in a team that is no family, a
  new family and its first steps.
- `FamilyHomeTests`: Home, the way round every section, asking Nessie, the
  chats, a helper's chat, a new chat, Helpers.
- `FamilyThingsTests`: lists and a new list, the calendar, one person's week,
  a day asked for by address, notes, a new note and one that only reads, the
  Safe open and closed.
- `FamilyParentsTests`: Parents, a child's rules and hours, People, Plan, Me,
  another family, the language.
- `FamilyChildTests`: Home, a helper's chat, a list and the week as a child, a
  young child's Home and day, the other grown-up, the parents' addresses
  asked for by a child and by the other grown-up, the dark appearance.

A step that changes something waits until the example server holds it. Every
step leaves a picture in `.artifacts/shots` (`phone-` and `pad-`), a failed
step leaves `FAILED-<test>`, and `.artifacts/` keeps the build, server and
test logs. `FAMILY_ONLY="FamilySignInTests FamilyHomeTests/testHome"` walks
only those. Run one walk at a time on a Mac: two sets of simulators tip it
into memory pressure.

## Android

Build `mobile/test/android-pages` ([the device fixture](../android-compose-pages.md#isolated-device-fixture)).
Its `FamilyProbe` activity is the whole app as it ships (`FamilyApp`), with
the stored sign-in kept for one launch only. Install it on an emulator, and on
the computer the emulator runs on:

```sh
FAMILY_PORT=6533 node mobile/test/family-native/server.mjs
adb reverse tcp:6533 tcp:6533
adb shell am start -n works.nessie.pagesprobe/works.nessie.chat.FamilyProbe \
  --es familyOrigin http://127.0.0.1:6533
```

That opens the welcome screen; Sign in opens the example sign-in page in a
browser tab and comes back signed in as whoever `POST /__who` named. To start
signed in, ask the server for a stored sign-in and pass it as
`--es familyCredential <value>` (`POST /__credential?person=tom` returns it;
keep it out of logs). `--es path /family/lists` opens an address first. From
Git Bash set `MSYS_NO_PATHCONV=1`: without it the address is rewritten into a
Windows path.

The probe leaves out the Expo module that mounts the app (`NessieFamilyModule`).
To build the app itself, run `mobile/test/android-pages/build-emulator.mjs`
with `NESSIE_APP_VARIANT=family` in a clean capture with both submodules: it
builds `works.nessie.family` with a test signing key and the same example
server as its sign-in. Install `app-emulator.apk`, reverse port 6533 and open
the app: the welcome screen, Sign in, Home. Never distribute that build.

The probe and the app both answer the `nessie-family://` address the sign-in
page returns to. With both installed, Android asks which one to open: choose
Nessie Family, or remove the probe first. A new emulator's browser also shows
its own first-run page once. `adb shell dumpsys activity top` lists the views
of the app's screen: it holds a Compose view and no `WebView`.

Walk by hand on a phone and a tablet, as a parent, a child and a young child:

- Signed out: the welcome screen, Sign in, back in the app on Home.
- Home: today's cards, Ask Nessie (the question opens the person's own chat
  and the answer follows), adding to the shopping list.
- Chat: the family chat, a helper's chat (the answer arrives by itself), a
  new chat, renaming and leaving one the family made.
- Lists and one list, the Calendar (a tablet shows the days in columns), Notes
  (typing saves by itself), the Safe, Helpers, Parents and a child's page, Me.
- A phone keeps its tab bar on a section's first screen, also one reached
  through More, and Back from there returns to More.
- `tom`: "My week", helpers up front, no Parents or Safe. `mia`: three tabs,
  "My day" with Now, Next, Tomorrow and Ask a grown-up.
- `--es path /family/parents` as `tom` or `jo`, and `/family/safe` as `tom`,
  open Home: an address is no way round what the menu leaves out.
- Sign out returns to the welcome screen; the dark appearance.
