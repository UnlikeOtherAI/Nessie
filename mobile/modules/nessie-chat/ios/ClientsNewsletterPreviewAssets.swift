import Foundation

/// Only native code reads the installed admin's public artwork. WebKit receives
/// the finished HTML with embedded bytes and has no network access.
enum NewsletterPreviewAssets {
  static func session() -> URLSession {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    config.urlCache = nil
    return URLSession(configuration:config, delegate:ChatRedirects(), delegateQueue:nil)
  }

  static func embed(in html: String, style: ChatValue, origin: URL?) async throws -> String {
    guard let origin else { return html }
    let reader = session()
    defer { reader.invalidateAndCancel() }
    var result = html
    let icons = Set(matches(#"<img src="https://assets\.invalid(/newsletter-social/[a-z-]+/[a-z0-9-]+\.png)""#, in:html))
    for path in icons.sorted() {
      try Task.checkCancellation()
      guard let data = try? await read(path, origin:origin, reader:reader, limit:64 * 1024),
            data.starts(with:[137,80,78,71,13,10,26,10]) else { continue }
      result = result.replacingOccurrences(of:"<img src=\"https://assets.invalid" + path + "\"",
        with:"<img src=\"data:image/png;base64," + data.base64EncodedString() + "\"")
    }
    var faces = ""
    for family in Set([style["fontFamily"].text,style["headingFontFamily"].text]).sorted() {
      try Task.checkCancellation()
      guard !family.isEmpty, family.count <= 100,
            family.range(of:#"^[A-Za-z0-9][A-Za-z0-9 -]*$"#, options:.regularExpression) != nil else { continue }
      let slug = family.lowercased().replacingOccurrences(of:#"[^a-z0-9]+"#, with:"-", options:.regularExpression)
      let root = "/newsletter-fonts/"
      guard let cssData = try? await read(root + slug + ".css", origin:origin, reader:reader, limit:64 * 1024),
            let css = String(data:cssData, encoding:.utf8) else { continue }
      var fonts: [String:String] = [:]
      for face in matches(#"@font-face\s*\{([^{}]+)\}"#, in:css).prefix(16) {
        try Task.checkCancellation()
        guard let weight = matches(#"font-weight:\s*([1-9]00)\s*;"#, in:face).first,
              let file = matches(#"src:\s*url\(([a-z0-9-]+/[a-z0-9-]+\.woff2)\)"#, in:face).first,
              file.hasPrefix(slug + "/"),
              let ranges = matches(#"unicode-range:\s*([Uu0-9a-fA-F+,? -]+);"#, in:face).first else { continue }
        if fonts[file] == nil,
           let data = try? await read(root + file, origin:origin, reader:reader, limit:512 * 1024),
           data.starts(with:"wOF2".utf8) { fonts[file] = data.base64EncodedString() }
        if let bytes = fonts[file] {
          faces += "@font-face{font-family:'\(family)';font-weight:\(weight);font-style:normal;"
            + "unicode-range:\(ranges);src:url(data:font/woff2;base64,\(bytes)) format('woff2')}"
        }
      }
    }
    try Task.checkCancellation()
    if !faces.isEmpty, let head = result.range(of:"</head>") {
      result.insert(contentsOf:"<style>" + faces + "</style>", at:head.lowerBound)
    }
    return result
  }

  private static func matches(_ pattern: String, in text: String) -> [String] {
    guard let expression = try? NSRegularExpression(pattern:pattern) else { return [] }
    return expression.matches(in:text, range:NSRange(text.startIndex..., in:text)).compactMap {
      guard let range = Range($0.range(at:1), in:text) else { return nil }
      return String(text[range])
    }
  }

  private static func read(_ path: String, origin: URL, reader: URLSession, limit: Int) async throws -> Data? {
    guard let url = URL(string:path, relativeTo:origin)?.absoluteURL else { return nil }
    let (file,response) = try await reader.download(from:url)
    guard let http = response as? HTTPURLResponse, http.statusCode == 200,
          let size = try file.resourceValues(forKeys:[.fileSizeKey]).fileSize, (1...limit).contains(size) else { return nil }
    return try Data(contentsOf:file, options:.mappedIfSafe)
  }
}
