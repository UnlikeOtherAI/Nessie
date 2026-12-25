import SwiftUI

/**
 * A public form as a visitor would see it, at the width a site would hold it or a phone's, scaled down to the
 * room there is, as the web's preview does.
 */
struct ClientsFormsPreview: View {
  let html: String
  /** Which catalogue words the two widths: contact forms and signup forms each carry their own. */
  let words: (String) -> String
  @State private var width = "desktop"

  var body: some View {
    Picker(words("preview.widthLabel"), selection: $width) {
      ForEach(["desktop", "phone"], id: \.self) { Text(words("preview.width." + $0)).tag($0) }
    }.pickerStyle(.segmented)
    GeometryReader { room in
      let page: CGFloat = width == "desktop" ? 640 : 390
      let scale = min(1, max(room.size.width, 1) / page)
      ClientsOfflinePreview(html: html)
        .frame(width: page, height: room.size.height / scale)
        .scaleEffect(scale, anchor: .topLeading)
        .frame(width: room.size.width, height: room.size.height, alignment: .topLeading)
        .clipped()
    }.frame(height: 490)
  }
}

/** A mailbox as the web names it: its own name with the address, or the address alone. */
func clientsSenderLabel(_ sender: ChatValue) -> String {
  let name = sender["label"].text
  let address = sender["address"].text
  return name.isEmpty || name == address ? address : name + " ‹" + address + "›"
}
