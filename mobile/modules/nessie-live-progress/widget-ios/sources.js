const { readdirSync } = require('node:fs')
const { join } = require('node:path')

const HOME = '../nessie-chat'
const DESIGN = '../../../packages/mobile-ui/ios/Sources/NessieUI'

const swiftIn = folder => readdirSync(join(__dirname, '..', folder)).filter(name => name.endsWith('.swift')).sort()
  .map(name => `${folder}/${name}`)

/**
 * Every Swift file of the widget extension, from the module's folder: live progress, and the Home Screen
 * widgets, whose drawing the app's own gallery shares. The app's
 * pods are not linked into an extension, so it compiles the design system files
 * it draws with. The foundations come as a folder: they name each other, and one
 * that is split in two must not leave the widget without its other half.
 */
module.exports = [
  'ios/NessieLiveProgressAttributes.swift',
  'widget-ios/LiveProgress.swift',
  'widget-ios/LiveProgressViews.swift',
  'widget-ios/LiveProgressWidget.swift',
  ...swiftIn(`${HOME}/widget-ios`),
  ...swiftIn(`${HOME}/ios/HomeWidgets/Shared`),
  ...swiftIn(`${DESIGN}/Foundations`),
  `${DESIGN}/Marks/NessieBrandMark.swift`,
  `${DESIGN}/Marks/NessiePill.swift`,
  `${DESIGN}/Marks/NessieStageMark.swift`,
  `${DESIGN}/Containers/NessieProgress.swift`,
  // The view of a whole drawing needs the pan and zoom of the app.
  ...swiftIn(`${DESIGN}/Vector`).filter(file => !file.endsWith('/NessieVectorImage.swift')),
]
