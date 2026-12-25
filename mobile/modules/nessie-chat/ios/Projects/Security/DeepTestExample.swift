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

  @State private var tab = "findings"

  private static let report: ChatValue = {
    do {
      return try JSONDecoder().decode(ChatValue.self, from: Data(deepText("example.data").utf8))
    } catch {
      ProjectWriter.log.error("The example report was not read: \(error.localizedDescription, privacy: .public)")
      return .null
    }
  }()

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieNotice(deepText("example.notice"), tone: .info).nessiePageMargin()
      if let finding = Self.report["findings"].items.first(where: { $0.id == findingID }) {
        SecurityFinding(finding: finding, commit: Self.report["project"]["review"]["commit"].text)
      } else {
        SecurityReview(detail: Self.report, tab: $tab) {
          navigate(Self.path + "/findings/" + ClientsLink.segment($0))
        }
      }
    }
    .navigationTitle(deepText("welcome.example.title"))
  }
}
