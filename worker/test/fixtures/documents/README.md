The upstream fixtures come from the MIT-licensed
[Kreuzberg LTS test documents](https://github.com/kreuzberg-dev/kreuzberg-lts/tree/main/test_documents/iwork).
They contain Snappy-framed IWA text, rather than a preview PDF or filename-derived text.

- `sample.pages`: upstream blob `a316e97458093068849c10e701fc99e31b0f2677`, “Hello World from Pages”.
- `sample.key`: upstream blob `b01b92130dcd8caff5d388b7cc373831d37f4ef7`, “Hello World from Keynote”.

- `sample.numbers`: upstream blob `40e3b010bb4d4055ce82cf59416ddcad5257cf67`, a real cell-storage workbook.
- `sample.doc`: upstream `test_documents/doc/unit_test_lists.doc`, blob `b17cfea42e1e9dd47fdd43efc96c18fdddcb608e`.
- `sample.docx`, `sample.odt`, `sample.odp` and `sample.hwpx`: minimal ZIP/XML containers generated for these tests, with readable paragraphs and a Word table.

- `blank.docx`: the generated Word fixture with its text nodes cleared, used to verify empty paragraphs produce an explicit empty preview.
