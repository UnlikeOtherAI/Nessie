import Foundation

@main
struct StreamingCheck {
  static func main() async {
    var frame = NessieClient.SSEFrame()
    for index in 0..<10_000 {
      let data = "event: delta\r\ndata: {\r\ndata: \"content\": \"Žluťoučký \(index)\"}\r\n\r\n"
      let events = data.utf8.compactMap { frame.consume($0) }
      precondition(events.count == 1 && events[0].0 == "delta")
      precondition(events[0].1 == " {\n \"content\": \"Žluťoučký \(index)\"}")
    }
    print("Read 10,000 multiline UTF-8 events")
    if let address = CommandLine.arguments.dropFirst().first, let url = URL(string: address) {
      let client = NessieClient(baseURL: url)
      var received: [String] = []
      for await event in client.streamChat(message: "Fixture", targetAgentId: "test") {
        if case .streamingDelta(let value) = event {
          received.append(value)
          if value == "first" { _ = try? await URLSession.shared.data(from: url.appendingPathComponent("ack")) }
        }
      }
      precondition(received == ["first", "second"])
      print("Received the first delta before the response finished")
    }
  }
}
