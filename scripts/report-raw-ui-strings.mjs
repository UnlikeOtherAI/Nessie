import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const sourceRoot = join(root, 'admin/src');
const checkedAttributes = new Set([
  'aria-label', 'title', 'placeholder', 'label', 'description', 'emptyLabel',
  'errorLabel', 'loadingLabel', 'confirmLabel', 'cancelLabel', 'body', 'caption',
  'heading', 'summary', 'hint', 'message', 'alt', 'searchPlaceholder', 'tooltip',
]);
// These existing computer-management screens still need localization. An
// explicit file list keeps that debt from exempting every future screen in
// the directory. Remove a file when its visible copy joins the catalogs.
const legacyExecutorUiFiles = new Set([
  'pages/ExecutorDetailPage.tsx',
  'pages/ExecutorSessionPage.tsx',
  'pages/ExecutorSessionsPage.tsx',
  'pages/ExecutorsPage.tsx',
  'components/features/executors/ExecutorActivityPanel.tsx',
  'components/features/executors/ExecutorCodingAgents.tsx',
  'components/features/executors/ExecutorCodingSessions.tsx',
  'components/features/executors/ExecutorDesktopCompanionPanel.tsx',
  'components/features/executors/ExecutorDetailPanels.tsx',
  'components/features/executors/ExecutorDraftsDialog.tsx',
  'components/features/executors/ExecutorGrantedSuite.tsx',
  'components/features/executors/ExecutorHostSessionList.tsx',
  'components/features/executors/ExecutorLocalMcpPanel.tsx',
  'components/features/executors/ExecutorMcpServers.tsx',
  'components/features/executors/ExecutorOverviewPanel.tsx',
  'components/features/executors/ExecutorPairDialog.tsx',
  'components/features/executors/ExecutorPairingPendingNotice.tsx',
  'components/features/executors/ExecutorPairingReview.tsx',
  'components/features/executors/ExecutorPermissionsPanel.tsx',
  'components/features/executors/ExecutorPermittedPrograms.tsx',
  'components/features/executors/ExecutorReachableFolders.tsx',
  'components/features/executors/ExecutorReviewDialogs.tsx',
  'components/features/executors/ExecutorReviewedPolicy.tsx',
  'components/features/executors/ExecutorRunLauncherDialog.tsx',
  'components/features/executors/ExecutorSessionSharing.tsx',
  'components/features/executors/ExecutorTerminalScreen.tsx',
  'components/features/executors/ExecutorsTable.tsx',
]);

export const isLegacyExecutorUiFile = (file) => legacyExecutorUiFiles.has(file.replaceAll('\\', '/'));

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(path));
    else if (extname(entry.name) === '.tsx') files.push(path);
  }
  return files;
}

const isTechnicalExample = (value, node) => {
  if (/^(?:https?:|[\w.-]+@[\w.-]+|[\w.-]+\.[a-z]{2,}|\{|#)/i.test(value)) return true;
  if (/^\/\S+$/.test(value)) return true;
  if (/^[A-Z0-9/ .:_-]+$/.test(value)) return true;
  if (/^(?:Google|Microsoft|iCloud|openai|TLS|STARTTLS)$/.test(value)) return true;
  if (/^[A-Za-z]+\/[A-Za-z_]+$/.test(value)) return true;
  if (value.startsWith('//') || value.startsWith('/*')) return true;
  if (value.includes('steps.') || value.includes('{{steps.')) return true;
  if (value === 'Summary = summary Website = website') return true;
  if (ts.isJsxText(node) && ts.isJsxElement(node.parent)) {
    const opening = node.parent.openingElement;
    const tag = opening.tagName.getText();
    if (tag === 'code' || tag === 'pre') return true;
    if (opening.attributes.properties.some((attribute) =>
      ts.isJsxAttribute(attribute) && attribute.name.text === 'aria-hidden'
      && attribute.initializer?.getText() === '"true"')) return true;
  }
  return false;
};

export function rawUiCandidates(file, source) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const candidates = [];
  const add = (node, kind, raw) => {
    const value = raw.replace(/\s+/g, ' ').trim();
    if (!/[a-zA-Z]{2}/.test(value) || isTechnicalExample(value, node)) return;
    candidates.push({
      file,
      line: parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1,
      kind,
      value,
    });
  };
  const addExpressionCopy = (expression, kind) => {
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)) {
      addExpressionCopy(expression.expression, kind);
    } else if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
      add(expression, kind, expression.text);
    } else if (ts.isTemplateExpression(expression)) {
      const segments = [expression.head.text, ...expression.templateSpans.map((span) => span.literal.text)];
      if (segments.some((segment) => /[a-zA-Z]{2}/.test(segment))) {
        add(expression, kind, segments.join('{{value}}'));
      }
    } else if (ts.isConditionalExpression(expression)) {
      addExpressionCopy(expression.whenTrue, kind);
      addExpressionCopy(expression.whenFalse, kind);
    } else if (ts.isBinaryExpression(expression)
      && (expression.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
        || expression.operatorToken.kind === ts.SyntaxKind.BarBarToken
        || expression.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
      addExpressionCopy(expression.left, kind);
      addExpressionCopy(expression.right, kind);
    }
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) add(node, 'JSX text', node.getText(parsed));
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) && node.expression) {
      addExpressionCopy(node.expression, 'JSX expression');
    }
    if (ts.isJsxAttribute(node) && checkedAttributes.has(node.name.text) && node.initializer) {
      const initializer = node.initializer;
      if (ts.isStringLiteral(initializer)) add(node, node.name.text, initializer.text);
      else if (ts.isJsxExpression(initializer) && initializer.expression) {
        addExpressionCopy(initializer.expression, node.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return candidates;
}

if (process.argv[1]?.endsWith('/report-raw-ui-strings.mjs')) {
  const candidates = [];
  for (const file of await sourceFiles(sourceRoot)) {
    if (isLegacyExecutorUiFile(relative(sourceRoot, file))) continue;
    candidates.push(...rawUiCandidates(file, await readFile(file, 'utf8')));
  }
  candidates.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  console.log(`Raw UI string audit: ${candidates.length} candidate(s) in admin/src.`);
  console.log('Review dynamic string expressions and native UI separately.');
  for (const candidate of candidates) {
    console.log(`${relative(root, candidate.file)}:${candidate.line} [${candidate.kind}] ${candidate.value}`);
  }
  if (process.argv.includes('--check') && candidates.length) process.exitCode = 1;
}
