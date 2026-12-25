import Foundation
import NessieUI

func check(_ holds: Bool, _ what: String) {
  guard !holds else { return }
  print("failed: \(what)")
  exit(1)
}

// Which files play: the type decides, and the name only for a file that says nothing about itself.
check(mediaKind(name: "clip", mime: "Video/MP4; codecs=avc1") == .video, "a video by its type")
check(mediaKind(name: "PTT-20261224", mime: "audio/ogg; codecs=opus") == .audio, "a voice note by its type")
check(mediaKind(name: "clip.MOV", mime: "application/octet-stream") == .video, "a video by its name")
check(mediaKind(name: "note.opus") == .audio, "a sound by its name")
check(mediaKind(name: "clip.mp4", mime: "application/zip") == nil, "a type that says otherwise wins")
check(mediaKind(name: "report.pdf") == nil, "a document does not play")
check(mediaCopyName("report", mime: "application/pdf") == "report", "a document keeps its name")
check(mediaCopyName("clip.mp4", mime: "video/mp4") == "clip.mp4", "a video keeps its name")
check(mediaCopyName("clip", mime: "video/quicktime") == "clip.mov", "a video gets the ending of its type")
check(mediaCopyName("../..", mime: "") == "attachment", "a name is never a path")

/// One Ogg page of the stream `serial`, holding whole packets.
func page(_ packets: [[UInt8]], samples: UInt64, serial: UInt8 = 7) -> Data {
  var lengths: [UInt8] = []
  for packet in packets {
    lengths += [UInt8](repeating: 255, count: packet.count / 255) + [UInt8(packet.count % 255)]
  }
  var out = Data("OggS".utf8) + Data([0, 0])
  withUnsafeBytes(of: samples.littleEndian) { out.append(contentsOf: $0) }
  out += Data([serial, 0, 0, 0]) + Data(count: 8) + Data([UInt8(lengths.count)]) + Data(lengths)
  for packet in packets { out += Data(packet) }
  return out
}

/// The body of one chunk of a Core Audio file.
func chunk(_ name: String, _ file: Data) -> [UInt8] {
  var from = 8
  let bytes = [UInt8](file)
  while from + 12 <= bytes.count {
    let size = bytes[(from + 4)..<(from + 12)].reduce(0) { $0 << 8 | Int($1) }
    let body = from + 12
    if bytes[from..<(from + 4)].elementsEqual(Array(name.utf8)) { return Array(bytes[body..<(body + size)]) }
    from += 12 + size
  }
  return []
}

let head = Array("OpusHead".utf8) + ([1, 1, 0x38, 0x01, 0x80, 0xBB, 0, 0, 0, 0, 0] as [UInt8])
let tags = Array("OpusTags".utf8)
// Configuration 9, one frame: 20 ms, 960 samples. The second packet needs two segments.
let first = [UInt8(9 << 3)] + [UInt8](repeating: 1, count: 40)
let second = [UInt8(9 << 3)] + [UInt8](repeating: 2, count: 299)
let note = page([head], samples: 0) + page([tags], samples: 0) + page([[1, 2, 3]], samples: 9, serial: 8)
  + page([first, second], samples: 1800)

check(OggOpus.samples(first[...]) == 960, "20 ms are 960 samples")
check(OggOpus.samples([UInt8(31 << 3 | 3), 3]) == 2880, "three frames of 20 ms in one packet")
let made = OggOpus.coreAudio(note)
check(made != nil, "a voice note is moved")
let sound = made ?? Data()
check(sound.prefix(4).elementsEqual(Array("caff".utf8)), "it is a Core Audio file")
let format = chunk("desc", sound)
check(format.count == 32 && Array(format[8..<12]) == Array("opus".utf8), "its format is Opus")
check(Array(format[20..<24]) == [0, 0, 3, 192] && format[27] == 1, "960 samples a packet, one channel")
check(chunk("data", sound) == [0, 0, 0, 0] + first + second, "the packets are unchanged, the other stream is left out")
let table = chunk("pakt", sound)
check(table[7] == 2, "two packets")
// 1800 samples end the recording and 312 of them start it, so 1488 are heard and 120 are left over.
check(Array(table[14..<16]) == [5, 208] && Array(table[18..<20]) == [1, 56] && table[23] == 120, "what is heard")
check(Array(table[24...]) == [41, 0x82, 0x2C], "the packet lengths")
check(OggOpus.coreAudio(Data("ID3 not Ogg".utf8)) == nil, "other files are left alone")
check(OggOpus.coreAudio(note.prefix(60)) == nil, "half a file is left alone")
print("media files: kinds, names and voice notes check out")
