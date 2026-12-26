# Design studio

How a person designs a website or a wireframe in Documents by describing it.
Two kinds of document use it: an HTML file, and a wireframe package
([wireframe packages](../plans/2026-11-04-wireframe-packages.md)). The person
writes to the **Web Designer** (the global agent `wireframe-designer`) beside
the page and watches the page change while the answer is still being written.

The tools, their authority and the private conversation are in
[document agent editing](document-agent-editing.md#the-designers-conversation).
This file covers what the studio adds.

## Ways in

| From | To |
| --- | --- |
| **Create** → **Website**, in the browser and the desktop app | Docs with the New website dialog, `/knowledge-base?new=website` |
| Docs → **New** → **Website** or **Wireframe**, on every platform | The same dialog in the open folder |
| An HTML file or a wireframe | The studio, for anybody who may edit it |

The dialog asks what the page is for and, for a website, takes the person's
photos. **Design it** makes the document, saves the photos beside it, opens it
and sends the brief as the first message, so the first thing a person sees is
their page being drawn. A photo that cannot be saved does not stop the page: a
message says it is missing. **Start empty** opens the page with starters instead.
On a page with nothing on it, **Try it**, **Point & ask** and **Edit text** are off.
A page that only its own script draws is not such a page: it says so and offers **Try it**.
The phone and tablet apps ask the same in a sheet over the folder (`DocsDesignCreate`,
`DocsDesignStart` in Swift and Kotlin). The app's JavaScript makes the empty page
(`startDesign`), so its name and its first text are the ones the browser would give it.

## The first step is the change

A turn sent from the studio names its document in the message's
`wireframeContext`. `openDesignTurn` reads that document before the model is
asked anything and loads the designer's tools, so the model's first step can be
the edit. The read is an ordinary recorded tool call. Nothing can be shown while
the model thinks, so the designer runs at Quick thinking (`GlobalAgentBlueprint.thinking`)
and its prompt keeps drafts out of its thoughts. The pathless wireframe read ends
with `next`, which says the same where the model is about to start. The context may
also carry

- `target`: the part of the page the person pointed at, by the name they see
  and as the file writes it. It is what "this" in the message means.
- `pictures`: names of the files they added, saved beside the page.

## What a page is made of

The designer writes what is this one page's own and the platform supplies the
rest, so the page is finished sooner and nothing shared can be copied wrong.

| Part | Where it is kept | Who writes it |
| --- | --- | --- |
| The shared style: measures, type scale, buttons, forms and the parts (`.first`, `.poster`, `.wide`, `.split`, `.row`, `.tiles`, `.lines` …), with how each folds on a phone | `WEB_PAGE_BASE_CSS`, `packages/knowledge/src/web-page-base.ts` | The platform, into the page's empty `<style id="base">` |
| Colours for the page, for `.deep` and for `.band`, and the two typefaces | The page's own `<style>` | The designer |
| Which parts, in which order, the words and the pictures | The body | The designer |
| Addresses of hosted pictures and fonts | `web-page-addresses.ts` | The designer writes `{pictures}` and `{fonts}`; the platform puts the address in |

- **One way to draw it.** `drawDesignedPage` fills in the style and the addresses
  for the live draft and for the save, so what is watched is what is kept.
- **The designer reads it folded.** `html_file_read` gives the designer the page with an
  empty `<style id="base">` (`foldWebPageBase`), and an edit puts the saved text back
  (`unfoldWebPageBase`), so a small change never brings a newer style along. Everybody
  else reads the file as it is.
- **The page's own rules win.** The shared style is a cascade layer. A page made
  before it, or by hand, has no `<style id="base">` and is left as it is.
- **The method is `WEB_PAGE_CRAFT`** (`packages/team-admin/src/web-page-craft.ts`):
  what to decide before writing, how each part is written, which typefaces go
  together, what each sample picture shows. It grew out of Google's
  [Stitch skills](https://github.com/google-labs-code/stitch-skills) (Apache-2.0).
- **A draw keeps sites apart.** Asked to choose, a model gives every business the
  same first screen. The read of an empty page therefore carries `draw`
  (`webPageDraw`): an order in which to try the openings and the large sections, and
  which pairing of typefaces to take. The designer takes the first that suits the
  business, and what the person asked for comes before it. The order depends on the
  page's id, so a second attempt is not a different site.

### What a save checks

`settleDesignedPage` runs only for the designer's own saves.

- **`mended`.** In a page written whole, a colour whose text cannot be read (under
  4.5:1) is moved a shade until it can. In a smaller change the colour may be the person's
  own choice, so it is only pointed out.
- **`repair`.** What a visitor would trip over and only the designer can put right: a
  link to nothing, a picture or font that does not exist, the same picture twice, a page
  without its style, rules that undo how it folds. Only faults that this save brought
  are named. The designer mends them in one more save, and never refuses the first.
- **`draftRevision` goes with every edit.** It changes with each save while `versionId`
  may stay. An edit that leaves it out is told so, not that somebody else saved.

### Fonts and pictures

Nessie serves both itself: `newsletter-fonts/` and `newsletter-stock/` in the app's
public files, listed in `newsletter-hosted-fonts.ts` and `newsletter-stock-captions.ts`
(`@nessie/schemas`) and shared with [newsletters](newsletter.md). The captions are all the
designer knows about a picture, so they have to say what is in it. The preview, **Try it**
and a shared page are sealed, so `html-file-assets.ts` brings the files in; the preview
needs `blob:` in `style-src` and `font-src` of the app's CSP for that. A downloaded page
fetches them from the app's own address (`NESSIE_NATIVE_ADMIN_PUBLIC_URL`), which is why
`/newsletter-fonts/` answers any origin.

## The page's live draft

`html_file_edit` and `wireframe_package_edit` are watched while their arguments
are still being produced. `createPageDraftRecorder` decodes the arguments,
opens the page with the tool's own checks, and sends each change as a
`page.draft` frame on the page's live lane (`GET …/pages/:pageId/live`). The
rules:

- **The tool is the only writer.** A draft never touches the document. When the
  run ends without a save the page goes back to what is saved.
- **Nothing leaves before admission.** `openDesignDraft` applies the tool's
  authorisation first. A turn that may not save into a page previews nothing in it.
- **The page is the turn's until the call names one.** Some models write the text
  first and `pageId` last. Until then the change is shown in the page the turn was
  sent from, past the same checks. A call that then names another page stops there.
- **Numbered frames and a snapshot.** Each splice has a `seq`.
  `knowledge_page_live_drafts` holds the text up to a `seq` for whoever joins in
  the middle or misses a frame (`GET …/live-draft`, behind the lane's own read
  gate). A row that has been silent for 90 seconds is hidden, and a sweep
  deletes it.
- **`end` names the revision that was saved**, or null. The reader keeps the
  draft on screen until the saved text has arrived, so nothing flickers back.
- **Large text goes in top-level string parameters.** Many model services hold
  a list or an object back until it is complete and stream only strings. That is why
  `wireframe_package_edit` takes whole files in one string, `files`, each after
  a line `=== content/pages/home.yaml`, and keeps `operations` for find-and-replace,
  deletes and the style. A design tool that takes its text in a list is not live.
- **A refused change stays on the page** until its correction is being written,
  so the person never drops back to an empty page in between.
- **A refused wireframe is kept.** When the YAML does not validate, the text
  stays with the run, and the next call may carry only the corrected files or
  edits (`changeToSave`). It still validates as a whole before it saves, and a call
  saves without what was kept only when it writes every file that was. An edit
  of words that a file written in the same call no longer has refuses nothing;
  the result names it.
- **A slip that can mean only one thing is not refused.** A node in braces that
  also has lines of its own, or lost a brace, gets lines of its own
  (`settleNodeLines`, for the draft and the save alike). A first file without its
  `===` line is placed by its `documentType` and `id` (`placeOf`). The empty home
  page a wireframe starts with goes when the design has no route to it
  (`withoutEmptyStart`). Anything that could mean two things is still refused.
- **One unreadable file holds up no other.** While a wireframe is written, a
  finished file with a slip in it stands as it was last drawn, and the pages after
  it are drawn as they come (`drawWireframeDraft`; `WireframePlayer.follow` in the apps).

In the browser `useLiveDraft` holds the text and `morphDocument` changes only
what differs on the page, matched by id or by tag and class. Images, scroll
position and what did not change stay as they were. The preview follows the
writing until the person scrolls, and **Follow** takes them back. It follows what
has a place on the page: a section's own `<style>` is not followed, and half a tag
that lays out shorter does not move the page back up. A wireframe
draws whole lines only, and moves to the page being written until the person
opens another.

## On the page

- **Point & ask.** Pressing a part of the page puts it in the message box as a
  chip. The arrow on the chip takes the part around it, and Escape ends pointing.
  With the keyboard the arrows go from part to part and Enter chooses.
- **Back belongs to the app.** Following the writing, a link inside the page and a
  redrawn **Try it** leave no step in the browser's history. A shared page has no
  app around it, so there Back goes through the parts that were opened.
- **Typing in the code is left alone.** From the first key until the person leaves
  the editor no draft takes the text's place, whatever has been saved meanwhile.
- **Undo and Redo** are worked out from the saved versions (`stepsFrom`,
  `GET …/steps`). Going back saves the older content as the newest version, so
  nothing is lost and everybody sees the same page. They go through the version
  restore route and its checks. A person's own typing saves itself every second
  or so, and one sitting of it is one step: the first save of a sitting keeps the
  version before it, and leaving **Edit text** or **Code** ends the sitting.
- **A message shows what it was about.** The part that was pointed at and the
  pictures that came with it are drawn over the message from its
  `wireframeContext` (`DesignSubjectNote`), so "make this shorter" still reads
  right a day later.
- **Pictures** are pasted, dropped or chosen in the message box and saved as
  files beside the page, under plain names the page can use.
- **An answer is seen with the chat put away.** It names what the designer made
  up, so it shows in a strip under the design (`DesignReply`) until the person
  opens the chat or closes it. Meanwhile the studio reports that conversation as
  the one in view (`useReportDesignChat`), so it does not also ring as a new message.
  Somebody who opens the page while the designer is at work asked elsewhere: for them
  it rings.
- **Forms send nothing** in a preview, in **Try it** or on a shared page. The
  page says so when one is sent, the share dialog says so before a link is made,
  and the designer says so once, with the save that first puts a form on the page.
- **Preview frames are sealed.** The page that is being changed has
  `allow-same-origin` and no scripts. A page that runs its scripts has no
  same-origin access. A wireframe runs only the engine's `runtime.js`. Links to a
  file beside the page open that document. Outside links open a new window.

## Platforms

The browser and the desktop app show the studio described above. On a narrow
screen the chat and the page take turns, and the page comes forward while it is
being drawn.

The iPhone, iPad and Android apps have no web view. They draw the page themselves
([pages made elsewhere](mobile-design-system.md#pages-made-elsewhere)) and open the
whole conversation with the designer as an ordinary chat:

- A website or a wireframe starts from a brief, ideas and up to eight photos.
- The page has the screen. Above a website is only **Preview** and **Code**, with **Edit with
  agent** floating over its end; above a wireframe is one row with its page and **Edit with
  agent**. Everything else, with **Cards** and **Lines**, is in the ⋯ menu under **Details**
  (`DocsDesignDetails`). Until the designer has begun, the screen says so in place of the
  empty page.
- **Edit with agent** asks for the change over the page (`DocsDesignAsk`), so the person
  watches it being drawn. The words go into the same private conversation. While the answer
  is owed the button says **Working…**; the answer is then shown over the page, with a way
  to the chat. `DocsDesignTurn` reads it from the thread every two seconds while the page is
  open: the last thing the designer said, once no run is left in the thread. An answer shown
  there in full is marked as read, so it does not wait in Channels.
- The page is drawn while it is being written. `DocsLiveDraft` listens for `page.draft`
  on the page's lane and reads the snapshot at most every half second. It keeps the
  draft until the revision that `end` names has been read.
- A wireframe opens the page that is being written, until the person opens another.
- The page is drawn with the phone's own typefaces, and its scripts never run.
- Not there: pointing at a part, Undo and Redo, the code beside the page, following the
  writing down a long page, and the Website row in the create button over Channels.

## Checks

`admin/test/{html-design,html-page-files,entry-document-csp,live-draft-store,wireframe-draft,wireframe-pages}.test.ts`,
`worker/src/run/execute/{page-draft,page-draft-source,page-draft-writer,design-turn}.test.ts`,
`worker/src/run/pa-tools/{design-html,html-file,wireframe-change,wireframe-package,written-files}.test.ts`,
`packages/knowledge/test/{web-page,page-steps,page-steps-db,wireframe-guide}.test.ts`,
`packages/team-admin/test/web-designer-prompt.test.ts`,
`packages/schemas/src/__tests__/wireframe-node-lines.test.ts`,
`mobile/src/core/drawing-{html,html-file,wireframe}.test.ts`, and the
`knowledge-html` and `wireframe-packages` Playwright suites. A change to the
prompt, the tools or the draft is also tried in a real conversation, timing the
first change on the page. A change to the method or the shared style is tried on
several unlike businesses, one of them not in English, and the pages are looked at
side by side at 1440, 768 and 375 pixels.
