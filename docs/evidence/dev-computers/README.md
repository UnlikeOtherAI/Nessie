# Computers monitor evidence

Captured on Windows 11 Maxis with headless Chromium, en-GB, Nessie theme,
1280 × 900 and 390 × 900. Baseline source: 641ec505c9. After images use
the final implementation on fix/dev-computer-monitor. The mock fixture uses
no external accounts or database.

Changed surfaces: Computers sidebar (populated, empty, single-session) and
new per-computer monitor (Studio Mac, Maxis, offline, unavailable, missing).
The monitor has no baseline equivalent; previously computer links left this
section for Admin. Session viewers retain their existing UI.

Verified through the actual shared components: select Maxis, switch to Studio
Mac and observe different readings; fold the overall menu and computer group;
open Finished; use the shared phone Back control; verify the phone Memory
column remains within the viewport; watch a read-only session. The fixture
includes the shared shell navigation providers. No real host telemetry is claimed.

The UI review's large title, clipped phone table, sample-data notice and phone
Back findings were addressed. Extra setup controls, session lists, attention
badges and changed empty-state prose were left out to preserve this task's
menu/monitor scope. Charts already use a fixed 0–100% scale.
