const { withInfoPlist } = require('expo/config-plugins')

// iPhone computer keyboard: Bonjour discovery of `_nessie-dictation._tcp` receivers, then pinned HTTPS to a
// LAN address. Each app states its own local network and camera usage strings (the Nessie app localises them).
module.exports = config => withInfoPlist(config, result => {
  const plist = result.modResults
  plist.NSBonjourServices = [...new Set([...(plist.NSBonjourServices || []), '_nessie-dictation._tcp'])]
  plist.NSAppTransportSecurity = { ...(plist.NSAppTransportSecurity || {}), NSAllowsLocalNetworking: true }
  return result
})
