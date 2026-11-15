const { withInfoPlist } = require('expo/config-plugins')

// iPhone computer keyboard: Bonjour discovery of `_nessie-dictation._tcp` receivers, then pinned HTTPS to
// a LAN address, and the camera for the pairing QR code. An app that localises its usage strings keeps them.
module.exports = config => withInfoPlist(config, result => {
  const plist = result.modResults
  plist.NSBonjourServices = [...new Set([...(plist.NSBonjourServices || []), '_nessie-dictation._tcp'])]
  plist.NSLocalNetworkUsageDescription ||= 'Nessie Dictation finds the computers you pair it with on your local network, so it can type your dictation on them.'
  plist.NSCameraUsageDescription ||= 'Nessie Dictation uses the camera to scan the pairing code shown on your computer.'
  plist.NSAppTransportSecurity = { ...(plist.NSAppTransportSecurity || {}), NSAllowsLocalNetworking: true }
  return result
})
