import CoreText
import SwiftUI
import UIKit

/// A family's own name drawn in the family, as the web's picker does it: Google is asked for just the letters of
/// the name. Nothing when it cannot be read, and the name is then drawn in the app's own type.
func newsletterFontSample(_ family: String) async -> Font? {
  guard var css = URLComponents(string: "https://fonts.googleapis.com/css2") else { return nil }
  css.queryItems = [URLQueryItem(name: "family", value: family), URLQueryItem(name: "text", value: family)]
  let session = NewsletterPictures.session()
  defer { session.finishTasksAndInvalidate() }
  guard let url = css.url else { return nil }
  var request = URLRequest(url: url)
  // A client Google does not know is answered with TrueType, which CoreText and Android both read.
  request.setValue("Nessie", forHTTPHeaderField: "User-Agent")
  guard let (sheet, _) = try? await session.data(for: request), sheet.count <= 64 * 1024,
        let text = String(data: sheet, encoding: .utf8),
        let found = text.range(of: #"https://fonts\.gstatic\.com/[^)\s]+"#, options: .regularExpression),
        let file = URL(string: String(text[found])),
        let (bytes, _) = try? await session.data(from: file), bytes.count <= 512 * 1024,
        let descriptor = CTFontManagerCreateFontDescriptorFromData(bytes as CFData) else { return nil }
  let size = UIFont.preferredFont(forTextStyle: .body).pointSize
  return Font(CTFontCreateWithFontDescriptor(descriptor, size, nil))
}
