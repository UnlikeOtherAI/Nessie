# Tablet Create button spacing

Base: `1a74bc3ff5c12ea78caa673d4d0b6aee5678a5ce`. After captures use
`5c760e8e357553eafe1f0f7bbe194c9349cc527e`. Captured locally on Windows Maxis
with headless Chromium, the production admin router and the existing synthetic
tablet navigation HTTP fixtures. No real account data appears here.

The images are attached to [PR #1623](https://github.com/UnlikeOtherAI/Nessie/pull/1623),
outside the repository. They crop the bottom 180 pixels of the same Admin sidebar at 820 × 1180
(portrait) and 1180 × 820 (landscape), using the same theme and viewport for each
pair. iOS and Android bridges advertise sidebar navigation and native toolbar
ownership. These are hosted WebView layout captures, not native app screenshots.
Only the shared rail footer changes; native wrapper source is unchanged.

Measured rail-to-button bottom gap: 32 pixels before, 8 after, on both platforms
and orientations. Tapping Create new opened its menu; Message was visible, the
menu fit in the viewport, and Escape dismissed it. Phone bridge checks retained
the native tab-bar frame and no web rail on iOS and Android. Browser checks
retained the account control, 24-pixel rail padding and 8-pixel Create margin.
Safe-area/dock clearance remains added to the tablet's 8-pixel gap.

Root lint (50 package tasks), translation lint and the final SidebarRail ESLint
check passed. No native rebuild or new physical-device timing check was needed
for this hosted layout change.
