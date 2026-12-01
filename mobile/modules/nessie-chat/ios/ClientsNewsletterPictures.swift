import ImageIO
import UIKit

/// Resolve only pictures named by the email. Private Documents bytes come from
/// the selected team's API, and public stock downloads carry no credentials.
enum NewsletterPictures {
  static func preview(document: ChatValue, api: ChatAPI, pages: [ChatValue], sent: ChatValue) async throws -> [String:[String:String]] {
    var ids = Set<String>()
    var stock = Set<String>()
    func collect(_ node: ChatValue) {
      switch node {
      case .object(let fields):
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
    let publicSession: URLSession = {
      let config = URLSessionConfiguration.ephemeral
      config.httpShouldSetCookies = false
      config.httpCookieStorage = nil
      config.urlCredentialStorage = nil
      config.urlCache = nil
      return URLSession(configuration:config, delegate:ChatRedirects(), delegateQueue:nil)
    }()
    defer { publicSession.invalidateAndCancel() }
    var pictures: [String:String] = [:]
    var stocks: [String:String] = [:]
    var used = 0
    for id in ids.sorted() {
      try Task.checkCancellation()
      guard used < 12 * 1024 * 1024 else { break }
      var data: Data?
      if sent != .null,
         let url = URL(string:sent["pictures"][id].text, relativeTo:api.endpoint)?.absoluteURL,
         url.host == api.endpoint.host, url.scheme == api.endpoint.scheme, url.port == api.endpoint.port,
         url.path.hasPrefix("/api/newsletter/assets/") {
        data = try? await publicThumbnail(url, session:publicSession)
      } else if let page = pages.first(where: { $0.id == id }), let size = Int(page["sizeBytes"].text),
                size <= 25 * 1024 * 1024, UUID(uuidString:page["latestVersion"].id) != nil {
        let path = "/api/knowledge-base/pages/" + id + "/versions/" + page["latestVersion"].id + "/download"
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
    return ["pictures":pictures,"stock":stocks]
  }
  private static func publicThumbnail(_ url: URL, session: URLSession) async throws -> Data? {
    let (file,response) = try await session.download(from:url)
    guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.mimeType?.hasPrefix("image/") == true,
          let size = try file.resourceValues(forKeys:[.fileSizeKey]).fileSize, size <= 25 * 1024 * 1024,
          let source = CGImageSourceCreateWithURL(file as CFURL,nil) else { return nil }
    return thumbnail(source)
  }
  private static func thumbnail(_ source: CGImageSource) -> Data? {
    let options: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true, kCGImageSourceThumbnailMaxPixelSize:720,
                                    kCGImageSourceCreateThumbnailWithTransform:true]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary) else { return nil }
    return UIImage(cgImage:image).jpegData(compressionQuality:0.8)
  }
}
