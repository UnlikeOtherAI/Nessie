import NessieUI
import SwiftUI

/// Mail read in Admin uses the same rendering and attachment viewers as Clients and Channels.
struct AdminMailItem: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item

  var body: some View {
    if item.kind == .mailBody {
      AdminMailBody(item: item)
    } else if let id = item.fileId, UUID(uuidString: id) != nil {
      ChatFile(api: api, file: .object([
        "id": .string(id), "filename": .string(item.label ?? ""), "mime": .string(item.mime ?? "")
      ]))
    }
  }
}

private struct AdminMailBody: View {
  @Environment(\.colorScheme) private var scheme
  let item: AdminSnapshot.Item
  @State private var revealed: String?
  @State private var light = false

  var body: some View {
    if let html = item.html, !html.isEmpty {
      let identity = item.id + html
      if revealed != identity, let blocked = item.detail, let load = item.label {
        NessieNotice(blocked, tone: .info)
        NessieButton(load, variant: .secondary) { revealed = identity }
      }
      if scheme == .dark {
        NessieButton(L("Toggle light paper"), variant: .secondary) { light.toggle() }
      }
      ClientsNativeHTMLView(html: html, remoteImages: revealed == identity || item.checked == true)
        .environment(\.colorScheme, light ? .light : scheme)
        .background(light ? NessieTheme.builtIn(.light).content.surface : Color.clear)
    } else {
      MailPlainTextMessageView(text: item.value ?? "")
    }
  }
}
