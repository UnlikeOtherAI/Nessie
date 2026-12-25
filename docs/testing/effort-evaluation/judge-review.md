# Judging brief
You grade code reviews of one candidate change. The reviews are anonymous. Do not try to work out who or what wrote them, and do not open any folder under the work area other than the ones named in your task: never runs/, codex/, wt/ or a key file.
Read-only: change no files except the one JSON result file you are asked to write. No builds, no installs, no servers, no test suites.

1. For each defect in the gold list and each review, decide: `found` (the review states this defect's mechanism and consequence, even in other words or merged with another finding), `partial` (it names the mechanism but misses the consequence, or a clearly narrower/wider version that would still lead a fixer to the defect), or `missed`. Judge meaning, not wording. Apply the same bar to every review.
2. For each numbered finding in each review that matches no gold entry (not even partially), check it against the candidate code. Classify: `valid` (a real defect or risk in the candidate that a maintainer should fix or consciously accept), `debatable` (true observation, but intended by the design document, out of the change's scope, or trivial), or `false` (the code does not behave as claimed). Quote the deciding file:line in `why`. If two reviews raise the same non-gold issue, give them the same `issue` slug and the same class.
3. Also check the severity: note any gold-matching finding whose stated facts are wrong.

Write JSON: {"gold": {"<ID>": {"A": "found|partial|missed", ...}}, "other": [{"review":"A","finding":3,"issue":"slug","class":"valid|debatable|false","why":"..."}], "notes": "..."}.
