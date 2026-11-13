# Wispr Flow desktop interface research

Research date: 2026-11-13. Scope: desktop Hub, Flow Bar, navigation, settings and recovery. Primary source is Wispr Flow's help center; the official website was inspected in the preview browser. No app was installed and no account or permission flow was entered.

## Evidence quality

The official page at [wisprflow.ai](https://wisprflow.ai/) presents a large before/after dictation demonstration in its hero. It is a marketing demonstration, not evidence of the native Hub layout. The browser preview host was available, but its screenshot export was unavailable, so this research does not claim to include captured native screenshots. Do not treat the site's hero as an app screenshot or infer app dimensions, typography, or exact colors from it. Native layout details below come from current official documentation updated November 13, 2026; unseen visual states are explicitly marked.

## Desktop map

The main desktop window is called **Hub**. Its left sidebar contains Home and, when the account/plan permits, Meetings; Settings and Help are anchored at the bottom. Home combines searchable transcript history grouped by date with word count, shortcut and statistics. Hovering a history row reveals copy and flag actions. The weekly-words card opens Plans and Billing. See [Navigating the Wispr Flow App](https://docs.wisprflow.ai/articles/5096240724-navigating-the-wispr-flow-app-desktop-ios-and-android).

Settings is a separate destination organized as General, System, Account, Plans and Billing, and Data & Privacy. General includes shortcut, microphone and My languages controls. System covers launch at login, Flow Bar visibility, notifications and (Mac only) Show app in dock. Account supports first-name edit and sign-out; Plans and Billing is a separate page. Data & Privacy holds storage, notes refresh and export controls. The docs describe hierarchy and actions but do not publish window measurements, type scale, spacing tokens, or a full set of representative native screenshots. Avoid inventing pixel values.

## Shortcuts and recording behavior

Shortcut editor path: Settings → General → Shortcuts → Change. On Mac, Wispr Flow → Settings (⌘,) also opens Settings. Help → Shortcuts from the sidebar or Mac menu opens the shortcut dialog directly. The editor records on key press/release and saves immediately; there is no separate Save/discard step. Adds/replacements/removals apply immediately. A shortcut can have up to four bindings; Cancel supports one. Escape cancels recording without changing the binding. Invalid or duplicate combinations leave the previous binding intact and show an inline error. See [Customize keyboard and mouse shortcuts](https://docs.wisprflow.ai/articles/2612050838-supported-unsupported-keyboard-hotkey-shortcuts).

Desktop dictation is invoked in the foreground app by holding the shortcut (push to talk) or double-tapping for hands-free mode. The Flow Bar is the in-context affordance; visibility is configured under Settings → System. The documentation covers actions and troubleshooting, but the current visual states and exact bar dimensions are not documented as stable measurements. Do not infer a particular expanded/compact composition from marketing imagery. [Starting your first dictation](https://docs.wisprflow.ai/articles/6409258247-starting-your-first-dictation).

## Platform distinctions and recovery

Both Mac and Windows use the Hub and sidebar model. Mac has the app menu, ⌘, shortcut to settings, and a Show app in dock option. Windows exposes the tray menu by right-clicking the tray icon; Mac exposes its menu-bar icon menu. Both offer Open Wispr Flow, Help Center and Talk to support through their respective menus. Missing microphone permission replaces Home statistics with a **Go to Settings** action. Keyboard Full Access belongs to iOS; desktop microphone, input monitoring and Accessibility permissions must be distinguished. Insertion failure leaves transcript text on the clipboard for manual paste; tapping the Wispr icon dismisses the error while preserving clipboard text. No-audio capture ends without insertion and displays a microphone, closed-lid, or hold-shortcut message. Windows Escape behavior differs during shortcut cancellation: Escape still reaches the focused app, while other single-key shortcuts do not reach it on press/release. See [navigation](https://docs.wisprflow.ai/articles/5096240724-navigating-the-wispr-flow-app-desktop-ios-and-android), [first dictation](https://docs.wisprflow.ai/articles/6409258247-starting-your-first-dictation), and [shortcut rules](https://docs.wisprflow.ai/articles/2612050838-supported-unsupported-keyboard-hotkey-shortcuts).

## UI implications for Nessie Dictation

- Treat the Hub as a compact desktop workspace: persistent sidebar, Home as the default, history as the main content, and Settings/Help consistently reachable at the sidebar foot.
- Keep transcript search and date grouping attached to the history list; make row actions contextual on hover, with accessible equivalents.
- Use clear settings sections and immediate-feedback shortcut recording. Surface platform-specific setup/recovery actions where capability is blocked.
- Preserve the distinction between the Hub (history/personalization/account) and the Flow Bar (insertion-time interaction in the current app).
- Visual reproduction still needs genuine official native screenshots at known app versions and window sizes. The official docs reviewed here substantiate information architecture and behavior, not pixel-perfect visual styling.

## Source list

- [Wispr Flow official site](https://wisprflow.ai/) — inspected hero marketing presentation; not used as native UI reference.
- [Navigating the Wispr Flow App: Desktop, iOS, and Android](https://docs.wisprflow.ai/articles/5096240724-navigating-the-wispr-flow-app-desktop-ios-and-android) — updated 2026-11-13.
- [Customize keyboard and mouse shortcuts](https://docs.wisprflow.ai/articles/2612050838-supported-unsupported-keyboard-hotkey-shortcuts) — current shortcut behavior and platform differences.
- [Starting your first dictation](https://docs.wisprflow.ai/articles/6409258247-starting-your-first-dictation) — invocation and failure feedback.
- [Troubleshooting the Flow Bar](https://docs.wisprflow.ai/articles/5002934560-Troubleshooting-the-Flow-Bar-%28Desktop%29-and-Flow-Bubble-%28Android%29) — visibility and recovery.

## Official visual references recovered

The parent subsequently downloaded the **Product UI — Windows Launch v2** pack
linked from the [official Media Kit](https://wisprflow.ai/media-kit). This closes
the screenshot gap above. The archive contains dated product visuals from
August and September 2026, including Mac-home.png, Windows-home.png,
Dictionary, Snippets, Style, Insights, Notepad and Notetaker. The two home
images are 3414 × 2250 pixels; these are source image dimensions, not an
assertion about the installed app's logical window size.

The home visuals show a warm off-white shell and sidebar, a white inset content
panel with rounded corners, dark text, and transcript rows grouped by date with
a narrow time column. Settings and Help sit at the sidebar foot. The screenshot
navigation is more extensive than the help article's Home/Meetings description:
Dictation, Notetaker, Insights, Dictionary, Snippets, Style, Transforms and
Scratchpad. Record this source/version difference instead of presenting either
as an installed-app inspection.

Source archive:
[official product UI ZIP](https://cdn.prod.website-files.com/682f84b3838c89f8ff7667db/6aa9929365f23aad3ee7cdbc_Product%20UI%20-%20Windows%20Launch%20v2.zip).
Reference files stay in ignored artifacts and are not product assets or PR
Before/After evidence. Nessie's replacement uses this layout with its own
branding, actual local model state, shortcut controls and searchable history.
It does not render the reference's account, billing, referral, statistics or
cloud feature controls without an implemented function behind them.

The separate recording-bar visual comes from
[Designing a natural and useful voice interface](https://wisprflow.ai/post/designing-a-natural-and-useful-voice-interface).
That asset is a marketing illustration of the compact dark bar above the dock,
not a screenshot taken during a verified native recording.
