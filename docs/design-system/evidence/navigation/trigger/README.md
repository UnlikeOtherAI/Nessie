# Legacy trigger route context

The actual SPA journey runs from All projects to a legacy trigger bookmark,
its canonical detail, a reload, and browser Back to All projects. The same
`admin/e2e/navigation/legacy-trigger-context.mjs` runner and deterministic HTTP
fixture capture both revisions. The detail waits for **No deliveries yet.**;
these images replace earlier captures with an unsettled history placeholder.

- Before product source: `c004348f7c26cf22320839e6be87bbb18ed1874b`.
- After product source: `81c4d6f90b8385aef4e86dd3d9f9c20a66cfab03`, including the upstream team-path integration.
- Runner: the corrected pagination envelope and settled-history wait from `716ef8eb2a`.
- Host: Maxis Windows, headless Chrome, Nebula, en-GB, reduced motion.
- Viewports: 1280×900 and touch-enabled 390×900.

Both passes assert canonical arrival, exactly one added history entry,
reload context, browser Back and no uncaught browser errors. Before drops the
incoming marker; After preserves it through reload. The marker pins route-state
preservation; it is not a claimed user-visible field consumed by the trigger.
Localhost uses the unprefixed router. This is not a tenant-basename or live
identity/API verification; transport is synthetic. Activity WebSocket handshake
errors are expected because the fixture does not serve that socket.

The paired `verification.json` files record the successful assertions.
`comparison.json` records every PNG SHA-256, dimensions and pixel comparison.
Seven pairs are pixel-identical. The phone canonical-detail pair differs by
40 pixels with maximum channel delta 1; inspected captures retain identical
content and layout. The redirect behavior is established by assertions.

Reproduce locally with `NESSIE_TRIGGER_EVIDENCE_DIR` set to an absolute external
directory and `NESSIE_TRIGGER_MODE=before|after`, then run
`pnpm --filter @nessie/admin test:e2e:legacy-trigger-context`.

## Desktop journey

### All projects origin

![Before — Desktop, All projects origin](before/1280-origin.png)

![After — Desktop, All projects origin](after/1280-origin.png)

### Canonical trigger detail

![Before — Desktop, Canonical trigger detail](before/1280-canonical-detail.png)

![After — Desktop, Canonical trigger detail](after/1280-canonical-detail.png)

### Reloaded detail

![Before — Desktop, Reloaded detail](before/1280-reloaded-detail.png)

![After — Desktop, Reloaded detail](after/1280-reloaded-detail.png)

### Back to All projects

![Before — Desktop, Back to All projects](before/1280-back-to-origin.png)

![After — Desktop, Back to All projects](after/1280-back-to-origin.png)

## Phone journey

### All projects origin

![Before — Phone, All projects origin](before/390-origin.png)

![After — Phone, All projects origin](after/390-origin.png)

### Canonical trigger detail

![Before — Phone, Canonical trigger detail](before/390-canonical-detail.png)

![After — Phone, Canonical trigger detail](after/390-canonical-detail.png)

### Reloaded detail

![Before — Phone, Reloaded detail](before/390-reloaded-detail.png)

![After — Phone, Reloaded detail](after/390-reloaded-detail.png)

### Back to All projects

![Before — Phone, Back to All projects](before/390-back-to-origin.png)

![After — Phone, Back to All projects](after/390-back-to-origin.png)
