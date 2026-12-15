# Admin navigation evidence

Thirteen matching Before/After pairs cover the changed Agents, Site agents,
Agent Store and phone Admin menu views. Owner and member variants include
the member Site agents refusal. Each pair uses the same fixture data, locale,
theme and viewport (1280 × 900 or 390 × 900).

The actual SPA was exercised on Maxis (Windows 11) in headless Chromium.
The main journey passed for both roles at both widths: shared tabs, preserved
history length, Mine/Yours reload and reselection, the Workflows menu, desktop
designer entry and the direct member refusal. HTTP responses were fixtures;
no live SSO/provider flow or native package build/install is claimed.

Base: `14ec1291c7cf4e4c3578145ea107aa6a4c71404a`.
Main journey: `3e4a73dc891b1e2fe6e1a1ffef678caa9bfb9e46`.
Refusal views: see the exact source revision for each image in `manifest.json`.
The two After revisions have identical `admin/src` content.

Workflows and its designer were visited to verify the doorway; their unchanged
content is not photographed. The manifest records each state and image hash.
Only these thirteen changed page/state pairs are embedded in the PR.

Reproduction: [Admin navigation verification](../../../testing/admin-homes-navigation.md).
