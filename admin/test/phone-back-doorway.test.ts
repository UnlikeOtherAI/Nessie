import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

// ─── One reusable control ────────────────────────────────────────────────────

test('every phone Back doorway renders through the one shared PhoneBackButton', () => {
  const navigation = readSource('../src/navigation/PhoneNavigationButton.tsx')
  // The doorway renders the one resolver's decision and never re-derives it.
  assert.match(navigation, /resolveBackAction\(location\.pathname\)/)
  assert.doesNotMatch(navigation, /getPhoneNavigationBackTarget/)
  // Ownership order lives in the resolver: a registered owner first, the
  // route's deterministic Back second, nothing at a root.
  const resolver = readSource('../src/navigation/back.ts')
  assert.ok(
    resolver.indexOf('const owner = owners?.active')
      < resolver.indexOf('const target = getPhoneNavigationBackTarget('),
    'an owner must resolve before the route parent',
  )
  const provider = readSource('../src/layouts/admin-shell/PhoneNavigationProvider.tsx')
  assert.match(provider, /owners: localBack/)

  const column = readSource('../src/components/shared/column-browser/ColumnBrowserColumn.tsx')
  assert.match(column, /PhoneBackButton/)
  assert.doesNotMatch(column, /<svg/, 'no second hand-drawn Back icon')
})

test('registrations use explicit numeric priority, never mount order', () => {
  const context = readSource('../src/navigation/LocalBackContext.tsx')
  assert.match(context, /LOCAL_BACK_PRIORITY/)
  assert.match(context, /columnBackPriority/)
  assert.match(context, /useLayoutEffect/)
  // A column browser carries that precedence onto the stage it pushes.
  const viewport = readSource('../src/components/shared/column-browser/ColumnBrowserViewport.tsx')
  assert.match(viewport, /columnBackPriority\(index\)/)

  const hook = readSource('../src/navigation/local-back-registry.ts')
  assert.match(hook, /byPriority\(right\) - byPriority\(left\)/)
})

test('admin column-browser pages delegate Back to the shared column, with no ad-hoc phone Back buttons', () => {
  for (const page of [
    '../src/pages/WorkflowsPage.tsx',
  ]) {
    const source = readSource(page)
    assert.doesNotMatch(source, /aria-label="Back/, `${page} must not render its own Back button`)
    assert.doesNotMatch(source, />Back</, `${page} must not render an ad-hoc Back label`)
  }
})

test('app detail keeps Apps as its one visible return doorway', () => {
  // Step 9: the page's own Back moved into `ScreenHeader`'s leading lane. On
  // a phone the shared doorway renders it; on a wide layout the header renders
  // this `onBack` because the registry says the screen has a parent. Both run
  // the one resolver — a hand-written `/admin/apps` here would drop the `?filter=`
  // the catalogue keeps its view in (`apps-back-to-catalogue.test.ts`).
  const page = readSource('../src/pages/AppDetailPage.tsx')
  assert.match(page, /usePhoneNavigation/)
  assert.match(page, /phoneNavigation\.performBack\(\)/)
  // No layout fork: a wide layout that navigated to its own `/admin/apps` instead
  // dropped the `?filter=` the catalogue keeps its view in, and the reader
  // landed on the view the page was loaded with rather than the one they left.
  assert.doesNotMatch(page, /usePhoneLayout/)
  assert.doesNotMatch(page, /phoneLayout &&/)
  assert.match(page, /<ScreenHeader/)
  assert.match(page, /backLabel=\{t\('detail\.back'\)\}/)
  assert.doesNotMatch(page, /<header/, 'no second header beside the ScreenHeader')
})

// ─── Column browser doorway ──────────────────────────────────────────────────

test('a pushed column browser column owns Back through its stage, registered once', () => {
  // docs/navigation/overview.md §6: on `single` the deeper columns are nested stages,
  // so the layer's own registration is the only one — a retained column can
  // no longer compete for the doorway because it is no longer rendered.
  const viewport = readSource('../src/components/shared/column-browser/ColumnBrowserViewport.tsx')
  assert.match(viewport, /<NestedStage/)
  assert.match(viewport, /priority=\{columnBackPriority\(index\)\}/)
  assert.match(viewport, /id=\{stageId\(index\)\}/)
  assert.match(viewport, /ColumnBackProvider/)
  // Column 0 is the page, not a layer, so its Back is an ordinary owner only
  // while that route is exposed. A document stage over it owns Back instead.
  assert.match(viewport, /active: stacked && !routeCovered && baseReport !== undefined/)
  assert.match(viewport, /useOverlayLayerCovered/)
  assert.doesNotMatch(viewport, /phoneVisible/)

  const column = readSource('../src/components/shared/column-browser/ColumnBrowserColumn.tsx')
  // The column reports its Back up the one-way channel and registers nothing.
  assert.doesNotMatch(column, /useLocalBack\b/)
  assert.match(column, /reportBack\(index, \{ label: backLabel, onBack: runBack \}\)/)
  assert.match(column, /stacked\s*\? <PhoneNavigationButton/)
  // A plain track keeps the shared circular Back beside the column title.
  assert.match(column, /: <PhoneBackButton label=\{backLabel\} onBack=\{onBack\}/)

  const context = readSource('../src/navigation/LocalBackContext.tsx')
  assert.match(context, /reportBack: \(\(index: number, report: ColumnStageReport \| null\) => void\) \| null/)
  assert.doesNotMatch(context, /phoneVisible/)

  // The doorway no longer reads the column context at all: the stack decides
  // which layer is interactive.
  const navigation = readSource('../src/navigation/PhoneNavigationButton.tsx')
  assert.doesNotMatch(navigation, /useColumnBackContext/)
})

test('every workflow detail column declares its shared Back action', () => {
  for (const path of [
    '../src/pages/WorkflowsPage.tsx',
    '../src/components/features/workflows/WorkflowFailedRunsColumn.tsx',
  ]) {
    const source = ts.createSourceFile(path, readSource(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const columns: ts.JsxAttributes[] = []
    const visit = (node: ts.Node): void => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
        && node.tagName.getText(source) === 'ColumnBrowserColumn') {
        columns.push(node.attributes)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    assert.ok(columns.length > 0, `expected workflow detail columns in ${path}`)
    for (const column of columns) {
      const props = column.properties.filter(ts.isJsxAttribute)
      const showBack = props.filter((prop) => prop.name.getText(source) === 'showBack')
      assert.equal(showBack.length, 1, `missing or duplicate showBack in ${path}`)
      const visible = showBack[0]?.initializer
      assert.ok(!visible || (ts.isJsxExpression(visible) && visible.expression?.kind === ts.SyntaxKind.TrueKeyword),
        `workflow detail must expose Back in ${path}`)
      const handlers = props.filter((prop) => prop.name.getText(source) === 'onBack')
      assert.equal(handlers.length, 1, `missing or duplicate onBack in ${path}`)
      assert.ok(handlers[0]?.initializer, `missing Back handler in ${path}`)
    }
  }
})
