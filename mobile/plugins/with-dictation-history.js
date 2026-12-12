const { withEntitlementsPlist } = require('expo/config-plugins')

// The two iOS apps and both Mac shells share one private iCloud container.
module.exports = config => withEntitlementsPlist(config, result => {
  const container = 'iCloud.com.unlikeotherai.dictation'
  for (const key of ['com.apple.developer.icloud-container-identifiers', 'com.apple.developer.ubiquity-container-identifiers']) {
    result.modResults[key] = [...new Set([...(result.modResults[key] || []), container])]
  }
  const key = 'com.apple.developer.icloud-services'
  result.modResults[key] = [...new Set([...(result.modResults[key] || []), 'CloudDocuments'])]
  return result
})
