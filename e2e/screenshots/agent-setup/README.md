# Working context browser proof

Source revision: `9f95bf1f0` (Advanced UI source unchanged in subsequent context
backend fixes). Host: Windows Minis. Command: headless
`node admin/e2e/agent-setup/run.mjs --context-only`, API/admin ports 5704/5705,
`NESSIE_AGENT_SETUP_E2E_FIXTURE=1`, after the narrow `@nessie/client-core` Turbo
build restored its exported runtime. The harness stopped its own Vite server.

At 1280×900 and 390×844, the real Advanced Settings components saved Standard
and Agent-managed through the fixture API; saved redraw survived Simple/Advanced
switching. Built-in and read-only agents kept a disabled Standard choice without
writes. All cases passed with zero page/console/unanswered-read errors. Each flow
has an initial and scrolled screenshot; the desktop control and phone scrolled
control were visually inspected. No server/database Agent write or deployment is
claimed by this fixture proof.
