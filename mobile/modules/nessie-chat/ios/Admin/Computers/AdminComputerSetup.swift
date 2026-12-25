import NessieUI
import SwiftUI

/// How to put Nessie Computer on a machine: the words, the downloads and the guide.
struct AdminComputerSetup: View {
  let session: AdminSession

  private var intro: String {
    [
      adminText("computersHome.install.intro.lead"),
      adminComputerPlain(adminText("computersHome.install.intro.app")),
      adminText("computersHome.install.intro.choose"),
      adminText("computersHome.install.phone")
    ].joined(separator: "\n\n")
  }

  var body: some View {
    let releases = "https://github.com/UnlikeOtherAI/nessie-computer/releases/latest/download/"
    NessieSection {
      NessieListRow(adminText("computersHome.steps.install"), subtitle: intro, titleLines: 4, subtitleLines: 30)
      link(
        adminText("computersHome.download.mac.label"), adminText("computersHome.download.mac.requirement"),
        releases + "Nessie-Computer-macOS-Apple-Silicon.dmg")
      link(
        adminText("computersHome.download.windows.label"), adminText("computersHome.download.windows.requirement"),
        releases + "Nessie-Computer-Windows-x64.msi")
      link(adminText("computersHome.download.page"), nil, "https://nessie.works/download#computer")
      link(adminText("computersHome.add.installed.guide"), nil, "https://nessie.works/docs/executor-setup")
    }
  }

  private func link(_ title: String, _ detail: String?, _ url: String) -> some View {
    NessieListRow(title, subtitle: detail, accessory: .chevron, titleLines: 3, subtitleLines: 4) {
      session.openExternal(url)
    }
  }
}
