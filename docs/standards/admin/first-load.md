# Admin first load

The admin's first download holds the shell and nothing else. A screen, a
dialog, a drawer, a tab panel or a message card loads when a person reaches it.
`pnpm lint:admin-first-load` enforces this from the import graph in a few
seconds, so a change that breaks it fails in Lint and names the import.

Read this before adding an import to `admin/src/layouts`, `router*.tsx`,
`providers`, `navigation`, `components/shared` or the conversation screen.

## Why

Every module the entry script imports statically is downloaded and parsed
before anything renders, on every screen, sign-in included. Each feature that
imported one dialog into the sidebar added its whole tree to that download.
The entry grew 16 per cent in 20 days (3.73 MB to 4.33 MB), the size budget
was raised four times, and on 23 November 2026 two pull requests that each
fitted the budget exceeded it together: `main` went red and production stopped
deploying for a 15 kB overage.

A size budget reports the weight after the fact. The import boundary below
stops the weight arriving.

## The two zones

| Zone | Folders under `admin/src/` | Loads |
| --- | --- | --- |
| Shell | `main.tsx`, `router*.tsx`, `providers/`, `bridges/`, `navigation/`, `layouts/`, `components/primitives`, `components/overlays`, `components/shared`, `hooks/`, `lib/`, `facades/`, `i18n/`, `family/shell/`, each family section's `routes.tsx` and `surfaces.ts` | With the first download |
| Feature | `components/features/`, `pages/`, `family/<section>/` | On demand |

Sign-in (`pages/LoginRoute.tsx`, `pages/LoginPage.tsx`, `pages/login/`), the
auth gate (`pages/BootstrapPage.tsx`), the catch-all and the error screen
(`pages/RouteErrorPage.tsx`, which is what a failed load shows) belong to the
shell.

## The rules

1. **Shell.** Nothing reached from `main.tsx` through static imports may
   import a feature module statically. `import()` is always allowed; so is
   `import type`.
2. **Doorway.** Nothing reached from the landing screen
   (`pages/ChannelsPage.tsx`) through static imports may statically import a
   feature module named `…Dialog`, `…Drawer`, `…Sheet` or `…Modal`. A surface a
   person opens with a press loads when it opens.

`scripts/admin-first-load-allowlist.mjs` lists the edges that existed when the
gate landed. It only shrinks: delete a line when its import becomes an
`import()`, and never add one. A stale line fails the run.

```sh
pnpm lint:admin-first-load                                   # the gate
node scripts/lint-admin-first-load.mjs --list                # every current edge
node scripts/lint-admin-first-load.mjs --why admin/src/<file> # which import chain loads a module first
```

## How to load something on demand

Work routes in `router-lazy-pages.ts` use `lazyModule`. It takes the same
module shape as React's `lazy` and shares the `earlyLoad` implementation
with `lazyDoorway`. Register the actual element in `lazyElement`. The sidebar
can then start just the matched screen's import on intent. The router starts
the same import when it commits a new match, including Back. Registering the
initial route tree starts no imports. Access gates still own the first render
and each feature still owns its data reads. The wide rail follows the first
detail specified by `contextualList` when it preloads a section root. A
phone opens the list itself and skips that detail.

For a catalogue of authenticated images, defer the request that obtains the
object URL. Native image lazy loading alone lets the browser defer decoding
but still downloads every blob. App cards use `useSeenInViewport` and keep
the icon mounted once it has appeared.

Use `lazyDoorway` from `admin/src/hooks/lazy-doorway.ts`, not `React.lazy`
directly. It adds a `preload()` that starts the download early and only once,
and it renders at once when the code is already there. Plain `React.lazy`
suspends even over a settled promise, so a preloaded dialog would still show
its fallback, which React holds for about 300 ms: a press would open nothing
for a third of a second.

```tsx
const AddContactsDialog = lazyDoorway(() =>
  import('../../components/features/comms/add-contacts/AddContactsDialog')
    .then((module) => module.AddContactsDialog))

<button onClick={() => setOpen(true)} onFocus={AddContactsDialog.preload}
  onPointerEnter={AddContactsDialog.preload}>…</button>
{open ? <Suspense fallback={null}><AddContactsDialog onClose={close} open /></Suspense> : null}
```

| The shell or landing screen has | Do this |
| --- | --- |
| A dialog, drawer or sheet opened by a press | `lazyDoorway`; render it only while open; preload from the trigger |
| A tab panel or a pane shown on selection | `lazyDoorway`; a `Skeleton` fallback the size of the pane; preload the panel when its tab is focused or hovered |
| A message card for one kind of message | `lazyDoorway`, as `TableCard` and `AppSetupCard` already are in `ChatMessageSurface.tsx`; the fallback reserves the card's height |
| A bridge or listener that renders nothing | `lazyDoorway` mounted in `<Suspense fallback={null}>` |
| A screen with a route | `lazy` in `router-lazy-pages.ts`, like every other screen. The conversation screen is also started ahead of its route with `earlyLoad` (`hooks/early-load.ts`), because most sessions land on it |
| A provider whose context the shell reads | Keep the context and its thin provider in the shell zone; load the heavy part inside it |
| A small pure helper, label, icon or model in a feature folder | Move it down to `components/shared`, `facades/<domain>` or `lib`, where both sides import it |
| A library only one feature uses | Import it inside that feature, never from a shared module the shell loads |

Do not copy a helper to dodge the rule, and do not re-export a feature module
through a shell-zone file: the gate follows re-exports.

## What a person sees

Loading on demand must not look like a slower or broken app.

- **A press always answers.** Preload from the trigger's `onPointerEnter` and
  `onFocus`, so the code is usually there before the press. Preload the few
  surfaces most people open, with `preloadWhenIdle`, once the screen is up.
- **Nothing jumps.** A fallback inside a layout takes the space its content
  will take. In the conversation feed a card's fallback reserves its height,
  so the scroll position holds.
- **No new words.** A fallback is a `Skeleton`, a `SkeletonBlock` or nothing.
  A loading sentence would need translating into every language.
- **Focus and Back are unchanged.** The overlay opens through the same
  navigation and overlay framework as before; only its code arrives later.
- **A missing file recovers by itself.** After a deploy, an open tab may ask
  for a file the new build no longer has. `lib/build-freshness.ts` reloads the
  page into the current build, at most once a minute. Keep drafts in the
  stores that survive a reload; do not hold them only in a lazy component's
  state.

## What stays in the first download

The shell frame and navigation, sign-in, the providers, the navigation
framework, primitives and overlays, the facades the sidebar reads, the starting
language and the `vendor` libraries. A feature the shell must show at once
(a sidebar branch, a strip, a bell row) is either moved to `components/shared`
because the shell owns it, or loaded on demand with a fallback of its size.

The size budget and how CI measures it are in
[hosted admin delivery](../build-and-release.md#hosted-admin-delivery-and-the-bundle-budget).
It measures three sizes. `landing`, everything a conversation needs to
appear, is the one this standard is about: it shrinks when a surface moves
out of the landing screen's static imports. A pull request fails on size only
for weight it adds, and a size never holds a deploy.
