# Reply delivery and visible progress — 27 September 2026

Kimix independently confirmed the diagnosis before implementation, in separate
backend and UI reviews against main `9a0ce511e8512f8282d0dc005fbf01793aad9089`.

## Observed production behavior

The affected Morning Joke run had `replyPlacement=channel` and a null resolved
root. Its refusal claiming it could not post to the channel was itself delivered
to the main channel. This was a model-context defect, not evidence of a wrong
reply anchor. The prompt did not explain the platform's automatic delivery.

The retained event trace showed the first working reaction about 14 seconds after
the human message. The UI's anonymous hint expired after 10 seconds and also
cleared on the working reaction. `stream.start` waited for run preparation.
The run streamed a joke, continued thinking, then streamed the refusal; a worker
drain also caused one restart. Continuing after a post is desired behavior.

Separate scheduled runs failed the completion review. A read-only replay through
the configured `openrouter/free` route selected a content-safety model and returned
`User Safety: safe`. The review required JSON but its worker inference path did
not request JSON mode, despite existing provider support. An experiment requesting
JSON mode returned structured decisions; a separate empty provider response still
failed validation, as it should. No production chat messages were created by this
investigation.

## Confirmed fixes

- Tell the model the resolved reply location and automatic final-answer delivery.
  This does not authorize or pretend to change future schedules.
- Carry the completion review's explicit JSON format through worker inference;
  retain strict boolean/reason validation.
- Publish the working reaction and anchored stream start after the execution
  claim, before plan/tool/memory setup, using existing terminal cleanup.
- Keep anonymous feedback through slow engagement and through the working-marker
  handoff; show a readable label. A declined, unclaimed engagement has a 60-second
  backstop; active work does not time out merely because setup is slow.
- Keep streamed text while thinking continues, and render full thinking bubbles
  after all streamed reply rows on that surface.
- Show readable tool labels and model progress in thinking surfaces. Preserve full
  tool arguments, screenshot links, and disclosure checks in their existing homes.

Kimix's initial suggestion to reset streamed text was explicitly superseded by
the user's clarification and the second review. No stream-reset change is made.

## Regression coverage

The run-stop browser suite captures channel and reply-thread progress every
500 ms across two posts, verifies bubble placement, tests a 14-second engagement
and a working-marker handoff beyond 60 seconds, and retains Stop interactions.
The tool-screenshot suite checks readable historical JSON chunks while preserving
images and the full-screen viewer. Unit coverage checks partial JSON, retained
prose, provider request format and platform-delivery instructions. Database
coverage exercises scheduled and interactive runs through the real executor,
including feedback before setup, resolved placement and the final stream event.
