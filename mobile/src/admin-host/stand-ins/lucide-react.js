/**
 * Lucide's icons are SVG elements. Shared lists still name them beside labels and addresses, and the
 * native screens draw their own icon for a row, so any name answers with a component that draws nothing.
 */
const drawn = () => null

module.exports = new Proxy({ __esModule: true, default: {} }, {
  get: (target, name) => name in target ? target[name] : drawn,
  has: () => true,
})
