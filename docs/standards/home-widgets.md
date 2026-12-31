# Home Screen widgets

A person describes a widget ("my next meeting over a painted sunrise") and Nessie draws it for their iPhone or iPad Home
Screen. It can show anything the Nessie app can read as that person, over a background that is drawn (SVG), painted
(an image model) or both, in every size iOS has.

Home: **Settings › Home Screen widgets** on iPhone and iPad (`/settings/home-widgets`). Doorways: the account menu, and
a tap on a widget nobody has chosen yet. The web and Android do not have it, by Ondrej's decision of 31 December 2026.
Nessie Family does not have it either.

## The design is a document

`packages/schemas/src/home-widgets.ts` is the contract: name, ink, background, up to six reads, sample values, and a
layout for small, medium and large (extra large falls back to large). A resize on the Home Screen picks another of
them, so each size is laid out for itself and none is a scaled copy.

- A design is kept in people's iCloud and outlives the app that made it. Add optional fields and node types; never
  rename or remove one.
- It names the data and never holds it. `sample` is invented and shown before anything is read.
- Drawings are a safe subset of SVG (`home-widget-svg.ts`) that `NessieVectorDocument` draws natively. They stretch as
  their `preserveAspectRatio` says. A painted picture is cropped around its `focus`.
- An extension has 30 MB of memory, which is what the limits on nodes, drawings and picture size are for.

## Who may see what

- A read is one of Nessie's own MCP read tools, or one of `own-sources.ts` (agenda, tickets, approvals, dashboards),
  run as the person with read scopes only. It passes the same section, supervision and record checks as the app
  (`reader.ts`). A design cannot write anything, whatever it says.
- `values` and `rows` are JMESPath over the tool's answer. The server keeps only those values; the phone never gets the
  rest.
- The extension has no sign-in. When the app opens it registers the device's reads (`PUT …/home-widgets/feed`) and gets
  a random key, stored on the server as a hash. The key reads those stored reads and nothing else.
- The feed ends with the sign-in it was made with (7 to 30 days), a sign-out, or leaving the organisation. Each read
  admits the person again. After a refusal the extension deletes its key and the values it kept.

## Where things are kept

| What | Where |
| --- | --- |
| Designs and painted pictures | The person's private iCloud container, copied to the app group on each device |
| Last values, for when the phone is offline | The app group on that device only |
| The feed key | The Keychain group the app and its extension share |
| The reads of a device | `home_widget_feeds` in the database |

iCloud never gets team data. The last change to a design wins; a deleted one leaves a marker for 180 days, so an older
device cannot bring it back. Signing out removes that person's widgets from the device and leaves iCloud alone.

iOS does not sync which widgets stand on a Home Screen. On another device a person opens Nessie once in the team, and
then adds the widget there.

## The designer

`POST …/home-widgets/design` is a chat with one model (`designer.ts`, its instructions in `designer-guide.ts`). It tries
reads as the person before it uses them, paints through Ledger, and hands over a design only once it passes the schema.
The person sees every version with their own values. Nothing is kept until they save.

## The extension

It is the `live-progress` extension ([live progress](live-progress.md)), so there is no second App ID. The files in
`mobile/modules/nessie-chat/ios/HomeWidgets/Shared/` are compiled into both the app and the extension: the preview and
the Home Screen are drawn by the same code. iOS decides when a widget may read again; Nessie asks every 20 minutes and
at midnight.

Its App Store profile needs the **App Groups** capability with `group.<bundle id>.dictation`
([TestFlight](../publishing-apple-testflight.md)).
