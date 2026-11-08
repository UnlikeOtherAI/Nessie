# Clients and Finance verification evidence

This record separates executed fixture evidence from product acceptance. It does not enable financial effects or replace the 117 scenario-specific evaluations. Fixtures contain fictional customers only. Screenshots, logs and database state stay outside Git.

## Executed checkpoints

| Source revision | Host and interface | Observed result | External record |
| --- | --- | --- | --- |
| 087161e775938ea3c08eacc51f2f4e8e94fc8c03 | Maxis Windows, pnpm 10.22/Turbo, local-only React component interfaces | Finance 7/7 and shared picker 9/9 passed; zero skipped | D:/BuildArtifacts/nessie/clients-finance-build/087161e775938ea3c08eacc51f2f4e8e94fc8c03/private-ui-1/result.json and run.log |
| 087161e775938ea3c08eacc51f2f4e8e94fc8c03 | Maxis Chromium 1248, actual router/menu/Clients details, 1280×900 and 390×900 | Full live-client journey completed 71 evidence entries | C:/Users/ondre/.nessie/testing/clients-finance-build/087161e775938ea3c08eacc51f2f4e8e94fc8c03/live-browser-1/shots/evidence.json |
| 087161e775938ea3c08eacc51f2f4e8e94fc8c03 | Same browser, canonical portalled AttachmentViewer and actual page_inspect | All4 ordinary/private×viewport cases completed; private filename/body withheld, generic Back, authenticated bytes and close focus passed | C:/Users/ondre/.nessie/testing/clients-finance-build/087161e775938ea3c08eacc51f2f4e8e94fc8c03/attachment-private-1/evidence.json |
| 0425aaf82a3bbd8446e4d1bd071853d6a3952ab0 | Maxis, exported exclusive clients_finance DB, Turbo draft gate | API 26/26 and schema 4/4 passed, zero skipped; named linked-file metadata and disposal/access cases executed | D:/BuildArtifacts/nessie/clients-finance-build/0425aaf82a3bbd8446e4d1bd071853d6a3952ab0/evidence-rerun-1 |
| 0425aaf82a3bbd8446e4d1bd071853d6a3952ab0 | Maxis, bounded API type/prerequisite graph | 81 tasks passed, 49 cached | Same evidence-rerun-1 run.log |
| 94ab21e1eb458e91037c20f8c2f8374c549e0beb | Maxis, exclusive DB and Turbo client gate | API 33/33 and schema 4/4 passed, zero skipped | D:/BuildArtifacts/nessie/clients-finance-build/94ab21e1eb458e91037c20f8c2f8374c549e0beb/focused-rerun-1 |
| fba4b6028e611160d470e987e04548bade963d33 | Maxis PostgreSQL, fresh migration plus forward upgrade |747 migrations applied, zero pending; 7 new draft SQL guard cases passed; upgrade preserved 12 draft/19 operation/18 event fingerprints | D:/BuildArtifacts/nessie/clients-finance-build/fba4b6028e611160d470e987e04548bade963d33/durable-api-3 |

| c881331cf37cb061ed28d13c3f1b82123e3bb092 | Maxis, exported exclusive PostgreSQL and Turbo focused gates | Client API 67/67 + schema 6/6; draft/evidence API 34/34 + schema 6/6; admin input 10/10; zero skipped. Later types failed and browser did not run | D:/BuildArtifacts/nessie/clients-finance-build/c881331cf37cb061ed28d13c3f1b82123e3bb092/evidence-integration-2 |
| 20b593abb5baf1b656d7f246383f9e87e7922813 | Maxis PostgreSQL, three forward books migrations and focused Turbo books gate | Forward deployment passed; books API/database 55/55, schema 2/2, Xero identity 1/1, zero skipped. Includes 31 provider activation/isolation/lock regressions. Fresh installation and browser acceptance remain separate | D:/BuildArtifacts/nessie/clients-finance-build/20b593abb5baf1b656d7f246383f9e87e7922813/integrated-books-3 |

| 608640bd52d970a72eee26ec3f23987dd696b4c2 | Maxis, fresh isolated PostgreSQL and admin semantic graph | All 750 migrations applied; zero unfinished. Fixture lint and all 16 type/prerequisite tasks passed. Both browser runs remained incomplete | D:/BuildArtifacts/nessie/clients-finance-build/608640bd52d970a72eee26ec3f23987dd696b4c2/browser-and-fresh-4 |

## Live client browser scope

The fixture uses the real shell, shared controls, routing, Clients business/person/generic-person sections and explicit canonical Finance endpoint answers. The viewer is a selected-team fictional pilot with two same-name clients and permitted distinguishing email/native IDs. It exercises menu entry, exact selection, reciprocal entry, Back/reload, paging and invalid-cursor restart; named empty, unavailable, denied, unsupported, unconfigured, schema and binding states; retained-layer and same-team renewal; old successful responses after team/principal/pilot retirement; native fixed-tab/header projection; seven locales, long names and zoom. Request observations assert the enabled read-only boundary. It is not a live provider integration or physical native-app test.

The page-assistant observation assertions execute the production browser toolkit. The screenshot interface returned its supported screenshot_unsupported_content refusal for the live page; the fixture preserves that refusal and does not claim an image grant or weaken the production capture guard. Ordinary Playwright screenshots document what the authorised human sees. The separate portal test positively observes the ordinary filename and excludes its private counterpart and private text body. Structured Finance model reads remain unavailable.

## Rendered states and pending acceptance

The coordinator inspected loaded desktop/phone Finance entry, live homonym selection and exact context, refusal, and private attachment states. Final PR screenshots must be recaptured after the dependent draft surface and any later visible changes land. Base 802a91497cda6111eaefcaee78974f288d3742fe captures are retained separately; its loading desktop Finance attempt is excluded. New live/draft/private-preview states have no prior equivalent. Only visibly changed states belong in the PR comparison table.

The draft UI, original CRM create-and-return, eligible existing-file selection, live Access-rules grant/revoke flow, books ownership, authoritative financial observations, issuance and learned-model admission are not established by these browser results. Current source still withholds the corresponding unavailable capability. The complete central evaluations remain unchecked pending their full evidence audit. Earlier failed runs and retained databases are preserved; later success does not relabel them as passes.

## Corrected component discovery

The 750eef3986 run selected only the three evidence-picker cases from test:ui:finance-drafts. The editor’s twelve cases render through an imported fixture and were omitted by direct-import detection. They are unexecuted at that checkpoint, not passed or skipped. Revision 20b593abb5 follows local fixture imports transitively and has three passing machine-only selector regressions. At 20b593abb5, the corrected local draft/evidence suite passed 15/15, current clients 13/13 and books 11/11; semantic types also passed. Both browser suites failed on early asynchronous assertions, so their partial manifests are not acceptance. Failed logs, databases and partial screenshot manifests are retained.

## Browser-only checkpoint and runner correction

At fdd4b2e82dc8d60fc6eea8dbf68cc36db45c4ea8 on Maxis, browser-5 captured all eleven draft main/recovery states at both 1280 and 390 px. Evidence-source selection then refused a synthetic ticket whose status was incorrectly pending; the production TaskStatus contract requires inbox or another supported enum value. The fixture now validates the ticket, attachment list and evidence page with canonical schemas. The draft manifest remains completed:false; later evidence, filter/paging, View-only, expiry and locale paths did not run.

The external books launcher was empty. Its exit code 0 recorded by the old controller is not a books pass: no books manifest or screenshots exist. That failed attempt remains retained at D:/BuildArtifacts/nessie/clients-finance-build/fdd4b2e82dc8d60fc6eea8dbf68cc36db45c4ea8/browser-5. The tracked books runner now owns the shared source-checked Vite lifecycle and can run directly through its package command. Follow-up controllers must require an exact-revision completed manifest, no failures and the expected desktop/phone entries in addition to process success. No central acceptance box is checked.

## Browser-6 diagnosis

At 4f6995e3e41e03015a27666300e86985a0397e09 on Maxis, draft recovery/conflict/deletion passed at both widths, and desktop evidence loading, refusal and exact same-name file linking passed. The hidden-selection assertion expected a retired dialog to reopen. A separate bounded diagnostic confirmed the editor re-admits current access, keeps zero links and exposes Choose existing file; the old dialog correctly remains closed. The journey now waits for retirement while hidden, requires no late link, then explicitly opens a fresh source selection. No product permission or freshness fence was weakened. The completed:false manifest and diagnostic timings remain in browser-6.

The books runner passed every desktop ownership, refusal/retry, privacy and actual Access-rule form case. Its phone run stopped because Accounts is an option inside the shared collapsed TabBar. The runner now opens that selector and scrolls the changed books section into view before capturing it. First-time empty inventory, unselected new draft and bill-to picker captures are also added for desktop and phone. Both whole suites still require execution at the corrected revision.
