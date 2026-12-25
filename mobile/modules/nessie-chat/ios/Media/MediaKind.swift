import Foundation
import NessieUI
import UniformTypeIdentifiers

/// One recording and where its bytes are: at an address read through the signed-in session, or already here.
struct MediaFile: Equatable {
  enum Place: Equatable {
    case server(String)
    case local(URL)
  }

  let name: String
  let kind: NessieMediaKind
  let place: Place
  var mime = ""
}

/// The names that play, for a file that does not say what it is (`file-icons.ts` on the web).
private let videoNames: Set<String> = ["mp4", "webm", "ogv", "m4v", "mov"]
private let audioNames: Set<String> = ["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus", "weba"]

/// Whether a file is played, and as what. Its type decides, as on the web; the name decides for a file that says
/// nothing about itself, or says only that it is a stream of bytes.
func mediaKind(name: String, mime: String = "") -> NessieMediaKind? {
  let type = mime.prefix { $0 != ";" }.trimmingCharacters(in: .whitespaces).lowercased()
  if type.hasPrefix("audio/") { return .audio }
  if type.hasPrefix("video/") { return .video }
  guard type.isEmpty || type == "application/octet-stream" else { return nil }
  let ending = (name as NSString).pathExtension.lowercased()
  if videoNames.contains(ending) { return .video }
  return audioNames.contains(ending) ? .audio : nil
}

/// The name a copy is kept under. The player goes by the ending, so a recording without one gets its type's, and
/// every other file keeps its name.
func mediaCopyName(_ name: String, mime: String) -> String {
  let last = (name as NSString).lastPathComponent
  let safe = ["", ".", "..", "/"].contains(last) ? "attachment" : last
  let type = mime.prefix { $0 != ";" }.trimmingCharacters(in: .whitespaces).lowercased()
  guard mediaKind(name: safe) == nil, mediaKind(name: safe, mime: type) != nil,
    let ending = UTType(mimeType: type)?.preferredFilenameExtension else {
    return safe
  }
  return safe + "." + ending
}
