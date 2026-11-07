# Finance shared Help and assistant verification

Finance uses the standard `HelpRail`, `HelpRailLayout` and persistent global
assistant. The presentation adapter removes 406 desktop prototype panes and
406 phone `page_help` drawers. All 149 pages with written guidance contribute
their original paragraphs to Help; the Chat-only pages use the ordinary
assistant doorway. Financial workflow screens, controls, authored Back targets,
scenario menus, English imported copy and superuser rollout gates are preserved.

WebMCP uses the existing page-tool SDK and the controls' real React handlers.
The shared touch/row Checkbox isolates its stacking context and raises its native
input above the stretched label with the shared stack token. This fixes hit
testing without weakening covered-target or stale-reference refusal. Human
label clicks keep working. File selection remains the SDK's human-picker boundary.

## Exercised revisions and results

Maxis / Windows, headless Chrome, 1280 × 900 and 390 × 900, Nessie theme:

- Complete before/after sweeps render all 1,094 layouts. Baseline:
  `4f0b5a25f8cb5ec42a2c2a2c17661f6fe1cf419c`; rendered implementation:
  `aa4924c5116e58f608b072fee8ad25c768a5be80`.
- Each final layout compares its ordinary visible controls with distinct
  advertised native WebMCP references: 15,559 supported control observations,
  zero unnamed controls and 16 explicit file-picker observations.
- Focused desktop/phone flows exercise Help, automatic assistant connection
  recovery, pages without guidance, native inspect/fill/Clear filters/select,
  scrolling, checkbox activation, human label clicks and stale-reference
  rejection with fresh inspection. These pass after using the shared layer token.
- All 22 continuous Finance journeys pass on
  `dd174a529c31ac9c5080217577fa0fb7727a2f59`.
- No browser runtime errors, financial backend requests or horizontal page
  overflow occur in the complete sweep. The admin unit suite, typecheck, source
  parity, translations, navigation and focused lint checks pass.

The later changes remove unused Help/Close catalogue keys, clarify a comment
and replace the input's literal layer with its equal-valued shared token. They
do not change the rendered states captured in the complete sweep.

The Opus 5.5 xhigh visual/source review finds no blocking issue, lost guidance or
controls, broken Back, second assistant, authority problem or WebMCP gap. Both
low-severity cleanups are addressed. That review covers the four focused
Help/assistant screenshots and source; it does not claim a visual review of all
1,094 layouts. The complete inventory is automated browser evidence.

The fixture supplies sign-in, a native WebMCP producer and a controlled assistant
connection-recovery state. It exercises the real SDK dispatcher but bypasses
the host loader's authentication step. Live SSO, inference, native installation
and financial integration remain unverified. No new backend or privileged
Finance capability is added.

Raw PNGs, result JSON, control inventories and attachment sheets are preserved
outside worktrees at `D:\BuildArtifacts\nessie\finance-shared-help-20261107`.
The PR embeds all 815 visibly changed page/state/device pairs through labelled
Before/After attachment sheets. Screenshots are not committed to the repository.
