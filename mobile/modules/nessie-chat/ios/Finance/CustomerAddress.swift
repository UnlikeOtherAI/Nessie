import Foundation

struct CustomerAddress {
  static let root = "/finance/live/clients"
  let team: String
  let binding: String
  let object: String
  let record: String

  static func valid(_ value: String) -> Bool {
    (1...200).contains(value.utf16.count) && value != "." && value != ".."
      && value.rangeOfCharacter(from: CharacterSet.controlCharacters) == nil
  }

  init?(reference: [String: String]) {
    guard reference["provider"] == "deepcrm", let team = reference["teamId"],
      let binding = reference["authorityBindingId"], let object = reference["nativeObjectId"],
      let record = reference["nativeRecordId"], UUID(uuidString: team) != nil, UUID(uuidString: binding) != nil,
      Self.valid(object), Self.valid(record) else { return nil }
    self.team = team
    self.binding = binding
    self.object = object
    self.record = record
  }

  init?(_ path: String) {
    let parts = path.components(separatedBy: "/")
    guard parts.count == 9, path.hasPrefix(Self.root + "/deepcrm/"),
      UUID(uuidString: parts[5]) != nil, UUID(uuidString: parts[6]) != nil,
      let object = parts[7].removingPercentEncoding, let record = parts[8].removingPercentEncoding,
      Self.valid(object), Self.valid(record) else { return nil }
    team = parts[5]
    binding = parts[6]
    self.object = object
    self.record = record
  }

  func reference(_ organization: String) -> [String: String] {
    ["teamId": team, "organizationId": organization, "authorityBindingId": binding, "provider": "deepcrm",
     "nativeObjectId": object, "nativeRecordId": record]
  }
}
