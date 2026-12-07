import SwiftUI

struct MailHTMLMessageView: View {
  @Environment(\.colorScheme) private var colorScheme
  let html: String
  let allowRemoteImages: Bool
  let lightPaperOverride: Bool
  let onMailto: (String, String?, String?) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ClientsNativeHTMLView(html: html, remoteImages: allowRemoteImages, onMailto: { url in
        guard let address = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        let fields = address.queryItems ?? []
        onMailto(address.path, fields.first { $0.name.lowercased() == "subject" }?.value,
                 fields.first { $0.name.lowercased() == "body" }?.value)
      })
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(lightPaperOverride ? 10 : 2)
    .background(lightPaperOverride ? Color.white : Color.clear)
    .environment(\.colorScheme, lightPaperOverride ? .light : colorScheme)
    .clipShape(RoundedRectangle(cornerRadius: 8))
  }
}
