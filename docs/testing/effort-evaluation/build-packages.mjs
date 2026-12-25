// Emits dist/ for every workspace package by transpiling src/ file by file.
// Types resolve to src/, so this is all a focused test needs. Run from the repository root.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { buildSync } = createRequire(join(process.cwd(), 'package.json'))('esbuild')
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name)
  return statSync(path).isDirectory() ? walk(path) : [path]
})

const roots = ['packages', 'executor/packages'].filter((dir) => existsSync(dir))
  .flatMap((dir) => readdirSync(dir).map((name) => join(dir, name)))
// The API imports the built worker.
if (existsSync('worker')) roots.push('worker')
// Git-hosted dependencies arrive as source because install scripts are off.
for (const scope of ['node_modules/@deep', 'node_modules/@remember-ninja']) {
  if (existsSync(scope)) roots.push(...readdirSync(scope).map((name) => join(scope, name)))
}
for (const root of roots) {
  const src = join(root, 'src')
  if (!existsSync(join(root, 'package.json')) || !existsSync(src)) continue
  if (root.startsWith('node_modules') && existsSync(join(root, 'dist'))) continue
  const files = walk(src)
  const code = files.filter((file) => /\.tsx?$/.test(file) && !/\.d\.ts$|\.test\.tsx?$/.test(file))
  const dist = join(root, 'dist')
  rmSync(dist, { recursive: true, force: true })
  mkdirSync(dist, { recursive: true })
  if (code.length) {
    buildSync({ entryPoints: code, outdir: dist, outbase: src, format: 'esm', platform: 'node',
      target: 'node22', jsx: 'automatic', logLevel: 'error' })
  }
  for (const file of files) {
    if (!/\.tsx?$/.test(file)) cpSync(file, join(dist, file.slice(src.length + 1)))
  }
}
