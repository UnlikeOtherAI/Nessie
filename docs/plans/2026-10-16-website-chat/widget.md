# The widget — `@nessie/website-chat`

Status: built here, 16 October 2026. The package is `packages/website-chat/`.
It depends on nothing but `@nessie/schemas` for its types; no framework,
no CSS framework, no icon library. Everything it draws is its own.

## One package, three callers

| Caller | Entry | Transport |
| --- | --- | --- |
| A customer's website | `dist/chat.js` (the loader, an IIFE) | `createApiTransport` against the API origin the script came from |
| The Nessie landing page (`web/`) | `mountWebsiteChat` from the package | the API transport with `VITE_NESSIE_CHAT_KEY`; the demo transport under `?chat=demo` |
| The admin's live preview | `mountWebsiteChat` with `placement: 'container'` | the demo transport, driven by the preview's state strip |

```ts
export type WebsiteChatTransport = {
  config(): Promise<WebsiteChatPublicConfig>
  start(input: WebsiteChatStartInput): Promise<WebsiteChatConversation>
  resume(conversationId: string, visitorToken: string): Promise<WebsiteChatConversation | null>
  send(conversation: { conversationId: string; visitorToken: string }, input: WebsiteChatVisitorMessageInput): Promise<WebsiteChatMessage>
  /** Resolves with the events after `cursor`, waiting up to `waitMs` for one. */
  events(conversation: { conversationId: string; visitorToken: string }, cursor: string | null, waitMs: number):
    Promise<{ events: WebsiteChatEvent[]; cursor: string | null }>
}

export type WebsiteChatMountOptions = {
  /** Where the widget lives. `viewport` fixes it to the page corner; `container` positions it inside `host`. */
  placement: 'viewport' | 'container'
  host?: HTMLElement
  config: WebsiteChatPublicConfig
  transport: WebsiteChatTransport
  /** The page the visitor is on, for `start`; the loader passes its origin and path, never its query or fragment. */
  pageUrl: string
  /** Remembers the conversation in this browser under the key; `false` for previews. */
  storage?: Storage | false
  /** Overrides `appearance.language`; the preview passes the admin's language. */
  language?: string
  onEvent?: (event: { type: 'opened' | 'closed' | 'started' | 'sent' | 'error'; detail?: unknown }) => void
}

export type WebsiteChatHandle = {
  open(): void
  close(): void
  /** Re-renders with new appearance or intake: the preview calls it on every autosave. */
  update(config: WebsiteChatPublicConfig): void
  /** Preview only: jumps to a state without a transport round-trip. */
  show(state: 'closed' | 'form' | 'chat' | 'handover' | 'resolved' | 'offline'): void
  destroy(): void
}

export const mountWebsiteChat: (options: WebsiteChatMountOptions) => WebsiteChatHandle
export const createApiTransport: (input: { apiOrigin: string; key: string; fetch?: typeof fetch }) => WebsiteChatTransport
export const createDemoTransport: (input?: { script?: DemoScript; replyDelayMs?: number }) => WebsiteChatTransport
```

The loader (`src/loader.ts`) reads `data-key` from `document.currentScript`,
takes the API origin from its own `src`, refuses to mount twice, fetches
the config, mounts with `placement: 'viewport'`, and exposes
`window.NessieChat = { open, close, setI18n, destroy }`. A config the API refuses
(unknown key, origin not allowed, chat turned off) mounts nothing and logs
one `console.info` line naming the reason, so the person installing it sees
why — never an alert, never a broken bubble. A mounted widget that any
request finds `WIDGET_TURNED_OFF` destroys itself, so the switch reaches
open pages too.

## What it looks like

**Show on** in **Make it yours** selects mobile, tablet and desktop independently.
All three are enabled for new and existing widgets. Mobile means a viewport
below 768 CSS px, tablet is 768 to below 1024 CSS px, and desktop starts at
1024 CSS px. An empty selection hides the widget everywhere. Resizing or
rotating into a disabled group hides the host, closes the panel and stops
polling; it keeps the draft and conversation. Returning to an enabled group
shows the closed bubble and resumes its conversation watch. Programmatic
`open()` cannot reveal a hidden chat. Container previews stay visible so the
design remains editable. This is a presentation setting, not an API access rule.
The selection travels as `appearance.devices` through the existing revisioned
save and public config; no database migration is needed.

Everything renders inside one host element with an open **shadow root**,
so the page's CSS cannot reach the widget and the widget's cannot leak. The
stylesheet is a constructed `CSSStyleSheet` the shadow root adopts
(`render-shell.ts`), not a `<style>` element: a page whose
Content-Security-Policy forbids inline styles refuses a `<style>` element
and the widget falls apart over the page, while an adopted sheet is CSSOM,
which the policy does not govern ([api.md → Threats](api.md#threats)). A
browser without constructable stylesheets (Safari before 16.4) gets the same
text as a `<style>` element.
The host is `position: fixed` at the configured corner and `offset`, with
a `z-index` of 2147483000. In `container` placement the host is
`position: absolute` inside the given element.

**The bubble.** A button, `size` → 48 / 56 / 64 px. `circle` is round;
`rounded` has a 14 px radius; `pill` is the same height with the label
beside the mark and 18 px side padding. Fill is `accent`; the mark and
label are white, or the near-black `#0b172a` when the accent is light
(relative luminance over 0.55), so a yellow bubble is still readable.
Shadow `0 8px 24px rgba(11,23,42,.18)`; hover lifts it (`translateY(-1px)`,
a deeper shadow); focus is a 3 px ring in the accent at 35 % over a 2 px
white gap. Open, the mark crossfades to an × and the accessible name
becomes the widget's "Close chat". A message that arrives while the panel
is closed draws a 10 px dot in `#ff2e8b` on the bubble's upper edge and
announces itself politely.

**The marks** (`WEBSITE_CHAT_MARKS`), drawn as 24×24 outline paths at a
2 px stroke: `chat` (a speech bubble), `help` (a circle with a question
mark), `message` (an envelope), `sparkle` (a four-point star), `headset`,
`wave` (a hand). An emoji mark is the emoji at 26 px.

**The panel.** 380 × min(600 px, 100vh − bubble − 2·offset − 12 px),
anchored above the bubble on the same side with a 12 px gap, 16 px
radius, the shadow `0 24px 64px rgba(11,23,42,.24)`. Under 420 px of
viewport width it is the whole viewport (`100vw × 100dvh`, no radius) with
its own close control in the header; the bubble hides underneath. It
opens scaling from the corner (0.96 → 1) and fading over 160 ms;
`prefers-reduced-motion` makes both instant.

- **Header**, 64 px, on `accent` (dark theme: `#141a2b`): the responder's
  picture (the agent's avatar, else the team's initial on a translucent
  disc), `title` in 16 px semibold, and a status line in 13 px at 80 %:
  "Answers right away" when an agent replies automatically; "Usually
  replies within a few minutes" when people do; "Leave a message and we'll
  get back to you" when `availability` is `leave_message`.
- **AI disclosure**, directly under the header whenever an agent is
  answering (before the first message when the config names an automatic
  agent, then whenever the conversation's handling is `agent`): "You're
  chatting with an AI assistant. A person from the team can take over." in
  12 px on the team grey, wrapping rather than truncating, and named as the
  panel's `aria-describedby`. It is the widget's own words in every
  language and no setting hides it; a person taking over, or a panel taking
  a message for later, removes it.
- **Body** scrolls. It begins with the `welcome` text as the responder's
  first message. Consecutive message runs have a 12 px vertical gap. The
  visitor's messages sit right, on `accent`, white
  text; the team's sit left on `#f1f3f7` (dark: `#232646`) with a 12 px
  name above the first of a run and a 24 px picture beside it. Times are
  11 px under a run, in the visitor's locale. A typing indicator is three
  bouncing dots in a team bubble. A system line ("Jana joined", "Handed
  over to the team") is centred, 12 px, muted.
- **Pre-chat form** (when `intake` asks for anything): a card at the top
  of the body before the first message is sent — Name and Email fields
  with "optional" in the label where they may be skipped, the consent
  tick box with its sentence and a "Read them" link when `url` is set,
  and the composer below it. Sending the first message submits the form
  with it; a required field left empty, a malformed email, or an unticked
  required consent shows its one-line reason under the field and keeps the
  message. An agreement carries the sentence beside the tick box
  (`consentText`), and when the server answers `CONSENT_CHANGED` (the team
  rewrote the sentence after the page loaded) the widget fetches the config,
  shows the new sentence unticked with "The terms have changed. Please read
  them and agree again.", and keeps the message and the other answers
  ([api.md → Starting](api.md#public-routes)). After the first message the
  form is gone and the fields are remembered for this conversation.
- **Composer**, 56 px at rest: a textarea that grows to five lines,
  Enter sends and Shift+Enter breaks a line, a round send button in
  `accent` at the right that is disabled while empty or sending. A
  counter appears at 1800 characters and the field refuses more than
  2000. A send that fails keeps the text and shows "Couldn't send ·
  Retry" under the field.
- **Footer**: "Powered by Nessie" in 11 px linking to nessie.works, when
  `poweredBy` is on.
- **Resolved**: the composer is replaced by "This conversation was
  closed." and a "Start a new conversation" button. **Hand-over**: a
  system line, and the header's status line changes with `handling`
  ("A person will continue here"). **Offline** (`leave_message`): the
  header says so, the form asks for the email as required so the team
  can answer, and the body ends with "We'll reply by email."

Colours are the accent, white, the two greys above and the near-black;
`theme: 'auto'` follows `prefers-color-scheme`. The widget's type is the
page's `system-ui` stack at 15 px, so it never loads a font.

## Accessibility

The bubble is a `<button aria-expanded aria-controls>`; the panel is a
`<section role="dialog" aria-modal="false" aria-label={title}>` whose
focus moves to the composer on open and back to the bubble on close;
Escape closes it; the message list is `aria-live="polite"`; every control
is at least 44 px on a coarse pointer; contrast on the accent is checked
at mount and the text colour flips as described. The form's errors are
tied to their fields with `aria-describedby`.

## Words

The same resolver handles the live widget and the admin preview. Its built-in
words remain in `src/words.ts` (en-GB, en-US, cs, de, fr, it, es). With automatic
language it uses an explicit mount language or website adapter locale, then
`document.documentElement.lang`, then browser preferences. A configured fixed
language takes precedence over the adapter and page. Locale parsing uses BCP 47
canonicalisation, never interpretation of message content.

**Admin → Client tools → Channels → a website chat → Languages and translations**
is the home and doorway. The owner chooses **In Nessie** or **On my website**.
The former stores translations by locale in `appearance.localization`; the
latter stores a key for each text slot. Both cover button text, heading, welcome,
consent, field labels, placeholder, status, validation and recovery messages.
The AI disclosure stays mandatory and uses the built-in catalogue. Additional
locales can be entered by tag (up to 30 saved locales); unsupported built-in
languages use the configured fallback. Text limits match their original slots.

Nessie text resolves region → base language → configured fallback → original
content/built-in words. Blank editor fields remove an override. In website mode,
a valid host translation takes precedence; unavailable keys, blank results,
key echoes, exceptions and oversized values retain Nessie text. Everything is
rendered as text, never as HTML. No i18n library is detected or injected.

The host supplies `window.NessieChatI18n = { locale, translate(key, locale, values) }`
before the async script, or calls `window.NessieChat.setI18n(adapter)` after its
catalogue loads. The loader retains an adapter supplied while config is loading.
A website language switch calls `setI18n` again; an HTML `lang` change is also
observed. Framework imports stay on the website. The editor's connection example
uses i18next `exists`, `t` and `languageChanged`; Vue I18n, FormatJS and server
catalogues can implement the same synchronous plain-text function. Async
catalogues load first, then call `setI18n`. Pass `values` to the library’s
interpolator: the joining-person message carries the `{name}` placeholder.
The browser imports only the schema package’s pure `website-chat-locales`
subpath; validation and unrelated server schemas stay out of `chat.js`. The preview selects a language and
shows Nessie text; website keys are verified on the installed site.

Changing language preserves the open panel, conversation, entered name/email
and message draft. A different displayed consent sentence clears its checkbox.
Submission sends both the displayed sentence and original `consentSourceText`.
The server refuses changed source terms and, for Nessie translations, any text
that differs from the saved locale/fallback translation. Website-managed consent
requires explicit website mode and a consent key; its displayed text is recorded
as supplied by that owner-controlled catalogue. The server does not authenticate
that third-party catalogue's wording. A remembered agreement only ticks a box
beside the same displayed words.

Existing widgets without `localization` retain the team's automatic welcome
translation policy. The public transport requests the page locale before the
browser locale. Explicit localization settings replace this automatic welcome
translation, avoiding two independent owners for the same text.

Local verification is in [website chat translations](../../testing/website-chat-translations.md).

## Memory in the browser

`localStorage['nessie-chat:' + key]` holds `{ visitorId, conversationId,
visitorToken, name, email, consentAcceptedAt, consentText }`. A remembered
agreement ticks the next conversation's box only beside the same sentence.
The page that hosts the widget can read all of it
([api.md → Threats](api.md#threats)). On mount the widget
resumes the conversation when there is one; a `resume` that answers
`null` (closed and gone, or the token refused) clears it. Previews pass
`storage: false` and remember nothing.

## The wire the API transport speaks

See [api.md](api.md) → "Public routes". The transport sends no cookies
(`credentials: 'omit'`), carries the visitor token as
`Authorization: Bearer`, and long-polls `events` with `waitMs` 25 000
while the panel is open and 20 000 every 60 s while it is closed.

## Tests

`pnpm --filter @nessie/website-chat test` (node, `tsx`): the state
reducer (form → chat → handover → resolved, the unread dot, a form sent
back), who the panel says is answering (the AI disclosure's cases), what
the browser remembers of an agreement, the demo transport's script, the API
transport's request shapes against a fake `fetch`, the words table, the
loader's double-mount guard, and the contrast rule. Rendering is proved by
the admin fixture and the landing page pictures (`web/e2e/website-chat.mjs`
also asserts the disclosure in each state), not by a DOM test.
`pnpm --filter @nessie/website-chat check:csp` builds `chat.js` and loads it
in headless Chromium on a page with `style-src 'self'` and no
`'unsafe-inline'`, failing on any violation or an unstyled bubble; it is a
local check, never part of CI.
