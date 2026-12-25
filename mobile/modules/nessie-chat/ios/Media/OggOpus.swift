import Foundation

/// Voice notes from WhatsApp are Opus in an Ogg file, which AVFoundation does not open on every iOS this app runs
/// on. It does play the same packets in a Core Audio file, so the packets are moved over unchanged.
enum OggOpus {
  private static let magic = Array("OggS".utf8)
  private static let rate = 48_000.0

  private struct Stream {
    var packets: [ArraySlice<UInt8>] = []
    /// Samples up to the end of the last page, which says where the last packet really stops.
    var samples: Int64 = 0
  }

  static func isOgg(_ file: Data) -> Bool { file.prefix(4).elementsEqual(magic) }

  /// The recording as a Core Audio file, or nil when it is anything but one Opus stream of one or two channels
  /// with packets of one length.
  static func coreAudio(_ file: Data) -> Data? {
    guard isOgg(file), let stream = read([UInt8](file)), stream.packets.count > 2 else { return nil }
    let head = Array(stream.packets[0])
    guard head.count >= 19, head.prefix(8).elementsEqual(Array("OpusHead".utf8)), (1...2).contains(head[9]) else {
      return nil
    }
    let channels = UInt32(head[9])
    let skipped = Int64(head[10]) | Int64(head[11]) << 8
    // The second packet holds the tags.
    let sound = stream.packets.dropFirst(2)
    guard let first = sound.first, let length = samples(first) else { return nil }
    // Only the last packet may be shorter, and then it is left out.
    let packets = samples(sound[sound.endIndex - 1]) == length ? sound : sound.dropLast()
    guard !packets.isEmpty, packets.allSatisfy({ samples($0) == length }) else { return nil }
    let total = Int64(packets.count) * Int64(length)
    let heard = min(max(stream.samples - skipped, 0), max(total - skipped, 0))

    var table = Data()
    table.big(Int64(packets.count))
    table.big(heard)
    table.big(Int32(skipped))
    table.big(Int32(total - skipped - heard))
    for packet in packets { table.append(contentsOf: count(packet.count)) }

    var out = Data("caff".utf8)
    out.big(UInt16(1))
    out.big(UInt16(0))
    var format = Data()
    format.big(rate.bitPattern)
    format.append(Data("opus".utf8))
    for field in [0, 0, UInt32(length), channels, 0] { format.big(field) }
    out.chunk("desc", format)
    var layout = Data()
    // Core Audio's own numbers for one channel and for left and right.
    for field in [channels == 1 ? 100 << 16 | 1 : 101 << 16 | 2, 0, 0] as [UInt32] { layout.big(field) }
    out.chunk("chan", layout)
    out.chunk("pakt", table)
    var bytes = Data()
    bytes.big(UInt32(0))
    for packet in packets { bytes.append(contentsOf: packet) }
    out.chunk("data", bytes)
    return out
  }

  /// The packets of the first stream of the file.
  private static func read(_ bytes: [UInt8]) -> Stream? {
    var stream = Stream()
    var serial: ArraySlice<UInt8>?
    var open: [UInt8] = []
    var page = 0
    while page + 27 <= bytes.count {
      guard bytes[page..<(page + 4)].elementsEqual(magic) else { return nil }
      let segments = Int(bytes[page + 26])
      let body = page + 27 + segments
      guard body <= bytes.count else { break }
      let lengths = bytes[(page + 27)..<body].map(Int.init)
      let end = body + lengths.reduce(0, +)
      guard end <= bytes.count else { break }
      let owner = bytes[(page + 14)..<(page + 18)]
      if serial == nil { serial = owner }
      if let serial, serial.elementsEqual(owner) {
        var from = body
        for length in lengths {
          open += bytes[from..<(from + length)]
          from += length
          // A segment of 255 says that the packet goes on, on the next page if need be.
          if length < 255 {
            stream.packets.append(open[...])
            open = []
          }
        }
        let position = (0..<8).reduce(UInt64(0)) { $0 | UInt64(bytes[page + 6 + $1]) << (8 * UInt64($1)) }
        if position != .max { stream.samples = max(stream.samples, Int64(truncatingIfNeeded: position)) }
      }
      page = end
    }
    return stream
  }

  /// How many samples a packet holds, as its first byte says (RFC 6716, section 3.1).
  static func samples(_ packet: ArraySlice<UInt8>) -> Int? {
    guard let head = packet.first else { return nil }
    let mode = Int(head >> 3)
    let frame: Int
    switch mode {
    case ..<12: frame = [480, 960, 1920, 2880][mode % 4]
    case ..<16: frame = [480, 960][mode % 2]
    default: frame = [120, 240, 480, 960][mode % 4]
    }
    switch head & 3 {
    case 0: return frame
    case 1, 2: return frame * 2
    default:
      guard packet.count > 1 else { return nil }
      return frame * Int(packet[packet.startIndex + 1] & 63)
    }
  }

  /// A number in groups of seven bits, the largest first.
  private static func count(_ value: Int) -> [UInt8] {
    var groups = [UInt8(value & 127)]
    var rest = value >> 7
    while rest > 0 {
      groups.insert(UInt8(rest & 127) | 128, at: 0)
      rest >>= 7
    }
    return groups
  }
}

extension Data {
  fileprivate mutating func big<Number: FixedWidthInteger>(_ value: Number) {
    Swift.withUnsafeBytes(of: value.bigEndian) { append(contentsOf: $0) }
  }

  fileprivate mutating func chunk(_ name: String, _ body: Data) {
    append(Data(name.utf8))
    big(Int64(body.count))
    append(body)
  }
}
