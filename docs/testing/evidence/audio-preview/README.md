# Audio preview evidence

Captured locally on Windows Maxis in headless Chromium at 1280 × 844 and
390 × 844, using the attachment-viewer fixture. Base revision:
`8dc12c794976a3d83c17a10114533c0e2fcd715f`. After images use the source in
this change. Each before/after pair uses the same filename, state and viewport.

Changed surfaces: Docs audio/video player, failed request, rejected codec and
unsupported-file state; attachment overlay audio/video, failed request and
unsupported-file state. Unchanged navigation is exercised through file pills.

The generated WAV and WebM fixtures verify playback and the download's exact
bytes. The original user's M4A recording was not supplied. Public object-store
credentials and real production signed URLs are not used by this fixture.

The screenshot review's failed-versus-unsupported wording and consistent Download
label were adopted. The version label remains in the existing document position;
rearranging the rest of the document header is outside this change.
