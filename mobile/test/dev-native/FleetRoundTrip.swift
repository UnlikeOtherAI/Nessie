import Foundation

@main
enum FleetRoundTrip {
  static func main() async throws {
    let host: ChatValue = .object([
      "publicKey": .string(CommandLine.arguments[1]), "executorId": .string("fixture"),
      "fleetId": .string("flt_" + String(repeating: "a", count: 32))
    ])
    let client = DevFleetExchange(host: host, token: "demo")
    let reply = try await client.send(path: "/whoami") { request in
      let bytes = try JSONSerialization.data(withJSONObject: request)
      FileHandle.standardOutput.write(bytes + Data([10]))
      guard let line = readLine() else { throw DevFleetExchange.Failure.invalid }
      return try JSONDecoder().decode(ChatValue.self, from: Data(line.utf8))
    }
    precondition(reply["fleet_id"] == host["fleetId"])
    precondition(reply["name"].text == "Studio")
  }
}
