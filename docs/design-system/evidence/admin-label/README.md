# Admin sidebar heading removal

Headless Chromium on Windows Maxis, 6 November 2026. These crops show only the
changed Admin menu, rendered by the production SidebarMenu and
buildAdminMenuModel over a fixed owner viewer, English labels and the same theme.
Before: base 8dc12c7949. After: the accompanying change removes the static heading.

Both 1280×900 and 390×900 browser viewports were exercised. Agents remains the
first link; Computers → Agents updates the current selection. The navigation
landmark retains its Admin accessible name; only the visible heading disappears.
No page errors occurred. This isolated menu check does not claim a signed-in
application or native-shell journey.

| Viewport | Before | After |
| --- | --- | --- |
| Desktop | ![Before desktop](before-1280.png) | ![After desktop](after-1280.png) |
| Phone | ![Before phone](before-390.png) | ![After phone](after-390.png) |
