# Page assistant locale evidence

The Before/After images remain embedded in [PR #1625](https://github.com/UnlikeOtherAI/Nessie/pull/1625)
with immutable links to revision `a46adc2a7678e575d190cfed6f83edb8e465ab4d`.
They are not stored in the current tree; screenshot evidence follows
[the pull request screenshot standard](../../../standards/pull-request-screenshots.md).

Before uses base revision `30b7366722`; After uses the implementation in this
commit. Both were captured on Windows Maxis with headless Chrome at 1280 × 900
and 390 × 900, using matching theme, locale selection and unsent draft. Only
the greeting and the frame's response to the app locale visibly change.

The local protected-frame locale journey opens the real assistant doorway,
selects all seven UI locales, verifies translated greetings and retained
draft/frame identity, then submits Japanese while the app is English. The
request retains both the interface locale and the unchanged Japanese message;
the displayed Japanese reply is scripted. Authentication, team selection and
model responses are controlled. No live model compliance or database coverage
is claimed.

The SDK embed journey independently checks live locale updates, malformed-tag
recovery, draft retention and an unchanged page epoch through real MessagePorts
at two origins. The focused API contract suite checks that the app locale is
only a default and that the human may use or request any language.
