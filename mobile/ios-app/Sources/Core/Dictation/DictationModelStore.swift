import CryptoKit
import Foundation

/// On-device storage and resumable 8 MiB `Range` downloader for the pinned English dictation
/// Parakeet TDT `sherpa-onnx` model under `Documents/dictation/local-english-v1/`.
public final class DictationModelStore: Sendable {
  public struct ModelFile: Codable, Sendable, Equatable {
    public let name: String
    public let url: String
    public let bytes: Int64
    public let sha256: String
  }

  public struct ModelSpec: Codable, Sendable, Equatable {
    public let id: String
    public let revision: String
    public let minimumMemoryBytes: Int64
    public let requiredFreeBytes: Int64
    public let files: [ModelFile]

    public var totalBytes: Int64 { files.reduce(0) { $0 + $1.bytes } }
  }

  public static let catalogueURL = "https://downloads.nessie.works/models/catalog/v1.json"
  public static let chunkBytes: Int64 = 8 * 1024 * 1024
  private static let expectedNames: Set<String> = [
    "decoder.int8.onnx", "encoder.int8.onnx", "joiner.int8.onnx", "tokens.txt", "LICENSE.pdf", "Notice.txt",
  ]

  public let directory: URL

  public init() {
    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    self.directory = docs.appendingPathComponent("dictation/local-english-v1", isDirectory: true)
  }

  public var manifestURL: URL { directory.appendingPathComponent("manifest.json") }
  public var installedMarkerURL: URL { directory.appendingPathComponent("installed") }
  public var requestedMarkerURL: URL { directory.appendingPathComponent("requested") }
  public var isInstalled: Bool { FileManager.default.fileExists(atPath: installedMarkerURL.path) }
  public var isRequested: Bool { FileManager.default.fileExists(atPath: requestedMarkerURL.path) }

  public static func fitsMemory(minimumBytes: Int64) -> Bool {
    let reported = Int64(ProcessInfo.processInfo.physicalMemory)
    return reported >= (minimumBytes / 100) * 85
  }

  public static func bundledModel() -> ModelSpec? {
    let urls = [
      Bundle.main.url(forResource: "dictation-catalog", withExtension: "json", subdirectory: "Config"),
      Bundle.main.url(forResource: "dictation-catalog", withExtension: "json"),
    ].compactMap { $0 }
    for url in urls {
      if let data = try? Data(contentsOf: url), let spec = parseCatalogue(data) { return spec }
    }
    return nil
  }

  public static func fetchRemoteModel() async -> ModelSpec? {
    guard let url = URL(string: catalogueURL) else { return nil }
    var req = URLRequest(url: url)
    req.timeoutInterval = 8
    guard let (data, resp) = try? await URLSession.shared.data(for: req),
          let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
          data.count <= 4 * 1024 * 1024 else { return nil }
    return parseCatalogue(data)
  }

  public static func parseCatalogue(_ data: Data) -> ModelSpec? {
    let root = JSONValue.decode(data)
    guard root["schema"].intValue == 1 else { return nil }
    let defID = root["defaultModel"].text
    guard let model = root["models"].arrayValue.first(where: { $0["id"].text == defID }) else { return nil }
    return parseVariant(model["variants"]["sherpa-onnx"])
  }

  public static func parseVariant(_ variant: JSONValue) -> ModelSpec? {
    guard variant["runtime"].text == "sherpa-onnx",
          variant["format"].text == "onnx",
          variant["id"].text == "local-english-v1" else { return nil }
    let rev = variant["revision"].text
    guard rev.count == 40 else { return nil }
    let files: [ModelFile] = variant["files"].arrayValue.compactMap { row in
      let name = row["name"].text
      let url = row["url"].text
      let sha = row["sha256"].text
      let size = Int64(row["bytes"].intValue)
      guard expectedNames.contains(name), sha.count == 64, size > 0,
            url == "https://downloads.nessie.works/models/local-english-v1/\(rev)/\(name)" else { return nil }
      return ModelFile(name: name, url: url, bytes: size, sha256: sha)
    }
    guard files.count == expectedNames.count else { return nil }
    let minMem = Int64(variant["minimumMemoryBytes"].intValue)
    let reqFree = Int64(variant["requiredFreeBytes"].intValue)
    guard minMem >= 4 * 1024 * 1024 * 1024 else { return nil }
    return ModelSpec(
      id: "local-english-v1", revision: rev, minimumMemoryBytes: minMem, requiredFreeBytes: reqFree, files: files
    )
  }

  public func loadSavedManifest() -> ModelSpec? {
    guard let data = try? Data(contentsOf: manifestURL), data.count <= 100_000 else { return nil }
    return Self.parseVariant(JSONValue.decode(data))
  }

  public func markRequested(_ requested: Bool) {
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    if requested {
      try? Data("1".utf8).write(to: requestedMarkerURL, options: .atomic)
    } else {
      try? FileManager.default.removeItem(at: requestedMarkerURL)
    }
  }

  public func markInstalled(spec: ModelSpec) throws {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let payload: [String: Any] = [
      "id": spec.id, "revision": spec.revision, "runtime": "sherpa-onnx", "format": "onnx",
      "minimumMemoryBytes": spec.minimumMemoryBytes, "requiredFreeBytes": spec.requiredFreeBytes,
      "files": spec.files.map { ["name": $0.name, "url": $0.url, "bytes": $0.bytes, "sha256": $0.sha256] },
    ]
    try Data(JSONStringify.object(payload).utf8).write(to: manifestURL, options: .atomic)
    try Data("1".utf8).write(to: installedMarkerURL, options: .atomic)
    try? FileManager.default.removeItem(at: requestedMarkerURL)
  }

  public func removeModel() {
    try? FileManager.default.removeItem(at: directory)
  }

  public func verifyInstalledFiles(spec: ModelSpec) -> Bool {
    for file in spec.files {
      let url = directory.appendingPathComponent(file.name)
      guard verifyFile(at: url, expectedBytes: file.bytes, expectedSHA256: file.sha256) else { return false }
    }
    return true
  }

  public func downloadAll(
    spec: ModelSpec,
    onProgress: @escaping @Sendable (Int64) -> Void
  ) async throws {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let available = availableDiskBytes()
    let already = spec.files.reduce(Int64(0)) { $0 + min($1.bytes, presentBytes(for: $1)) }
    if available < spec.requiredFreeBytes - already {
      throw NSError(domain: "dictation", code: 2, userInfo: [NSLocalizedDescriptionKey: "storage"])
    }
    var progressByFile = spec.files.map { min($0.bytes, presentBytes(for: $0)) }
    onProgress(progressByFile.reduce(0, +))
    for (idx, file) in spec.files.enumerated() {
      let dest = directory.appendingPathComponent(file.name)
      if verifyFile(at: dest, expectedBytes: file.bytes, expectedSHA256: file.sha256) {
        progressByFile[idx] = file.bytes
        onProgress(progressByFile.reduce(0, +))
        continue
      }
      try await downloadSingle(file: file) { written in
        progressByFile[idx] = written
        onProgress(progressByFile.reduce(0, +))
      }
    }
  }

  private func downloadSingle(file: ModelFile, onWritten: @escaping (Int64) -> Void) async throws {
    let partURL = directory.appendingPathComponent("\(file.name).part")
    let idURL = directory.appendingPathComponent("\(file.name).part.id")
    let identity = "\(file.url)|\(file.bytes)|\(file.sha256)"
    let savedID = try? String(contentsOf: idURL, encoding: .utf8)
    var offset = fileSize(at: partURL)
    if savedID != identity || offset > file.bytes {
      try? FileManager.default.removeItem(at: partURL)
      try Data(identity.utf8).write(to: idURL, options: .atomic)
      offset = 0
    }
    onWritten(offset)
    guard let url = URL(string: file.url) else { throw URLError(.badURL) }
    while offset < file.bytes {
      try Task.checkCancellation()
      let end = min(offset + Self.chunkBytes, file.bytes) - 1
      var req = URLRequest(url: url)
      req.setValue("bytes=\(offset)-\(end)", forHTTPHeaderField: "Range")
      let (data, resp) = try await URLSession.shared.data(for: req)
      guard let http = resp as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      if http.statusCode == 206 {
        let expectedLen = Int(end - offset + 1)
        let expectedRange = "bytes \(offset)-\(end)/\(file.bytes)"
        guard data.count == expectedLen, http.value(forHTTPHeaderField: "Content-Range") == expectedRange else {
          try? FileManager.default.removeItem(at: partURL)
          throw NSError(domain: "dictation", code: 3, userInfo: [NSLocalizedDescriptionKey: "integrity"])
        }
        try append(data, to: partURL)
        offset = end + 1
      } else if http.statusCode == 200, Int64(data.count) == file.bytes {
        try data.write(to: partURL, options: .atomic)
        offset = file.bytes
      } else {
        throw NSError(domain: "dictation", code: 4, userInfo: [NSLocalizedDescriptionKey: "download"])
      }
      onWritten(offset)
    }
    guard verifyFile(at: partURL, expectedBytes: file.bytes, expectedSHA256: file.sha256) else {
      try? FileManager.default.removeItem(at: partURL)
      throw NSError(domain: "dictation", code: 5, userInfo: [NSLocalizedDescriptionKey: "integrity"])
    }
    let dest = directory.appendingPathComponent(file.name)
    try? FileManager.default.removeItem(at: dest)
    try FileManager.default.moveItem(at: partURL, to: dest)
    try? FileManager.default.removeItem(at: idURL)
  }

  private func presentBytes(for file: ModelFile) -> Int64 {
    let installed = fileSize(at: directory.appendingPathComponent(file.name))
    if installed > 0 { return installed }
    return fileSize(at: directory.appendingPathComponent("\(file.name).part"))
  }

  private func fileSize(at url: URL) -> Int64 {
    let attrs = try? FileManager.default.attributesOfItem(atPath: url.path)
    return (attrs?[.size] as? NSNumber)?.int64Value ?? 0
  }

  private func append(_ data: Data, to url: URL) throws {
    if !FileManager.default.fileExists(atPath: url.path) {
      try data.write(to: url, options: .atomic)
      return
    }
    let handle = try FileHandle(forWritingTo: url)
    defer { try? handle.close() }
    try handle.seekToEnd()
    try handle.write(contentsOf: data)
  }

  private func verifyFile(at url: URL, expectedBytes: Int64, expectedSHA256: String) -> Bool {
    guard fileSize(at: url) == expectedBytes,
          let handle = try? FileHandle(forReadingFrom: url) else { return false }
    defer { try? handle.close() }
    var hasher = SHA256()
    while true {
      let chunk = (try? handle.read(upToCount: 512 * 1024)) ?? Data()
      if chunk.isEmpty { break }
      hasher.update(data: chunk)
    }
    let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
    return digest == expectedSHA256
  }

  private func availableDiskBytes() -> Int64 {
    let values = try? directory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    return values?.volumeAvailableCapacityForImportantUsage ?? 0
  }
}
