/** Where the hosted Admin controllers find their modules. Metro and scripts/check-admin-bundle.mjs share it. */
const path = require('node:path')

const workspace = path.resolve(__dirname, '..')
const admin = path.join(workspace, 'admin/src')
const clientCore = path.join(workspace, 'packages/client-core/src')
const host = path.join(__dirname, 'src/admin-host')

/** Workspace source, bundled without a build first. */
const SOURCES = {
  '@nessie/error-reporting': path.join(workspace, 'packages/error-reporting/src/core.ts'),
  '@nessie/client-core': path.join(clientCore, 'index.ts'),
  '@nessie/admin-host': path.join(admin, 'pages/admin/native-admin/host/AdminHost.tsx'),
  '@nessie/admin-menus': path.join(admin, 'pages/admin/native-admin/host/menus.ts'),
  '@nessie/admin-browser': path.join(host, 'browser/scope.ts'),
}

/** Packages that draw or need a page. Admin source gets the parts that work without one. */
const PACKAGES = {
  // The router itself. The other package only adds `react-dom`.
  'react-router-dom': 'react-router',
  'lucide-react': path.join(host, 'stand-ins/lucide-react.js'),
  '@dnd-kit/sortable': path.join(host, 'stand-ins/dnd-kit-sortable.ts'),
}

/** Admin files whose web form fetches an asset or loads the web reporter. */
const FILES = {
  'i18n/locale-catalog-loader': path.join(host, 'stand-ins/locale-catalog-loader.ts'),
  'lib/error-reporting-client': path.join(host, 'stand-ins/error-reporting-client.ts'),
}

/** The app must hold one copy of each: a second React or query client is a second set of state. */
const SINGLETONS = /^(?:react|react-i18next|i18next|react-router|@tanstack\/react-query)(?:\/|$)/

const isInside = (folder, file) => file.startsWith(folder + path.sep)

/** Returns the specifier to resolve instead, or the same one. */
function adminTarget(specifier, origin) {
  if (Object.hasOwn(SOURCES, specifier)) return SOURCES[specifier]
  // This package writes the extension its build will emit.
  if (isInside(clientCore, origin) && /^\..*\.js$/.test(specifier)) return specifier.slice(0, -'.js'.length)
  if (!isInside(admin, origin)) return specifier
  if (Object.hasOwn(PACKAGES, specifier)) return PACKAGES[specifier]
  // Reached only behind `isTauri()`, which is false here.
  if (specifier.startsWith('@tauri-apps/') || specifier.endsWith('.css')) return path.join(host, 'stand-ins/empty.ts')
  if (!specifier.startsWith('.')) return specifier
  const target = path.relative(admin, path.resolve(path.dirname(origin), specifier))
  return FILES[target.split(path.sep).join('/').replace(/\.tsx?$/, '')] ?? specifier
}

module.exports = { adminTarget, SINGLETONS, workspace }
