import NessieUI
import SwiftUI

/// Shown to somebody who may write a document that a save from here would not keep whole. The web editor drops the
/// same things without a word; here it is asked about first.
struct DocsLossyNotice: View {
  let edit: () -> Void

  @State private var asking = false

  var body: some View {
    NessieNotice(docsText("notice.lossy"), tone: .warning) {
      NessieButton(docsText("notice.lossyEdit"), icon: .pencilLine, variant: .secondary) { asking = true }
    }
    .nessiePageMargin()
    .nessieConfirm(
      docsText("notice.lossyTitle"), isPresented: $asking, message: docsText("notice.lossyBody"),
      confirmTitle: docsText("notice.lossyEdit"), cancelTitle: docsText("action.cancel"), onConfirm: edit)
  }
}
