import NessieUI
import SwiftUI

/// `/browser-window/:sessionId`: one live cloud browser on its own, as the web pops it out of the conversation.
/// The address names only the browser, so what needs its conversation (an agent's window size) stays there.
struct ChannelBrowserWindowPage: View {
  @ObservedObject var api: ChatAPI
  let session: String
  let close: () -> Void

  var body: some View {
    NessieScreen {
      ChannelBrowserViewer(
        api: api, session: session, thread: "", claim: false, takeRequested: false, handBackTo: "", ended: close)
    }
    .navigationTitle(L("Browser"))
  }
}
