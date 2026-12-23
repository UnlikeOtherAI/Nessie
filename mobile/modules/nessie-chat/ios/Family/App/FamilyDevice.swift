import Foundation

/// This installation's push address, as the system gave it. Registering it tells Nessie where
/// to send the signed-in person's alerts (`POST /api/v1/messaging/devices`).
struct FamilyDevice: Equatable {
  let token: String
  let appVersion: String
  /// `sandbox` or `production`; empty when the build does not say.
  let apnsEnvironment: String

  init?(_ fields: [String: String]) {
    guard let token = fields["token"], !token.isEmpty else { return nil }
    self.token = token
    appVersion = fields["appVersion"] ?? ""
    apnsEnvironment = fields["apnsEnvironment"] ?? ""
  }

  /// The server hands back a proof that this installation owns the address, and asks for it
  /// before the address can move to another person. The proof and the key that recovers a lost
  /// one stay in the Keychain.
  func register(with api: ChatAPI) async {
    let proofs = FamilyCredentialStore.keychain(account: "push-proof." + token)
    let keys = FamilyCredentialStore.keychain(account: "push-key." + token)
    let key = keys.read() ?? FamilyAuthClient.random()
    keys.write(key)
    var body: [String: Any] = ["platform": "ios", "token": token, "deviceRecoveryKey": key]
    if !appVersion.isEmpty { body["appVersion"] = appVersion }
    if ["sandbox", "production"].contains(apnsEnvironment) { body["apnsEnvironment"] = apnsEnvironment }
    if let proof = proofs.read() { body["ownershipProof"] = proof }
    guard let made = try? await api.get("/api/v1/messaging/devices", "POST", body) else { return }
    let proof = made["ownershipProof"].text
    if proof.count >= 32 { proofs.write(proof) }
  }
}
