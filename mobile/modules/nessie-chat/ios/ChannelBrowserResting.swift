import NessieUI
import SwiftUI

/// Where a stopped browser was left: the picture of the chosen tab, its title, address and when it was seen.
/// A browser that never ran shows the default start page it will open on. Pressing the picture opens it.
struct ChannelBrowserResting: View {
  let rest: ChatValue
  let open: (() -> Void)?
  @State private var chosen = ""
  @State private var decodedImage: UIImage?

  private var tabs: [ChatValue] { rest["tabs"].items }
  private var tab: ChatValue? { tabs.first { $0.id == chosen } ?? tabs.first }
  private var imageKey: String {
    "\(tab?.id ?? "")|\(tab?["screenshotDataUrl"].text.hashValue ?? 0)|\(tabs.isEmpty)|\(rest["startPage"].text)"
  }

  var body: some View {
    Group {
      if tabs.count > 1 {
        Text(L("Remembered tabs")).nessieText(.caption, .inkMuted)
        ScrollView(.horizontal, showsIndicators: false) {
          HStack {
            ForEach(tabs, id: \.id) { item in
              NessieButton(name(item), variant: item.id == tab?.id ? .tinted : .plain, size: .compact) {
                chosen = item.id
              }
            }
          }
        }
      }
      if let image = decodedImage {
        Button { open?() } label: {
          Color.clear.aspectRatio(1.6, contentMode: .fit)
            .overlay(alignment: .top) { Image(uiImage: image).resizable().scaledToFill() }
            .clipped()
        }
        .buttonStyle(.plain).disabled(open == nil).accessibilityLabel(L("Open browser"))
      } else {
        LoadStandIn()
      }
      if let tab {
        VStack(alignment: .leading, spacing: NessieSpace.s4) {
          Text(name(tab)).nessieText(.label, .ink)
          Text(tab["url"].text).nessieText(.caption, .inkMuted).lineLimit(1)
          if let seen = chatDate(tab["capturedAt"].text) {
            Text(String(format: L("Seen %@"), seen.formatted(date: .abbreviated, time: .shortened)))
              .nessieText(.caption, .inkMuted)
          }
        }
      }
    }
    .task(id: imageKey) { decodedImage = picture(tab, none: tabs.isEmpty) }
    .onDisappear { decodedImage = nil }
  }

  private func name(_ tab: ChatValue) -> String {
    if !tab["title"].text.isEmpty { return tab["title"].text }
    return URL(string: tab["url"].text)?.host() ?? L("Tab")
  }

  private func picture(_ tab: ChatValue?, none: Bool) -> UIImage? {
    let shot = tab?["screenshotDataUrl"].text ?? ""
    if let comma = shot.firstIndex(of: ","),
      let data = Data(base64Encoded: String(shot[shot.index(after: comma)...])) {
      return ChatAvatarImages.downsample(data, maxPixelSize: 1_024)
    }
    // The bundled picture is of the default start page only.
    guard none, rest["startPage"].text == "https://www.google.com",
      let file = nativeStrings.url(forResource: "start-page-google", withExtension: "png")
    else { return nil }
    return ChatAvatarImages.downsample(url: file, maxPixelSize: 1_024)
  }
}
