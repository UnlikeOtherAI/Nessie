# Nessie Desktop diagnostics

Native error reporting is opt-in. Supply an HTTPS Sentry DSN in
`NESSIE_DESKTOP_SENTRY_DSN` when compiling the bundle or launching the app.
A runtime value takes precedence. An empty or invalid runtime value disables
reporting, including for a bundle compiled with a DSN.

Reports carry the bundle version, environment, OS, distribution, and a fixed
fault code. Rust panic reports may include the line and repository-relative name
of an approved desktop source file. Error messages, document data, URLs, process
arguments, environment contents, and local paths are excluded. The reporter
sends at most 16 distinct events in a rolling ten-minute window and sends each
distinct event at most once in that window. Rust panic hooks work in the
App Store build with its existing sandbox. Native signals, WebView process
terminations, and OS crash dumps are outside the panic hook's coverage.

The main and document WebViews publish `window.__nessieDesktopShell` before the
hosted scripts load. Its fields are `surface` (`desktop-tauri`), `os`,
`version`, and `distribution` (`appstore`, `direct`, or `linux`). The
notification and build-freshness bridges send a fixed fault identifier over
Tauri IPC and share the native reporter's opt-in and rate limit.
