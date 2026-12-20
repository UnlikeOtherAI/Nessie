# Builderella dashboard

MIT source from [UnlikeOtherAI/builderella](https://github.com/UnlikeOtherAI/builderella/tree/126715282a3437f5dbb06dd6e94d8f3a0fb8d2e8/dashboard/src).
The adjacent licence covers this directory. Keep the upstream views and styling
together. Nessie supplies the entry point in `admin/builderella` and the outer
Dev page. The dashboard retains its original English interface.

Import adaptation uses the workspace's react-router-dom and zod/v4.
MemoryRouter keeps the embedded app separate from Dev navigation. The standalone
fetch transports, persistent token storage, mock switches and fixture files
are omitted. The sign-in hint describes the in-memory lifetime. The only data
transport is a MessagePort to the embedding page, bound to one Computer and fleet.
