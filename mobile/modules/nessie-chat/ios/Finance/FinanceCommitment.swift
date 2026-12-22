import CryptoKit
import Foundation

enum FinanceCommitment {
  static func sequence(_ value: String) -> Bool {
    value.range(of: #"\A[1-9][0-9]{0,18}\z"#, options: .regularExpression) != nil && Int64(value) != nil
  }

  static func hash(_ action: String, command: ChatValue) throws -> String {
    let value = try canonical(.object([
      "commitmentVersion": .string("finance-native-command-v1"), "contractVersion": .number(1),
      "action": .string(action), "command": command
    ]))
    return SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  // The Finance contract uses integer revisions only. Money, rates and sequences stay strings.
  static func canonical(_ value: ChatValue) throws -> String {
    switch value {
    case .null: return "null"
    case .flag(let value): return value ? "true" : "false"
    case .string(let text):
      let encoder = JSONEncoder()
      encoder.outputFormatting = [.withoutEscapingSlashes]
      guard let result = String(data: try encoder.encode(text), encoding: .utf8) else {
        throw URLError(.cannotParseResponse)
      }
      return result
    case .number(let number):
      guard abs(number) <= 9_007_199_254_740_991, let integer = Int64(exactly: number)
      else { throw URLError(.cannotParseResponse) }
      return String(integer)
    case .array(let rows):
      return "[" + (try rows.map(canonical)).joined(separator: ",") + "]"
    case .object(let fields):
      let keys = fields.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
      let pairs = try keys.map { name in try canonical(.string(name)) + ":" + canonical(value[name]) }
      return "{" + pairs.joined(separator: ",") + "}"
    }
  }

  static func matches(_ receipt: ChatValue, action: String, command: ChatValue) throws -> Bool {
    let expected = try hash(action, command: command)
    return receipt["ledgerId"] == command["ledgerId"] && receipt["key"] == command["key"]
      && receipt["action"].text == action && receipt["inputHash"].text == expected
      && receipt["outcome"].text == "committed" && receipt["contractVersion"] == .number(1)
      && UUID(uuidString: receipt.id) != nil && UUID(uuidString: receipt["resultId"].text) != nil
  }
}
