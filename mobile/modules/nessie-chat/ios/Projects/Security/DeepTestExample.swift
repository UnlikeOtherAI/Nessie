import NessieUI
import OSLog
import SwiftUI

/// The example report: a finished review of made-up software, so somebody can see what DeepTest tells them
/// before verifying anything. It reads nothing from the server and offers no actions.
struct DevDeepTestExample: View {
  /// The finding the address names, or "" for the report.
  let findingID: String
  let navigate: (String) -> Void

  static let path = "/dev/deeptest/example"

  @State private var state = ReviewViewState()

  private static let report: ChatValue = {
    do {
      return asRead(try JSONDecoder().decode(ChatValue.self, from: Data(deepText("example.data").utf8)))
    } catch {
      ProjectWriter.log.error("The example report was not read: \(error.localizedDescription, privacy: .public)")
      return .null
    }
  }()

  /// The example is written as a report, so it is given what a read of a live security project adds.
  private static func asRead(_ report: ChatValue) -> ChatValue {
    guard case .object(var whole) = report, case .object(var project) = report["project"] else { return .null }
    project["security"] = .flag(true)
    whole["project"] = .object(project)
    whole["findings"] = .array(report["findings"].items.map { item -> ChatValue in
      guard case .object(var finding) = item else { return item }
      let rule = item["rule"]
      finding["rule"] = .object(["key": rule, "title": rule])
      finding["area"] = .string(item["where"].text.split(separator: "/").dropLast().joined(separator: "/"))
      finding["decision"] = .string(item["ticket"] == .null ? "new" : "ticket")
      return .object(finding)
    })
    return .object(whole)
  }

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieNotice(deepText("example.notice"), tone: .info).nessiePageMargin()
      if let finding = Self.report["findings"].items.first(where: { $0.id == findingID }) {
        SecurityFinding(
          finding: finding, commit: Self.report["project"]["review"]["commit"].text, security: true, scored: true)
      } else {
        SecurityReview(detail: Self.report, state: $state, live: nil) {
          navigate(Self.path + "/findings/" + ClientsLink.segment($0))
        }
      }
    }
    .navigationTitle(deepText("welcome.example.title"))
  }
}
