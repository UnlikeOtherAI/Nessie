# Components the native screens still need

The developer decided on 2026-12-24:

- The missing `packages/mobile-ui` components are added. They stay `proposed` until approved from their pictures.
- The server draws no pictures for the apps. Wireframes, diagrams, HTML files and newsletter designs are drawn on the phone.
- The apps include a WebRTC library, so agents with an OpenAI voice keep that voice.
- The web engine leaves the apps although the in-app assistant can no longer read or press a page. It explains and links.

Each part below lands on iOS and Android together, with the screens that use it.

| Part | Components | Used by |
| --- | --- | --- |
| A. Charts | `NessieSeriesChart`, `NessieDonutChart`, `NessieGauge`, `NessieScatterChart`, `NessieSparkline`, `NessieBarRows`, `NessieArrangeGrid` | Dashboards (including moving and resizing widgets), a computer's processor and graphics history |
| B. Marks and pickers | `NessieColorPicker`, `NessieBrandMark`, `NessieStageMark`, `NessiePictureGrid`, a disabled `NessieChoiceRow`, a font sample on a choice row, person tones, the icons the web uses and the vocabulary lacks | Sales stages, website chat, issuer accent, inbox and People rows, mail providers, newsletter pictures and fonts, Family |
| C. Media and voice | `NessieMediaPlayer`, the WebRTC voice client | Audio and video in client messages, chat and documents; calls with an OpenAI voice |
| D. Writing | Formatting on a selection in `NessieRichTextEditor`, notes on a passage, `NessieTextDiff` | Documents, page notes, version comparison, the iOS mail composer |
| E. Spreadsheets | `NessieSheetGrid`, a formula line | Spreadsheets: reading, editing, formatting, sorting, filtering, live presence |
| F. Drawings | A read-only `NessieWorkflowCanvas` for team diagrams, workflow previews and Mermaid flowcharts, `NessieVectorImage`, the wireframe view, the HTML reading view | Messages, cards, wireframes, HTML and SVG files |
| G. Email canvas | `NessieEmailCanvas`, its thumbnail | The newsletter builder, design thumbnails, outreach and newsletter previews |

## Rules for every part

- Spreadsheets are calculated by the workbook engine the server already runs (`packages/knowledge/src/spreadsheet`). A
  phone sends typed operations and draws the values it gets back, so no second engine is built into the apps.
- A component holds no product words, reads nothing from the network and knows no Nessie type. The screen gives it values
  and callbacks.
- A drawing always has words beside it or in its accessibility tree: every value, step and link can be reached without
  seeing the picture.
- Scripts in a file never run. An HTML or wireframe view draws structure and style only and loads nothing by itself.
