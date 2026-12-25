# Turn a repeated failure into an eval

An eval here is a small task that fails today for the same reason real work failed, with a check that shows when it is fixed. Without one, a rewritten rule only looks like an improvement.

1. **List what went wrong.** For each run or thread, note its link, what the agent was asked, where it lost time or went wrong, and what it cost: a failed tool call, a long wait, rework after review, a person repeating themselves, or stopping before the work was done. Read what happened, not the agent's summary of it.
2. **Group by cause.** Two failures belong together when the same change would prevent both. Take at most three causes, the ones that recur and cost most.
3. **Rebuild the smallest case that still fails.** Keep the instructions, skills and tools the agent had, and remove everything else. Write a check that reads the result (a test, a file, a tool call that should or should not happen), never the agent's opinion of its own work. Keep the check and the expected answer out of the agent's sight.
4. **Watch it fail the same way.** Run it before changing anything. If it passes, or fails for another reason, the case is wrong or the cause is already fixed. Say so and drop it.
5. **Change one thing, then run every case again.** Prefer fixing the tool, the setup or a repo check over adding a rule. Agents vary between runs, so repeat a case that passes before you call it fixed, and report passes out of attempts.
6. **Keep the evals that earned their place.** Propose a ticket or PR that commits them to the repo beside its other tests, so a later change that brings the failure back is caught. Rewrite the material first: no names, customer data, secrets or copied conversation.

Tell the person which failures you reproduced, which you could not, and the pass counts before and after. Agree the size of the work with them before running many cases, because every run spends their model allowance.
