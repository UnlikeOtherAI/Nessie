# Watching saved CRM changes

Each DeepCRM record has an eye in its detail header, including people,
businesses, locations and custom records. The shared dialog chooses Any change,
Structure and relationships, Significant changes or Custom criteria, then
Message me or Tell an agent. It is a personal preference inside the selected
team; organisation administrators cannot see or change another person's watch.
Shared watch-target and record-reminder helpers use the existing team-admin
Clients facade, alongside its conversation-start contracts.
The internal `clients_crm_watch` tool and public
`nessie_clients_crm_watch_targets_get/watch_get/watch_save` tools call this same
personal preference service. The internal path requires a live person in their
own PA home or an explicitly granted shared agent's bound project conversation;
the public path uses its device/OAuth human and Clients scopes. Both retain the
selected-team, existing-target, revision and source-authority checks.
The same eye edits, pauses and resumes it. New or resumed settings start from
DeepCRM's current committed cursor; changes during a pause are skipped.

DeepCRM is the event authority. Its `crm_changes_since(record_ids)` includes
record edits, incoming/outgoing relationship changes and relevant schema events.
Every worker read delegates as the exact original creator, with fresh UOA
admission. Watches hold stable record pointers, configuration, source authority
references and delivery/cursor state; no CRM record or UOA profile mirror.
The API repeats the native record/schema read on enable. Watch preferences use
the stable team/record route, independently of the native catalog and details.
Their object pointer lets a person pause from a cold page load during a CRM
outage, including the person URL that carries no object id. Enabling needs current
authority/schema versions; pausing does not. Cursor progress and native event ordering are
validated at the boundary.

The worker checks due watches under the cluster sweep lock. Quiet reads advance
the cursor without a message. A native mutation group yields at most one
notification for a configuration revision, including when a group spans pages.
Cursor progress, the receipt, the message/run and its normal publishing outbox
commit together, after reconsuming the current source and checking that the
configuration revision is unchanged. Native failures retry without advancing.
Changes to settings fence in-flight work, including an off/on sequence.

After feed/model work, persistence prepares fresh authority from the same saved
origin, never from a later login. It retains the computed judgement while doing
so. If the receipt expires waiting for the transaction lock, one further refresh
reuses that result. Revision/cursor changes discard stale work; revocation uses
the existing sign-in health state. An unavailable refresh or repeated expiry
sets `unavailable` and a retry at least 60 seconds after the failure, preserving
the cursor. Successful checks schedule their next pass from completion time.

Any change matches factual events directly. Structure matches link/unlink,
merge/unmerge, delete/restore/erase and schema kinds. Links to notes, activities
and follow-up tasks are excluded from the structural level. Significant/custom meaning
is judged by the configured model; there are no phrase heuristics. The judgement
uses about 200 fixed tokens, the explicit criteria and at most 8 KB of redacted
event evidence, with a small JSON result. An incomplete trailing mutation is
read before semantic judgement. Oversized or unjudgeable evidence pauses the
watch visibly instead of treating it as no change. Inference is attributed to
the original creator in the selected team.

Message me writes through the existing private Personal Assistant message and
push pipeline. Tell an agent uses the existing private agent conversation and
serialized run queue. The agent receives stable references, at most 20 event ids
and a brief instruction to reread under its own permissions, never the human's
private changed values. It gains no additional tool authority. Both paths remain
reachable from their ordinary conversation homes.

Schema-change messages to the person include the watched record's current display
name, read through the same delegated human authority. A failed current-record read
keeps the pending cursor for retry. The label is escaped in the notice, never cached
on the watch; agent notifications remain references only and perform no such read.
An admitted snapshot in the same feed page supplies the label when available.
Missing or merged live records use a record pointer after the pending events pass
fresh native feed admission, so presentation cannot block later lifecycle changes.

An identity refusal, unavailable agent or unjudgeable model result writes a single
generic Personal Assistant health message per configuration revision and reason,
with an Open record link. This platform notice contains no CRM facts and does
not act as an expired human; normal reader and push admission still check the
recipient's selected-team entitlement. Those watches wait for an explicit save
under the person's current authority. Temporary DeepCRM/UOA outages retry
automatically. Notifications use the existing push locale policy: local users'
product language is respected; UOA locale is never copied into a server-side
user profile.

Temporary model transport failures, timeouts, rate limits and service outages also
retry automatically without changing the saved configuration or pending cursor.
The retry notice covers any unavailable watch dependency. Unjudgeable evidence,
model access or credit refusals, and an explicitly unknown paid outcome still stop
the watch visibly; an unknown paid attempt never authorizes an automatic retry.

The native `record_ids` filter is [DeepCRM PR 9](https://github.com/UnlikeOtherAI/deepcrm.live/pull/9);
real metadata mutations emit schema events through [PR 10](https://github.com/UnlikeOtherAI/deepcrm.live/pull/10).
Both contracts must be deployed before the corresponding watch capability is released.
No external website or company-register monitoring is included.

Focused database and headless browser journeys: [watch verification](../testing/crm-record-watches.md).
