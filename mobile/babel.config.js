module.exports = function babelConfig(api) {
  api.cache(true)
  return {
    // Packages the Admin controllers need (`effect`, `react-router`) read `import.meta`, which Hermes cannot parse.
    // Expo answers it with an object that knows only its address, so `hot` and `env` are undefined, as in a page.
    presets: [['babel-preset-expo', { unstable_transformImportMeta: true }]],
  }
}
