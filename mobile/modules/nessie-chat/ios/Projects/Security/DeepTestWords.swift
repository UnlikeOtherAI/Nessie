import NessieUI
import SwiftUI

let deepTestRoot = "/api/v1/integrations/deeptest"

/// The web's `deepTest` words, held in the Projects catalogue.
func deepText(_ key: String, _ values: [String: String] = [:]) -> String {
  projectsText("deepTest." + key, values)
}

func deepDate(_ raw: String, time: Bool = false) -> String {
  guard let date = chatDate(raw) else { return raw }
  let format = DateFormatter()
  format.locale = chatLocale()
  format.dateStyle = time ? .medium : .long
  format.timeStyle = time ? .short : .none
  return format.string(from: date)
}

func deepSeverityTone(_ severity: String) -> NessieTone {
  switch severity {
  case "critical": return .danger
  case "high": return .warning
  case "medium": return .info
  default: return .neutral
  }
}

func deepTicketTone(_ progress: String) -> NessieTone {
  switch progress {
  case "doing": return .info
  case "fixed": return .accent
  case "verified": return .success
  default: return .neutral
  }
}

func deepReviewTone(_ state: String) -> NessieTone {
  switch state {
  case "finished": return .success
  case "preparing", "running": return .info
  case "stuck": return .warning
  case "failed": return .danger
  default: return .neutral
  }
}

func deepPersonTone(_ state: String) -> NessieTone {
  switch state {
  case "verified": return .success
  case "checking": return .info
  case "refused": return .danger
  default: return .warning
  }
}

/// May this person open security projects and start one?
func deepGranted(_ access: ChatValue) -> Bool {
  access["identity"]["state"].text == "verified" && access["agreement"]["state"].text == "signed"
}

/// The people of this team somebody can be chosen from: everybody but the reader.
func deepColleagues(_ api: ChatAPI) async throws -> [ChatValue] {
  try await api.get("/api/v1/identity/users").items.filter { $0.id != api.userID }
}
