# Manual start deliveries

Open an agent’s to-do and choose **Run now**, start an installed workflow from its installation page, or retry an independent workflow from its run page. Computer launches, task-set starts, integration handoffs, and **Project Manager** in board settings also record a manual start.

The launch keeps its existing run, task, or conversation controls. If the destination is busy, a queued to-do or Project Manager brief keeps its own receipt until its run is created. In **Admin → Automations**, open the manual trigger to see its delivery. A task-set start audit entry links to its receipt. Workflow run records include the trigger and delivery IDs.

The receipt is a delivered, disabled manual trigger. It cannot authorize scheduled work. Changing or revoking access still follows the original launch and execution checks. Workflow descendants and automated recovery retain their original lineage.

For callers of the workflow start, workflow retry, and task-set action endpoints, reuse the same `Idempotency-Key` header to retry the same action. Use a new key for an intentional new action. The key is scoped to the verified user, selected team, launch kind, and target.

The workflow database suite covers concurrent replay, separate receipts for a workflow and its retry, and the absence of an inference grant.
