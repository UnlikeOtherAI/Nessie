import Foundation

/// The web's words around Help and the assistant (`helpRail.*` and `siteAgent.*`).
func assistantText(_ key: String) -> String { localizedText(key, table: "Assistant") }

/// The written help of one screen. The app core writes it in the person's language, from the same source
/// as the web's help rail (`admin/src/facades/page-help`), so no help words are kept here.
struct PageHelp: Decodable, Equatable {
  struct Point: Decodable, Equatable {
    let icon: String
    let text: String
  }

  struct Term: Decodable, Equatable {
    let term: String
    let meaning: String
  }

  struct Passage: Decodable, Equatable {
    let title: String
    var text: [String]?
    var points: [Point]?
    var steps: [String]?
    var after: [String]?
    var terms: [Term]?
  }

  let passages: [Passage]
  var guide: String?
}

enum AssistantView: String, Codable { case help, chat }

/// Help and the assistant as the app core has them (`mobile/src/core/services/assistant-state.ts`).
/// The core runs the conversation; the screens draw it and say what the person did.
struct AssistantState: Decodable, Equatable {
  enum Role: String, Decodable { case user, assistant }
  enum Failure: String, Decodable { case credits, access, billing, service, connection }
  enum Outcome: String, Decodable { case saved, refused }

  struct Message: Decodable, Equatable, Identifiable {
    let id: Int
    let role: Role
    let content: String
  }

  var session = ""
  var enabled = false
  var canTeach = false
  /// The screen in front: the owner of its session, or the address of its menu.
  var front: String?
  var offered: [String] = []
  var help: [String: PageHelp] = [:]
  /// What the sheet of the screen in front shows. Nil: it is closed.
  var open: AssistantView?
  var messages: [Message] = []
  var busy = false
  var failure: Failure?
  var candidate: String?
  var saving = false
  var saved: Outcome?

  /// The button a screen shows: Help where only help is written, the assistant where the person has it.
  func doorway(_ owner: String?) -> AssistantDoorway? {
    guard let owner else { return nil }
    let offered = offered.contains(owner)
    guard offered || help[owner] != nil else { return nil }
    return AssistantDoorway(
      label: assistantText(offered ? "siteAgent.chat" : "helpRail.show"), hasHelp: help[owner] != nil,
      hasChat: offered)
  }
}

struct AssistantDoorway: Equatable {
  let label: String
  let hasHelp: Bool
  let hasChat: Bool
}
