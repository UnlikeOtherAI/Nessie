import NessieUI
import SwiftUI

/// Keep a file's source and the way back to it together. Message attachments keep their own layout.
struct ChannelFileRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let file: ChatValue
  let navigate: (String) -> Void
  let opening: Bool
  let openSource: () -> Void

  private var origin: String {
    let source = file["source"]
    let time = chatDate(source["sentAt"].text) ?? chatDate(file["createdAt"].text)
    let date = time?.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(chatLocale()))
    return [source["threadTitle"].text, source["authorName"].text, date ?? ""]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ChatFile(api: api, file: file, navigate: navigate)
      if file["mime"].text.hasPrefix("image/") { Text(file["filename"].text).font(.subheadline) }
      Text(origin).font(.caption).foregroundStyle(palette.textMuted)
      NessieLink(L("Go to message"), action: openSource).disabled(opening)
    }
    .buttonStyle(.borderless)
  }
}
