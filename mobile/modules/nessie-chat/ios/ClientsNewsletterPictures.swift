import ImageIO
import UIKit

/// Resolve only pictures named by the email. Private Documents bytes come from
/// the selected team's API, and public stock downloads carry no credentials.
enum NewsletterPictures {
  static func preview(document: ChatValue, api: ChatAPI, pages: [ChatValue], sent: ChatValue) async throws -> [String:Any] {
    var ids = Set<String>()
    var stock = Set<String>()
    var usesLogo = false
    func collect(_ node: ChatValue) {
      switch node {
      case .object(let fields):
        if fields["type"]?.text == "Logo" { usesLogo = true }
        if let id = fields["pictureId"]?.text, UUID(uuidString:id) != nil { ids.insert(id) }
        if let id = fields["stockId"]?.text, id.range(of: #"^[a-z]+/[a-z]+-[0-9]+$"#, options:.regularExpression) != nil {
          stock.insert(id)
        }
        fields.values.forEach(collect)
      case .array(let children): children.forEach(collect)
      default: break
      }
    }
    collect(document)
    let publicSession = NewsletterPreviewAssets.session()
    defer { publicSession.invalidateAndCancel() }
    var pictures: [String:String] = [:]
    var stocks: [String:String] = [:]
    var used = 0
    for id in ids.sorted() {
      try Task.checkCancellation()
      guard used < 12 * 1024 * 1024 else { break }
      var data: Data?
      if sent != .null,
         let url = snapshotURL(sent["pictures"][id].text, api: api) {
        data = try? await publicThumbnail(url, session:publicSession)
      } else if sent == .null, let page = pages.first(where: { $0.id == id }), let size = Int(page["sizeBytes"].text),
                size <= 25 * 1024 * 1024, UUID(uuidString:page["latestVersion"].id) != nil {
        let path = "/api/v1/knowledge/pages/" + id + "/versions/" + page["latestVersion"].id + "/download"
        if let bytes = try? await api.bytes(path), let source = CGImageSourceCreateWithData(bytes as CFData,nil) { data = thumbnail(source) }
      }
      if let data { pictures[id] = "data:image/jpeg;base64," + data.base64EncodedString(); used += data.count }
    }
    if let origin = api.adminOrigin {
      for id in stock.sorted() {
        try Task.checkCancellation()
        guard used < 12 * 1024 * 1024, let url = URL(string:"/newsletter-stock/" + id + ".jpg", relativeTo:origin)?.absoluteURL else { break }
        if let data = try? await publicThumbnail(url, session:publicSession) {
          stocks[id] = "data:image/jpeg;base64," + data.base64EncodedString()
          used += data.count
        }
      }
    }
    var assets: [String:Any] = ["pictures":pictures,"stock":stocks]
    if usesLogo {
      let data: Data?
      if sent == .null, let bytes = try? await api.bytes("/api/v1/identity/team/avatar"),
         let source = CGImageSourceCreateWithData(bytes as CFData,nil) {
        data = thumbnail(source, preserveAlpha:true)
      } else if sent != .null, let url = snapshotURL(sent["logoUrl"].text, api:api) {
        data = try? await publicThumbnail(url, session:publicSession, preserveAlpha:true)
      } else { data = nil }
      if let data { assets["logoUrl"] = "data:image/png;base64," + data.base64EncodedString() }
    }
    return assets
  }
  private static func snapshotURL(_ value: String, api: ChatAPI) -> URL? {
    guard let path = URLComponents(string:value)?.path,
          path.range(of:#"^/api/newsletter/assets/[a-zA-Z0-9._-]+$"#, options:.regularExpression) != nil else { return nil }
    return URL(string:path, relativeTo:api.endpoint)?.absoluteURL
  }
  private static func publicThumbnail(_ url: URL, session: URLSession, preserveAlpha: Bool = false) async throws -> Data? {
    let (file,response) = try await session.download(from:url)
    guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.mimeType?.hasPrefix("image/") == true,
          let size = try file.resourceValues(forKeys:[.fileSizeKey]).fileSize, size <= 25 * 1024 * 1024,
          let source = CGImageSourceCreateWithURL(file as CFURL,nil) else { return nil }
    return thumbnail(source, preserveAlpha:preserveAlpha)
  }
  private static func thumbnail(_ source: CGImageSource, preserveAlpha: Bool = false) -> Data? {
    let options: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true, kCGImageSourceThumbnailMaxPixelSize:720,
                                    kCGImageSourceCreateThumbnailWithTransform:true]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary) else { return nil }
    let result = UIImage(cgImage:image)
    return preserveAlpha ? result.pngData() : result.jpegData(compressionQuality:0.8)
  }
}
