// The loopback check links the production transport without loading its UIKit views.
// These presentation-only dependencies must never be reached by the check.
struct ChannelsHomeData {}

struct ChatDirectory {
  static func read(_ api: ChatAPI) async throws -> ChatDirectory {
    fatalError("The transport check does not prepare a channel directory")
  }

  func transcript(at path: String) -> (thread: String, root: String?)? {
    fatalError("The transport check does not prepare a transcript")
  }
}

struct ChatTranscriptPage {
  static func read(_ api: ChatAPI, thread: String, root: String?) async throws -> ChatTranscriptPage {
    fatalError("The transport check does not prepare a transcript")
  }
}

func L(_ key: String) -> String { key }
