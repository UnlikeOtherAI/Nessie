const assert = require('node:assert/strict')
const { test } = require('node:test')
const { addNessieUI } = require('../../plugins/with-nessie-ui')

test('Expo adds the workspace pods once inside the app, before native module discovery', () => {
  const template = [
    "target 'Nessie' do",
    '  use_expo_modules!',
    '  config = use_native_modules!(config_command)',
    'end',
  ].join('\n')
  const result = addNessieUI(template)
  assert.equal(addNessieUI(result), result)
  assert.deepEqual(result.split('\n'), [
    "target 'Nessie' do",
    "  pod 'NessieUI', :path => File.join(__dir__, '../../packages/mobile-ui')",
    "  pod 'NessieFamilyUI', :path => File.join(__dir__, '../../packages/family-ui')",
    '  use_expo_modules!',
    '  config = use_native_modules!(config_command)',
    'end',
  ])
  assert.throws(() => addNessieUI(''), /Expo Podfile target changed/)
})
