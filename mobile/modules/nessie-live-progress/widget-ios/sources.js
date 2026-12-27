const { readdirSync } = require('node:fs')
const { join } = require('node:path')

const DESIGN = '../../../packages/mobile-ui/ios/Sources/NessieUI'

/**
 * Every Swift file of the widget extension, from the module's folder. The app's
 * pods are not linked into an extension, so it compiles the design system files
 * it draws with. The foundations come as a folder: they name each other, and one
 * that is split in two must not leave the widget without its other half.
 */
module.exports = [
  'ios/NessieLiveProgressAttributes.swift',
  'widget-ios/LiveProgress.swift',
  'widget-ios/LiveProgressViews.swift',
  'widget-ios/LiveProgressWidget.swift',
  ...readdirSync(join(__dirname, '..', DESIGN, 'Foundations')).filter(name => name.endsWith('.swift')).sort()
    .map(name => `${DESIGN}/Foundations/${name}`),
  `${DESIGN}/Marks/NessieBrandMark.swift`,
  `${DESIGN}/Marks/NessiePill.swift`,
  `${DESIGN}/Marks/NessieStageMark.swift`,
  `${DESIGN}/Containers/NessieProgress.swift`,
  `${DESIGN}/Vector/VectorPath.swift`,
]
