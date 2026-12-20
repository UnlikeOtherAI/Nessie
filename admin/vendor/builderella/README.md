# Builderella dashboard

MIT source from [UnlikeOtherAI/builderella](https://github.com/UnlikeOtherAI/builderella/tree/59d150e83843eeed283a9245dd3f3a015f063578/dashboard/src).
The adjacent licence covers this directory. Keep the upstream views and styling
together. Nessie supplies the entry point in `admin/builderella` and the outer
Dev page. The dashboard retains its original English interface.
The setup diagram uses the upstream [Builderella icon](https://github.com/UnlikeOtherAI/builderella/blob/main/assets/icon.svg).

Import adaptation uses the workspace's react-router-dom and zod/v4.
MemoryRouter keeps the embedded app separate from Dev navigation. The standalone
fetch transports, persistent token storage, mock switches and fixture files
are omitted. The sign-in hint describes the in-memory lifetime. The only data
transport is a MessagePort to the embedding page, bound to one Computer and fleet.
The Machines table groups the CPU bar and rolling average in one cell wrapper
so both stay in the value column on a narrow screen.
