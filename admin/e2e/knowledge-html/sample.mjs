// The mockup the HTML viewer fixtures open: a small landing page with its own
// styles, one stylesheet kept in a sibling folder and one script, so a preview
// shows something a person would recognise and the checks have real markup.
export const sampleHtml = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Report</title>
    <link rel="stylesheet" href="assets/report.css">
    <script>parent.document.body.dataset.injected="yes"</script>
    <style>
      body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #1f2933; background: #f6f7f9; }
      header { padding: 48px 24px; background: #ffffff; border-bottom: 1px solid #e2e6ea; text-align: center; }
      h1 { margin: 0 0 8px; font-size: 32px; }
      main { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); padding: 24px; }
      .card { padding: 16px; background: #ffffff; border: 1px solid #e2e6ea; border-radius: 12px; }
      .card strong { display: block; font-size: 28px; }
      button { padding: 8px 16px; border: 0; border-radius: 8px; background: #146c43; color: #ffffff; font: inherit; }
    </style>
  </head>
  <body>
    <header>
      <h1>Report title</h1>
      <p>Original text</p>
      <button onclick="counter()">Count</button>
      <a href="#week">This week</a>
    </header>
    <main id="week">
      <div class="card"><strong>128</strong> visits this week</div>
      <div class="card"><strong>42</strong> new sign-ups</div>
      <div class="card"><strong>7</strong> open questions</div>
    </main>
    <script>function counter(){document.querySelector("button").textContent="1"}</script>
  </body>
</html>
`
