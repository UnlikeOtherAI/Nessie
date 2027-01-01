# Home Screen widgets

A person describes a widget ("my next meeting over a painted sunrise") and Nessie draws it for the Home Screen of
their iPhone, iPad or Android device. It can show anything the Nessie app can read as that person, over a background
that is drawn (SVG), painted (an image model) or both, in every size a Home Screen has.

Home: **Settings › Home Screen widgets** in the iPhone, iPad and Android apps (`/settings/home-widgets`). Doorways:
the account menu, and a tap on a widget nobody has chosen yet. The web does not have it, by Ondrej's decision of
31 December 2026. Nessie Family does not have it either.

## The design is a document

`packages/schemas/src/home-widgets.ts` is the contract: name, ink, background, up to six reads, sample values, and a
layout for small, medium and large (extra large falls back to large). A resize on the Home Screen picks another of
them, so each size is laid out for itself and none is a scaled copy.

- A design is kept on people's devices and in their iCloud, and outlives the app that made it. Add optional fields and
  node types; never rename or remove one.
- It names the data and never holds it. `sample` is invented and shown before anything is read.
- Drawings are a safe subset of SVG (`home-widget-svg.ts`) that `NessieVectorDocument` draws natively. They stretch as
  their `preserveAspectRatio` says. A painted picture is cropped around its `focus`.
- An iPhone's extension has 30 MB of memory, which is what the limits on nodes, drawings and picture size are for.

## Who may see what

- A read is one of Nessie's own MCP read tools, or one of `own-sources.ts` (agenda, tickets, approvals, dashboards),
  run as the person with read scopes only. It passes the same section, supervision and record checks as the app
  (`reader.ts`). A design cannot write anything, whatever it says.
- `values` and `rows` are JMESPath over the tool's answer. The server keeps only those values; the phone never gets the
  rest.
- A widget has no sign-in. When the app opens it registers the device's reads (`PUT …/home-widgets/feed`) and gets
  a random key, stored on the server as a hash. The key reads those stored reads and nothing else.
- The feed ends with the sign-in it was made with (7 to 30 days), a sign-out, or leaving the organisation. Each read
  admits the person again. After a refusal the widget deletes its key and the values it kept.

## Where things are kept

People's designs are never stored in Nessie's API (Ondrej, 31 December 2026). The server sees one only while its
person is talking to the designer.

| What | iPhone and iPad | Android |
| --- | --- | --- |
| Designs and painted pictures | The person's private iCloud container, copied to the app group on each device | The person's shelf of `PersonStore`, on that device only |
| Last values, for when the device is offline | The app group on that device only | The same shelf |
| The feed key | The Keychain group the app and its extension share | `SealedValues`: preferences encrypted with a Keystore key |
| The reads of a device | `home_widget_feeds` in the database | The same table |

iCloud never gets team data. The last change to a design wins; a deleted one leaves a marker for 180 days, so an older
device cannot bring it back. Signing out removes that person's widgets from the device and leaves iCloud alone. iOS does
not sync which widgets stand on a Home Screen. On another device a person opens Nessie once in the team, and then adds
the widget there.

On Android **signing out deletes that person's designs for good**, and a lost phone takes them with it; the screen says
that they stay on the device. The person's Google backup does not have them: everything of a person is under
`noBackupFilesDir`, and one folder of it cannot be let out by a backup rule.

## The designer

`POST …/home-widgets/design` is a chat with one model (`designer.ts`, its instructions in `designer-guide.ts`). It
tries reads as the person before it uses them, paints through Ledger, and hands over a design only once it passes the
schema. The person sees every version with their own values. Nothing is kept until they save. The app says which
`platform` it is, because Android cannot count seconds on a Home Screen.

## Taps

A tap opens a page of Nessie in the widget's team, or an https address the data holds. The person says in the chat what
it should be; without a word the designer links the widget to its data and each row to its item.

- `packages/schemas/src/home-widget-places.ts` lists the pages and the screens that start something (new message, email,
  ticket). It is in the designer's instructions, `taps.ts` refuses a link that is not on it, and a mobile test opens
  every entry on iPhone, iPad and Android. **A new page worth a tap is added there.**
- The schema itself stays lenient about the page, so a design kept for years still opens. An address the app no longer
  has shows the app's own "not found" screen.
- A tap changes nothing: a widget has no sign-in, and its key only reads. It opens the page where the person acts.
- Small on an iPhone has one link for the whole widget (WidgetKit); every other size, and all of Android, has several.

## The iPhone extension

It is the `live-progress` extension ([live progress](live-progress.md)), so there is no second App ID. The files in
`mobile/modules/nessie-chat/ios/HomeWidgets/Shared/` are compiled into both the app and the extension: the preview and
the Home Screen are drawn by the same code. iOS decides when a widget may read again; Nessie asks every 20 minutes and
at midnight.

- What the person picks under Edit Widget is a **text, never an `AppEntity`**: built with Xcode 27, iOS hands a widget
  the default whatever entity was picked (Apple's FB23176939). The iOS module check refuses one.
- A widget nobody picked a design for, or whose design was deleted, shows the one worked on last, and keeps it when another is saved
  (`HomeWidgetStore.standIn`; on Android `HomeWidgetPlaces.standIn`, for each widget).

Its App Store profile needs the **App Groups** capability with `group.<bundle id>.dictation`
([TestFlight](../publishing-apple-testflight.md)).

## The Android widget

`mobile/modules/nessie-chat/android/…/chat/homewidgets/`. Android has one Nessie widget, resizable both ways.
`HomeWidgetChooser` picks its design when it is added and, from Android 12, after a long press. The studio also offers
to add a saved widget, where the launcher allows that.

- RemoteViews cannot draw a design. `HomeWidgetLayout` decides every place, `HomeWidgetPainter` draws it, and
  `HomeWidgetViews` hands the launcher one picture per size with clear areas over the parts that have a link. The
  preview in the app uses the same two. **The layout rules are those of `HomeWidgetFace.swift`: change both together.**
- Launchers have grids of their own. `HomeWidgetSizes` takes the layout that fills a place best and gives it the exact
  room. The pictures of one widget share 1.3 screens of pixels, below the 1.5 at which Android refuses the update.
- A design with colours of its own for dark is drawn twice, and `layout-night` lets the launcher switch without us.
- A picture cannot count. Times that are left are rounded, and `HomeWidgetClock` notes when the first of them changes;
  a job draws the widgets again then, and at midnight.
- `HomeWidgetJobs` reads every 20 minutes with a connection, when Android lets it. A widget whose key ended or whose
  values are a day old shows a small mark and asks to open Nessie.
- Icons are named by SF Symbol. `HomeWidgetIcons` has the nearest one of the Material Icons font, and a dot for a name
  it does not know.
