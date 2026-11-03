/**
 * Document bodies for the folder-sync projection tests.
 *
 * `EDITOR_PAGES` are what the knowledge editor itself stores: each was typed
 * as plain HTML and passed through the editor's schema (StarterKit, the
 * knowledge table kit with its wrapper, the wikilink and widget-embed nodes)
 * with TipTap's `getHTML()`, so they carry the editor's real serialisation —
 * `<li><p>`, `colspan="1"`, the `tableWrapper` div, link `target`/`rel`, the
 * trailing empty paragraph. They are ordinary company notes, the pages the
 * acceptance goal says must come out `exact`.
 */
export const EDITOR_PAGES: Record<string, string> = {
  'meeting notes with task glyphs':
    '<h1>Weekly sync — 3 November</h1><p>Attendees: Ondrej, Kateřina, Jakub</p><h2>Decisions</h2><ul><li><p>Ship the '
    + 'folder sync preview to the UnlikeOtherAI team first.</p></li><li><p>Keep spreadsheets <strong>read-only</strong> '
    + 'on disk for now.</p></li></ul><h2>Action items</h2><ul><li><p>☐ Jakub: draft the rollout note by Friday</p></li>'
    + '<li><p>☑ Ondrej: book the review slot</p></li></ul><p>Next meeting: Monday 10:00, same room.</p>',
  'onboarding checklist with nested ordered list and quote':
    '<h1>Onboarding checklist</h1><p>Welcome aboard! Work through these in order during your first week.</p><ol><li><p>'
    + 'Sign the contract and return it to HR.</p></li><li><p>Set up your laptop:</p><ol><li><p>Install the password '
    + 'manager.</p></li><li><p>Enable full-disk encryption.</p></li></ol></li><li><p>Read the <a target="_blank" '
    + 'rel="noopener noreferrer nofollow" href="https://nessie.works/handbook">company handbook</a>.</p></li></ol>'
    + '<blockquote><p>Questions? Ask in the <em>#welcome</em> channel — someone will answer within the hour.</p>'
    + '</blockquote><p></p>',
  'project brief with a table':
    '<h2>Q4 project brief</h2><p>The goal is to cut onboarding time from <strong>10 days</strong> to <strong>4 days'
    + '</strong> by the end of the quarter.</p><div class="tableWrapper"><table style="min-width: 75px;"><colgroup><col '
    + 'style="min-width: 25px;"><col style="min-width: 25px;"><col style="min-width: 25px;"></colgroup><tbody><tr><th '
    + 'colspan="1" rowspan="1"><p>Milestone</p></th><th colspan="1" rowspan="1"><p>Owner</p></th><th colspan="1" '
    + 'rowspan="1"><p>Due</p></th></tr><tr><td colspan="1" rowspan="1"><p>Discovery interviews</p></td><td colspan="1" '
    + 'rowspan="1"><p>Kateřina</p></td><td colspan="1" rowspan="1"><p>15 Nov</p></td></tr><tr><td colspan="1" '
    + 'rowspan="1"><p>Prototype</p></td><td colspan="1" rowspan="1"><p>Jakub</p></td><td colspan="1" rowspan="1"><p>29 '
    + 'Nov</p></td></tr><tr><td colspan="1" rowspan="1"><p>Pilot with two teams</p></td><td colspan="1" rowspan="1"><p>'
    + 'Ondrej</p></td><td colspan="1" rowspan="1"><p>13 Dec</p></td></tr></tbody></table></div><p>Budget: about '
    + '€12,500 (~20% contingency included).</p>',
  'runbook with a code block and rule':
    '<h1>Runbook: restart the API</h1><p>Use this when the health check fails for more than five minutes.</p><ol><li>'
    + '<p>Check the dashboard first.</p></li><li><p>Run the restart:</p></li></ol><pre><code class="language-bash">ssh '
    + 'deploy@app-1\nsudo systemctl restart nessie-api</code></pre><p>Then confirm <code>GET /health</code> returns '
    + '<code>200</code>. If it does not, page the on-call engineer.</p><hr><p><em>Last reviewed by the platform team.'
    + '</em></p>',
  'policy with links, nested bullets and strikethrough':
    '<h2>Expense policy</h2><p>Keep receipts for anything over $50. Submit claims within 30 days at <a target="_blank" '
    + 'rel="noopener noreferrer nofollow" href="https://expenses.example.com/new">expenses.example.com</a>.</p><ul><li>'
    + '<p>Travel: economy class only.</p></li><li><p>Meals: up to $40 per day when travelling.</p><ul><li><p>Alcohol is '
    + 'not reimbursed.</p></li></ul></li><li><p>Equipment: ask your manager first.</p></li></ul><p>Old rule: <s>receipts '
    + 'for anything over $25</s>.</p>',
  'one-line note':
    '<p>Short note to self: call the landlord about the heating. Their number is in the shared contacts.</p>',
  'aligned table':
    '<h2>Hiring pipeline</h2><div class="tableWrapper"><table style="min-width: 75px;"><colgroup><col style="min-width: '
    + '25px;"><col style="min-width: 25px;"><col style="min-width: 25px;"></colgroup><tbody><tr><th colspan="1" '
    + 'rowspan="1"><p>Role</p></th><th colspan="1" rowspan="1" style="text-align: center;"><p>Open</p></th><th colspan="1" '
    + 'rowspan="1" style="text-align: right;"><p>Budget</p></th></tr><tr><td colspan="1" rowspan="1"><p>Backend engineer'
    + '</p></td><td colspan="1" rowspan="1" style="text-align: center;"><p>2</p></td><td colspan="1" rowspan="1" '
    + 'style="text-align: right;"><p>€140k</p></td></tr><tr><td colspan="1" rowspan="1"><p>Designer</p></td><td '
    + 'colspan="1" rowspan="1" style="text-align: center;"><p>1</p></td><td colspan="1" rowspan="1" style="text-align: '
    + 'right;"><p>€90k</p></td></tr></tbody></table></div><p></p>',
  'call notes with plain email, phone and hard breaks':
    '<h3>Customer call — Acme Ltd.</h3><p>They want SSO before signing. Contact: jana.novak@acme.example, +420 777 123 '
    + '456.</p><p>Follow-ups:<br>1) send the security questionnaire<br>2) share the pricing sheet</p>',
  'mixed marks, nested marks and spaced bold':
    '<p><strong><em>both</em></strong> and <a target="_blank" rel="noopener noreferrer nofollow" href="/x"><strong>bold '
    + 'link</strong></a>, a<strong> b </strong>c, <code>a`b</code> and <code> x </code></p>',
  'text Markdown would read as syntax':
    '<p># not a heading</p><p>1. not a list</p><p>- not a bullet</p><p>&gt; not a quote</p><p>---</p><p>2024) a year'
    + '</p><p>R&amp;D &amp; snake_case_name, C# and 1 &lt; 2, [draft] *star* _under_ `tick` \\ back, ~5 min, '
    + 'https://nessie.works/login and example.com</p><h2>Status #</h2>',
  'blank lines, breaks and non-breaking spaces':
    '<p></p><p>first</p><p></p><p></p><p>a&nbsp;b<br><br>after two breaks</p><p><br>leading break</p><p></p>',
  'adjacent lists stay apart':
    '<ul><li><p>a</p></li></ul><ul><li><p>b</p></li></ul><ol><li><p>c</p></li></ol><ol start="2"><li><p>d</p></li></ol>',
  'loose list item with two paragraphs and code':
    '<ul><li><p>a</p><p>b</p></li><li><p>c</p></li></ul><ol><li><p>step</p><pre><code>run it</code></pre></li></ol>'
    + '<ul><li><p>config</p><pre><code class="language-yaml">a: 1\n\nb: 2</code></pre></li><li><p>after</p></li></ul>',
}

/**
 * Bodies other writers store: markdown-it's own HTML (the DeepWater report
 * import and Markdown file projections), and the worker tests' plain bodies.
 */
export const IMPORTED_PAGES: Record<string, string> = {
  'markdown-it import with tight lists and an aligned table':
    '<h2>Agenda</h2>\n<ul>\n<li>One</li>\n<li>Two\n<ul>\n<li>Nested</li>\n</ul>\n</li>\n</ul>\n<table>\n<thead>\n<tr>\n'
    + '<th>Name</th>\n<th style="text-align:right">Qty</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td>Pens</td>\n'
    + '<td style="text-align:right">4</td>\n</tr>\n</tbody>\n</table>\n',
  'worker test body': '<p>Restart the service, then check logs.</p>',
  'agent draft with a link and an image':
    '<p>See <a href="https://example.com/a b?x=(1)">the odd link</a> and <img src="/api/attachments/x.png" alt="shot">.</p>',
}

/** Constructs Markdown cannot carry, and the reason each must be reported with. */
export const LOSSY_PAGES: Record<string, { html: string; reasons: string[] }> = {
  'resolved wikilink': {
    html: '<p>See <a data-kb-page-id="11111111-1111-4111-8111-111111111111" class="kb-wikilink">Runbook</a>.</p>',
    reasons: ['round_trip_mismatch', 'wikilink'],
  },
  'unresolved wikilink': {
    html: '<p><a data-kb-unresolved-title="Later" class="kb-wikilink kb-wikilink-unresolved">Later</a></p>',
    reasons: ['round_trip_mismatch', 'wikilink'],
  },
  'widget embed': {
    html: '<p>Revenue:</p><div data-dashboard-embed-id="22222222-2222-4222-8222-222222222222"></div><p></p>',
    reasons: ['round_trip_mismatch', 'widget_embed'],
  },
  'note-highlight anchor': {
    html: '<p>The <span class="kb-note-highlight" data-note-id="n1" tabindex="0" role="button">deadline</span> moved.</p>',
    reasons: ['note_anchor'],
  },
  underline: { html: '<p><u>underlined</u> words</p>', reasons: ['round_trip_mismatch'] },
  'table without a header row': {
    html: '<table><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table>',
    reasons: ['round_trip_mismatch'],
  },
  'merged cells': {
    html: '<table><tbody><tr><th colspan="2"><p>wide</p></th></tr><tr><td><p>a</p></td><td><p>b</p></td></tr>'
      + '</tbody></table>',
    reasons: ['round_trip_mismatch'],
  },
  'embedded frame and custom element': {
    html: '<p>x</p><iframe src="https://example.com"></iframe><nessie-chart>numbers</nessie-chart>',
    reasons: ['round_trip_mismatch', 'unknown_element'],
  },
  'stored script beside ordinary content (admin table fixture)': {
    html: '<h1>Saved research</h1><table onclick="window.bad=1"><tbody><tr><th>Decision</th><th>Check first</th></tr>'
      + '<tr><td><strong>Installation</strong></td><td>Heat-loss survey</td></tr></tbody></table><p><a '
      + 'href="https://example.com">Sources</a></p><script>window.bad=1</script><p><a href="javascript:alert(1)">'
      + 'Unsafe link</a></p>',
    reasons: ['round_trip_mismatch', 'unknown_element'],
  },
  'bold ending in punctuation glued to a word': {
    html: '<p><strong>Note:</strong>glued</p>',
    reasons: ['round_trip_mismatch'],
  },
}
