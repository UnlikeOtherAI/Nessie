# Instance announcements and News

The platform super-admin manages both publication types at **Admin → Advanced →
Announcements** (`/admin/advanced/announcements`). The page has **Strip** and
**News** tabs. This is instance-wide content: it is shown to every signed-in
account regardless of its organisation or selected team. The API checks the
existing, out-of-band `User.superAdmin` platform entitlement on every write;
organisation owner/admin roles do not grant access. These records contain no
UOA-owned profile or membership data.

## Strip

The operator writes a short plain-text message, optionally gives it an internal
path (for example `/projects`) or an HTTP(S) link, and switches it on. The
entire text area is the link. The strip stays at the top of the authenticated
app, before the global top bar, page or mobile menu. On Windows and Linux,
the authenticated shell sits above the frame's background drag layer so its
link and X receive clicks in that original position. Plain banner text and
the top bar's existing empty zones are explicit drag regions; window controls
keep their own higher layer. Its X stores the current revision in that
device's local storage. Closing it on one device does not close it elsewhere;
editing creates a new revision that can be shown again. The editor saves as it
changes — the text and link when each is left, **Show this banner to
everyone** when it is pressed — so a revision is one committed change, never
a keystroke. A dismissed revision has no retrieval surface for the reader.

## News

The operator writes a header with text, an image, or a YouTube link, optionally
combining them. Images can use a public URL or an uploaded PNG, JPEG, WebP or
GIF (up to 5 MB). A header-only draft can be saved, while a published article
needs at least one content item. Uploaded images are stored once per article and
served only to signed-in readers after publication. News is a chronological
article list with the shared Previous/Next and page-size controls. The archive
reads one bounded article page (25 by default, 100 maximum), including the
bodies displayed on that page in the same response. There is no per-article
request fan-out. The publication sequence orders pages, so publishing an old
draft does not strand it behind its creation date. Editing a publication
refreshes its body through the page read without creating another publication.
If an article has a YouTube link, its image (or YouTube thumbnail)
is a preview button. The YouTube player is loaded only when the reader taps it.
The editor keeps the selected article in the page URL so returning from News
restores the article being edited. An article that exists saves as it changes:
its fields when each is left, an image when it is picked, **Published for
everyone** when it is pressed; its dialog has Delete and Close. A new article
exists once **Create article** is pressed.

**News** is in the account menu. On a single-column mobile layout it opens a
full page with the navigation framework's Back to the actual origin. On wider
layouts it opens the shared Dialog over the current page, so closing it leaves
that page in place. The Dialog suspends native iPad list-column chrome while it
is open; the channel creation control cannot float above News. The same reader
component renders in both presentations.

Each account has one `platform_news_read_states` row across all organisations
and devices. `last_seen_publication_version` records the latest publication
visible when News is opened. The account-menu counter counts published articles newer than that
marker and clears after opening News. A new publication increments it. Editing
an existing published article does not create a new publication; unpublishing
removes it from the feed; republishing gives it a new publication number. There is no per-organisation alert fan-out or copied
news message. The account-keyed query never reuses a previous account's
notification state during a sign-in switch. The `notifications_muted` toggle on the News reader suppresses
the small in-app toast and avatar dot, while retaining the menu counter. The
toast opens News when tapped. The shell polls the body-free attention projection every 30 seconds and also
refreshes on focus. It contains only the newest publication id/title/version,
unread count and mute preference, independent of archive size. The owning
reader refreshes its bounded article page on the same cadence. Read and mute
acknowledgements refresh only attention state, so they do not transfer the
article page again. Opening the
first page acknowledges the publication version actually returned there; a
publication arriving between that read and acknowledgement stays unread.

## Routes and storage

- `GET /api/announcements/banner`: active strip for a signed-in human.
- `GET /api/news/attention`: the account menu and global notification bridge
  share one compact, body-free read.
- `GET /api/news/archive`: one page of published articles, including their
  displayed bodies, with the shared pagination envelope, bounded `limit`,
  opaque publication cursor and forward/backward direction. Drafts are absent.
- `POST /api/news/read` with `throughVersion` from the visible first archive
  page, and `PATCH /api/news/preferences`: account read marker and notification
  preference. The legacy `GET /api/news` feed envelope remains for older open
  browser bundles; current shell and reader consumers use the compact routes. A publication arriving between the feed request
  and read acknowledgement stays unread.
- `GET /api/news/{id}/image`: an authenticated published article's uploaded
  image. Draft images are not readable from this route.
- `GET /api/platform/announcements`, `PUT /api/platform/announcements/banner`,
  the create/update/delete `/api/platform/announcements/news` routes, and
  `POST /api/platform/announcements/news/{id}/image`: super-admin-only editing.
- `platform_banners` has one `current` row. `platform_news_articles` contains
  drafts and published articles. `platform_news_images` holds the optional
  uploaded image bytes, cascading with its article. `platform_news_read_states` is keyed by the
  stable local user id (which is bound to UOA subject on an SSO install).

Publication and read state are database-backed so they survive restarts and
sync between a person's devices. Strip dismissal is deliberately local storage
only. News content is plain text, and server validation limits URLs to internal
paths, HTTP(S) images, and YouTube video identifiers; the reader never renders
operator text as HTML.

The headless `pnpm --filter @nessie/admin test:e2e:announcements` suite drives
two accounts on an isolated install, uploads a preview image, checks the desktop
dialog and phone page, and verifies that an iPad shell retires the channel
creation column while News is open.

The headless `pnpm --filter @nessie/admin test:e2e:announcement-strip` suite
uses the authenticated app with mock API responses and the desktop shell's web
contract. It verifies pointer dismissal, dismissal after reload, a new revision,
keyboard dismissal and the strip link on Windows, Linux, macOS, web and phone
layouts. Screenshots are saved outside the checkout under
`~/.nessie/testing/announcement-strip` (override with `ANNOUNCEMENT_STRIP_SHOTS_DIR`).
It also pins the original banner position and checks that window controls and
the plain-text drag area remain reachable. This checks browser hit targets;
it does not build or launch native binaries.
