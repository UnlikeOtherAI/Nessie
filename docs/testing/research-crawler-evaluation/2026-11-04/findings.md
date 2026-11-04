# One research reader, with a fast HTTP path and shared cleanup

The initial service proposal is superseded by the
[shared Deep Agent implementation](../../web-gathering.md). These measurements
compare crawler configurations; they do not justify operating a new service by
themselves. The implemented default uses lightweight local HTML extraction,
with existing Nessie search, transport and evidence controls.

The larger immediate improvement is consistent cleanup. Deep Agent's existing
client prefers raw Markdown over fit Markdown. Switching libraries alone does
not remove navigation and footers: both default Markdown paths retained 99.6%
of the controlled noise markers. Pruning reduced retention to 0.2% while
preserving every checked static fact, table value, code example and source link.
All six configurations retained the boolean-hidden fixture's `HIDDEN_NOISE`
marker. Add explicit hidden-element cleanup and a regression check before
calling the unified output clean enough to ship.

## Measured results

Windows Maxis, Python 3.12.12, Crawl4AI 0.9.5, Scrapling 0.5. The experiment
made 288 page attempts: nine controlled cases and seven live URLs, three
repetitions, six configurations. Each engine ran serially in its own process
with a persistent session. No inference, proxy subscription or paid extraction
call was made. Public live pages covered product details, static/JavaScript
lists, Python/MDN documentation and English/Czech encyclopedia articles.

These static-live figures compare the same six non-JavaScript pages. Every
configuration recovered all 87 checked fact occurrences across the three
repetitions. Tokens count the Markdown body with `cl100k_base`; the six-page
token figure is the mean total for one pass over those pages. Peak memory
includes startup, Python and descendant browser processes for the whole run.

| Configuration | Static live median | Tokens / six static pages | Peak process-tree RSS | JavaScript facts recovered |
| --- | ---: | ---: | ---: | ---: |
| Scrapling HTTP + LXML pruning | 0.121 s | 41,077 | 129 MiB | 0 / 24 |
| Scrapling HTTP default Markdown | 0.167 s | 66,597 | 90 MiB | 0 / 24 |
| Crawl4AI HTTP + LXML pruning | 2.532 s | 41,092 | 144 MiB | 0 / 24 |
| Crawl4AI browser + LXML pruning | 1.448 s | 40,354 | 554 MiB | 24 / 24 |
| Crawl4AI browser raw Markdown | 0.491 s | 75,213 | 563 MiB | 24 / 24 |
| Scrapling browser default Markdown | 5.042 s | 67,694 | 1,349 MiB | 24 / 24 |

The JavaScript column covers both delayed fixture content and the live
JavaScript list, repeated three times. HTTP 200 with shell text was still
scored as missing the requested facts. All expected 404 attempts were refused
as successful research; HTTP-status preservation differed by adapter and is
recorded separately in the measurements.

The HTTP hybrid returned **38.3% fewer tokens** than Scrapling's default
Markdown on the matched static pages. On all seven live pages, browser-backed
Crawl4AI pruning returned 122,106 tokens versus 226,875 raw tokens over three
passes: **46.2% fewer**, with all 102 checked fact occurrences retained in each
configuration. Those percentages describe result-input volume, not a measured
production invoice. Actual savings depend on the model tokenizer, input/cache
prices, how often a result re-enters context and infrastructure rates.

Offline processing used identical HTML for seven static fixtures, one warm-up
and 100 measured repetitions per extractor/case. Median per-case wall times,
then the median across cases, were **0.276 ms raw Crawl4AI**, **0.376 ms pruned
Crawl4AI** and **0.331 ms Scrapling Markdown**. All retained 26/26 facts.
The extra pruning work was about 0.1 ms at that median. CPU totals/means are
retained too; short operations can fall below Windows CPU-accounting ticks,
so a zero per-operation CPU sample does not establish zero processing cost.

## Adoption decision

Reuse Deep Agent's default public reader and Nessie's existing capability
worker instead of adding `web_read`, a second planner or another Python
service. Search remains host-configured and metered. Browser crawling remains
optional until a concrete adapter has a tested egress contract and useful
matched results. The benchmark data remains an opt-in basis for that decision.

## Evidence and limits

The [full protocol and source audit](../../research-crawler-evaluation.md)
describes the current reachability path, proposed contract and reproducible
commands. [Results](results.json) retain run/source/version metadata, summaries
and offline processing data; [288 measurements](measurements.jsonl) retain
individual attempts without redistributing page bodies. Complete HTML,
Markdown and engine logs remain at
`D:\BuildArtifacts\nessie\research-crawler-evaluation` on Maxis, outside the
disposable worktrees. The dated Windows dependency lock is committed with the
runner.

Four configurations ran in `run-02` at source `35391835f1`; the same seeded
corpus/order was used for HTTP-only Crawl4AI in `run-03-http` at `ed921a8a32`
and the hybrid in `run-04-hybrid` at `6ec0fa0992`. Offline processing used the
100-repeat run at `ed921a8a32`. The exact full SHAs and start times are in the
results. The later source changes add configurations and CPU aggregation;
they do not change the previously evaluated extraction paths.

This is a small, sequential public-page benchmark on a shared Windows host
with artifacts/browser profiles on SATA D:. Latency had substantial variance;
engine order and shared-host/disk/network effects are not isolated. Treat the
timings as observed candidate performance, not a causal or production speed
guarantee. Token/retention comparisons are stronger evidence for the cleanup
choice. RSS is sampled at nominal 50 ms intervals and can miss short peaks;
request CPU measurements are lower bounds. No production Linux/container,
concurrent crawl, site-discovery yield, CAPTCHA/login/paywall, PDF, fresh
research-answer or signed-in Nessie agent evaluation was performed. No claim
about those capabilities or actual production dollar savings follows from this
experiment.
