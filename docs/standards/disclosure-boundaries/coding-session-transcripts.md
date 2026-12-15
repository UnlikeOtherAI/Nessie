# Coding session transcripts

Managed coding sessions on updated computers report messages, tool input and
output, and file changes to Nessie. Nessie Computer scrubs known secrets and
recognised credential formats before writing or uploading those events. Tool
output may still contain sensitive project data, including paths and code.

Each upload must pass the current signed connection and match the original
session's private pairing. In a UOA organisation it must also match the
accepted session start and owner generation. Terminal screens, external native
sessions and retained T3 sources use their existing paths.

Events are encrypted at rest and expire 30 days after acceptance. Reconnecting
continues from the last accepted sequence, including after expiry, so a retry
cannot restore expired events. People can read only sessions they can currently
open from their selected team. Ending a share withdraws access to subsequent
reads and sends a content-free inventory refresh. Removing or revoking the
computer deletes its transcript events and retained controls.
