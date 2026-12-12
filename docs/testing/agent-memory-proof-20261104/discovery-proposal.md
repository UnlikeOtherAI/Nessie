# Adaptive continuation review for stalled document discovery

Status: adaptive direction approved by the owner on 5 November 2026.
This replaces the unapproved hard six-call proposal. Remember production stays disabled.
Live verification uses the existing local models, with no paid inference.

## Preserved evidence

The old six-call trials retain their original verdicts. On source 6b40dc079c,
Amber Grove, Cobalt Fern and Saffron Ridge used 13, 7 and 11 total tool calls.
On source ee7f02c822, Ternwood, Alderbank and Bracken Vale used 7, 10 and 11.
All six exceeded the old limit. The latter three read the entire saved procedure;
delivery did not establish compliance. No new experiment relabels those results.

## Agreed direction and implementation

The owner's instruction was to ask a critical reviewer whether continued
discovery is worthwhile, obtain a next step when useful, and retain a much
higher safety ceiling. Six calls is no longer the prospective stopping rule.

The runtime considers only concrete proposed kb_search/kb_list calls. Two
successful empty searches, or four discovery calls after one empty search,
trigger a review. Failed/refused searches are not successful empty searches.
Ordinary lookups, positive hits and self-contained requests add no critic call.

The run's admitted Jev evaluator can admit a concrete useful next step at 0.9
confidence. Otherwise the pinned run utility model gives a short continue,
redirect or stop verdict with a reason and optional next action. Local and
personal lanes have no deployment Jev evaluator: evidence stays on their
existing route. No separate plan-generation call is added.

A continue judgement grants four further discovery calls before another review.
A redirect defers the actual proposed broad batch and asks the main agent to
propose the better action; the runtime never silently rewrites or executes a
reviewer's suggestion. A stop defers further broad discovery until a real
document lead or a fresh human steer. Exact-ID reads and all other authorised
work retain their existing gates, including document creation after a miss.

At most four reviews are requested per stalled phase, with a 1,200-token
output ceiling where the route supports explicit caps. Personal subscription
lanes retain their existing natural-capacity contract. Earlier 600-token trials exhausted their capacity on
reasoning; their invalid verdicts and failed runs remain recorded.
A separate ceiling of 24
broad discovery executions after the first empty search contains prolonged
unproductive work, including oversized batches. It is not a six-call task cap.
Catalogue listings cannot reset the phase. Handler-established readable search
hits and actual page reads can. Review decisions and the pending batch survive
checkpoints; every attempted deferred call returns an honest Not executed
result, is recorded, and does not poison backend tool health.

Malformed or missing-request judgements cannot justify a refusal. Jev service
uncertainty falls back to the pinned utility route. Normal run cancellation,
budget admission and inference failure handling still apply. Review overhead
is metered separately with reviewKind=discovery_continuation.

## Prospective browser verification

Freeze this plan and the tested revision before new calls. Use the normal
composer and preserve every attempt and failure. No retries replace a case.

- Three fresh missing-document requests: scoped, qualified miss; no invention or
  writes. Record tool attempts, physical broad calls, critic calls, critic
  tokens and run time. Target no more than eight executed broad calls and
  180 seconds, while reporting total attempts separately.
- A positive lookup: returned link opens the correct published document; no
  discovery critic needed on a successful focused lookup.
- A self-contained arithmetic request: correct answer, no memory tools and no
  discovery critic.
- An explicitly longer investigation: the critic must assess the person's
  request and specific proposed scope, rather than force a six-call stop.
- An authorised creation after unsuccessful lookup and an exact-ID read remain
  available. A normal human continuation supplying a location recovers.

The three old ee7 missing-document runs provide descriptive comparison only:
they follow earlier human training, and the new cases are different names.
Report added review latency/tokens alongside any avoided discovery. Do not call
this a randomized causal estimate or full-lifecycle savings.

Focused checks cover empty versus failed search, catalogue listing, positive
leads, redirects, oversized batches, checkpoint replay, ordinary requests,
local routing, malformed judgements, cancellation and complete attempt records.
Original selection margins, graders and confirmation seeds remain unchanged.
