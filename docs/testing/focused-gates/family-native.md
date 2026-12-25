# The native Nessie Family screens

Chats, Lists, one list and the Calendar are native screens on iPhone, iPad
and Android (`packages/screen-bar/src/family.ts` is the list of them). Both
apps are walked over one example family, the Carters, served by
`mobile/test/family-native/server.mjs`. The token names who is asking:
`parent` (Sarah), `tom` (a child of 10 to 12) or `mia` (a child of 6 to 7).
Nothing here needs a Nessie server or a sign-in.

## iPhone and iPad

On a Mac with Xcode, XcodeGen and Node:

```sh
mobile/test/family-native/run.sh
```

It builds the module's Swift screens into an app of their own, makes an
iPhone and an iPad simulator for the run, and walks ten steps on each
(`Tests/FamilyProbeTests.swift`): the lists, a new list, the calendar's week
with adding an entry (who it is for is required, then Added and Undo), one
person's week, a day asked for by address, the chats, a young child's list
and chats, a child's week, a young child's day, and the dark appearance. A
step that changes something waits until the example server holds it, and
every step leaves pictures in `.artifacts/shots`.

## Android

Build `mobile/test/android-pages` ([the device fixture](../android-compose-pages.md#isolated-device-fixture)),
install it on an emulator, and on the computer the emulator runs on:

```sh
FAMILY_PORT=6533 node mobile/test/family-native/server.mjs
adb reverse tcp:6533 tcp:6533
adb shell am start -n works.nessie.pagesprobe/works.nessie.chat.PagesProbe \
  --es path /family/calendar --es familyOrigin http://127.0.0.1:6533 --es familyToken parent
```

From Git Bash set `MSYS_NO_PATHCONV=1` first: without it the address is
rewritten into a Windows path and the probe opens an empty screen.

Walk by hand on a phone and a tablet, as each of the three people:

- `/family/calendar` as `parent`: seven days from today with a count on each
  day, a notice where one person has two things at once, Add without choosing
  who refuses with "Choose who it's for", then "Added" with Undo, and a
  person's name narrows the week to theirs. A tablet shows the days in
  columns.
- `/family/calendar` as `tom`: "My week", no choice of person. As `mia`: "My
  day" with Now, Next, Tomorrow and Ask a grown-up.
- `/family/lists`, then Shopping: add an item, tick one (it folds under
  "Got"), open one.
- `/family/chat`: the family chat first, then people and helpers.

The server prints each request, so a change that did not reach it shows there.
