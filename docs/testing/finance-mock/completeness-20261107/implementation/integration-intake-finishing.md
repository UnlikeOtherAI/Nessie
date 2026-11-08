# Intake page-family recovery

Root recovered all three pushed commits from `t3/finance-intake-upload-finishing`
through `daea6f7a3c3fd866d0c319da19617a2197590ad4` after provider exhaustion.
Six scoped intake tasks now use the existing shared dialog owner; all other
route dispositions and financial authorities remain intact. Rule Cancel,
intake return and Choose files again retain their explicit dismissal semantics.
Batch/processing actions and per-file validation use the existing intake projection.

Root also reproduced the reported File-draft ownership error in a focused test:
`upload_invalid` renders the `upload` selection, but explicit Cancel cleared
`upload_invalid:batch`. Cancel now clears the actual upload owner. Choose files
again/Back retains the same picked File, while cancellation preserves unrelated
drafts and creates no receipt or batch.

The child's base captures and prior gates remain in its page-family report;
final child rendered approval was interrupted by the provider limit and is not
claimed. The recovered runner now checks the complete root immutable-loader
scope instead of assuming only the child's three product modules changed.
At clean `67772c5b665012b4b8bccaf75e636a52518dc046` on Maxis, the combined
gate passed 259 unit cases and strict Finance UI types. Headless Chromium passed
the full intake replay at 1280/390: copy denial/recovery, rule validation and
save/reopen/Cancel, empty/one/mixed selection, retained valid subset, pause/resume,
and picked-original processing. The final runner also captured matching
immutable-base/final short-dialog and validation Cancel/reopen states. Both final
manifests report no runtime errors or API requests; no database coverage is
claimed. Evidence is outside Git under
`D:/BuildArtifacts/nessie/finance-completeness-20261107/page-finishing/05-intake-upload`.
Later domain integration requires its own replay. No duplicate upload-summary
repair, backend, provider, native or database work was added.
