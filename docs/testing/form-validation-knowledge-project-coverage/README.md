# Knowledge CreateSpace validation screenshots

These captures use the actual CreateSpace dialog and synthetic local fixture data.
The desktop Before image is from base revision `30f9d27e89`; the After images are
from the form-validation branch. Before the change, the empty Name field has no
inline message and the Create space button is disabled. After the change, a blank
submit renders the red `Required` message below Name and marks the field invalid.

| Screen/state | Before | After |
| --- | --- | --- |
| Create a space, blank Name, desktop 1280×900 | [Before](before/knowledge-space-desktop-1280-before.png) | [After](after/knowledge-space-desktop-1280-after.png) |
| Create a space, blank Name, phone 390×844 | Base compact navigation has no Spaces section action; resizing the desktop dialog to 390 closes it. | [After](after/knowledge-space-mobile-390-after.png) |

The baseline desktop capture opened the Spaces section's `New space…` action.
At 390px the base tree is replaced by compact navigation and that section action
is absent. A dialog opened at desktop width closes when resized to 390px, so a
matching base phone capture could not be produced from the real UI. Browser
console showed no page errors; `/api/auth/me` and `/api/knowledge-base/root`
returned 200. Unrelated fixture requests returned 404 for avatar images and 503
for `/api/billing/capability`.
