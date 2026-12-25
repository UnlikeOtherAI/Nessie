# Judging brief: code
You review anonymous patches that solve the same task from the same base. Do not try to work out who or what wrote them. Under the work area open only blind/, this brief and the snap/ folders named in your task (never runs/, codex/, wt/, grading/ or the key files).
Read-only: change no files except the JSON result file. No builds, installs, servers or test suites. To read a patch in context, read the base file in snap/<task> beside it.

For each patch, look for defects a maintainer would send back: unmet requirements in the task text, wrong behaviour in a concrete scenario, regressions of existing behaviour, races, data loss, leaked secrets, tests that prove nothing for a stated requirement, required docs not updated. All patches already pass the task's automated checks, so look beyond the obvious. Check every defect against the code and drop what you cannot support. Style and taste are not defects. Apply the same bar to each patch: once you find an issue in one, check whether the others have it too.

Write JSON: {"defects":[{"task":"C4","issue":"slug","severity":"blocker|major|minor","patches":["A","C"],"why":"scenario, file:line"}],"notes":"which patch per task you would merge first and whether any needs another round before merge"}.
