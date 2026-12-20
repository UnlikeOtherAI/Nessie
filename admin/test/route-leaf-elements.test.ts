import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import { DECLARED_ROUTER_FILES } from '../../scripts/lint-navigation-surfaces.mjs'

const ROUTER_FILES = [...DECLARED_ROUTER_FILES, 'admin/src/router-shared-document.tsx']

const propertyName = (node: ts.PropertyName): string | undefined =>
  ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : undefined

const collectElementlessLeafRoutes = (file: string, source: string): string[] => {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const missing: string[] = []

  const visitRouteObject = (node: ts.ObjectLiteralExpression, parentPath: string): void => {
    const props = new Map<string, ts.Expression>()
    for (const prop of node.properties) {
      if (!ts.isPropertyAssignment(prop)) continue
      const name = propertyName(prop.name)
      if (name) props.set(name, prop.initializer)
    }

    const pathInit = props.get('path')
    const ownSegment = pathInit && (ts.isStringLiteral(pathInit) || ts.isNoSubstitutionTemplateLiteral(pathInit))
      ? pathInit.text
      : ''
    const fullPath = ownSegment.startsWith('/') || !parentPath
      ? (ownSegment || parentPath || '<index>')
      : `${parentPath === '/' ? '' : parentPath}/${ownSegment}`
    const label = props.has('index') ? `${parentPath || '/'} (index)` : fullPath

    const childrenInit = props.get('children')
    if (childrenInit && ts.isArrayLiteralExpression(childrenInit)) {
      for (const child of childrenInit.elements) {
        if (ts.isObjectLiteralExpression(child)) {
          visitRouteObject(child, ownSegment ? fullPath : parentPath)
        }
      }
      return
    }

    const hasRenderTarget = props.has('element') || props.has('Component') || props.has('lazy')
    if ((props.has('path') || props.has('index')) && !hasRenderTarget) {
      missing.push(`${file}: ${label}`)
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'createBrowserRouter') {
      const arg = node.arguments[0]
      if (arg && ts.isArrayLiteralExpression(arg)) {
        for (const el of arg.elements) {
          if (ts.isObjectLiteralExpression(el)) visitRouteObject(el, '')
        }
      }
      return
    }
    if (ts.isArrowFunction(node) && ts.isArrayLiteralExpression(node.body)) {
      for (const el of node.body.elements) {
        if (ts.isObjectLiteralExpression(el)) visitRouteObject(el, '')
      }
      return
    }
    ts.forEachChild(node, visit)
  }

  visit(tree)
  return missing
}

test('every leaf route in declared router files specifies element, Component, or lazy', () => {
  const missing: string[] = []
  for (const file of ROUTER_FILES) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
    missing.push(...collectElementlessLeafRoutes(file, source))
  }
  assert.deepEqual(
    missing,
    [],
    'Leaf routes without element/Component emit React Router console warnings on every navigation; '
    + 'use `element: null` for parent-rendered child routes.',
  )
})
