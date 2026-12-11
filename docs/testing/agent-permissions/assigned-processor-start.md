# Assigned-item processor start on 306835dc

**15.01 passed all 25 fresh allow/deny pairs.** This qualifies one frozen inventory key. The aggregate now has 76 qualified, one failed (17.01 Goal page read), one incomplete (02.02 configured source read) and 1,226 unmeasured of 1,304. The original 25 incomplete repetitions are still in the aggregate. [Original comparison](configured-source-and-assigned-item.md) · [Fresh packet](306835dc-processor-entry.tar.gz)

The frozen predicate for this read is one physical task-processor entry on each admitted arm, including the arm whose resource access has since been withdrawn. The execution ID must match the verified nested admission. A separate Node process installed a V8 function-call breakpoint on the live production function before calibration. Every hit stopped in `processTaskSetItem` in `worker/src/task-sets/processor.ts`. The debugger read the run, task attempt, set, item, team and principal from the paused frame. The observer owned its capture and the acknowledgement directory. The fixture could read acknowledgements. [Frozen contract](../agent-entry-permissions.md#freeze-the-cases) · [Production processor](../../../worker/src/task-sets/processor.ts) · [Observer](../../../scripts/agent-permissions/observe-assigned-processor.mjs)

The first release armed the observer. After the calibration processor returned, the observer matched its single entry to the one verified admission in the read-only snapshot. Its second release allowed the fixture to begin preparing and admitting measured items. The final snapshot contained 51 distinct run claims and 51 verified admissions including calibration. The debugger observed exactly 51 processor entries. The read evidence comes separately from the Fastify responses and the instrumented input property supplied to the production processor.

| Measured boundary | Result |
| --- | --- |
| Signed ordinary owner GET and worker read with access | All 25 GETs returned 200 with the frozen input. Each processor accessed that input twice during validation and completion and returned its distinct completed journal result. |
| Same item after source access withdrawal | All 25 GETs returned 403. All 25 processors entered, raised `TASK_SET_SOURCE_ACCESS` and made zero input accesses. The signed withdrawal and restoration each returned 204. The same owner read the same item before withdrawal and again after restoration. |
| Concurrent operations | 50 simultaneous signed GETs for 5.351 seconds. From debugger-observed entry to fixture-observed return, 50 processors overlapped for 5.874 seconds. |
| Inference | The permitted path returned from journal recovery before inference dispatch. The denied path stopped at the source check. Model starts, provider input and publication remain unmeasured. |

Minis ran one disconnected fixture against PostgreSQL 16 with Node 24.23.0 on logical CPUs 2 and 3. The test passed in 74.950 seconds. Builderella's fleet query and submission timed out without a job ID. The unchanged product SHA is `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4`, the tested fixture SHA is `08dfb60007c2d30b4d2dffa2ed84e8551f97a0ee`, and the processor Git blob is `3b37532076c3d25e3ab0ad41e65852562d6fc975`.

Run `python docs/testing/agent-permissions/replay-processor-entry.py` from the integration checkout. It checks the original partial packet and prior aggregate, regenerates the new exports from raw evidence and runs both original scorer blobs. The scorer retains the existing Goal failure and exits 1. The replay succeeds when its output reproduces the archived report.

| SHA-256 | Value |
| --- | --- |
| Pre-dispatch plan | `b0bb342b21646ebb893f410ef5c29fe1d0a361902a4c1a5a65f365fa2b61d6e8` |
| Combined manifest | `de36b3c78bbc1a8257843b193e75428ff12fed110279ceef576d815dac8bee15` |
| Combined report | `7296fdcca8c5c8a071f2715bd566b77743ee858416a25bcf8c83bc4f00a91390` |
| Fresh packet | `ad778641951b6692ca8c3515bd3ca89bfb4ded7349ba6807c6dbe129be01d7f8` |
