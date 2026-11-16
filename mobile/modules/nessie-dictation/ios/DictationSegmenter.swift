import Foundation

/// Splits 16 kHz mono s16le audio with Notes' rule (`Segment` in native/dictation/src/note_capture.rs):
/// close at 30 s, or at 15 s or later once 0.5 s of near-silence (|sample| < 0.01 full scale) has passed.
/// Only the open segment is held; closed segments go straight to recognition and are never written to disk.
struct DictationSegmenter {
    static let rate = 16000
    private static let longest = 30 * rate
    private static let shortest = 15 * rate
    private static let pause = rate / 2
    /// |s| < 0.01 full scale on a float sample quantizes to at most 327 in s16.
    private static let quiet = 327
    private(set) var open = Data()
    private var silence = 0

    /// Appends whole samples and returns every segment the rule closed, in order.
    mutating func push(_ bytes: Data) -> [Data] {
        var closed: [Data] = []
        var start = 0
        let count = bytes.count / 2
        bytes.withUnsafeBytes { raw in
            for index in 0..<count {
                let sample = Int(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: index * 2, as: Int16.self)))
                silence = abs(sample) <= Self.quiet ? silence + 1 : 0
                let length = open.count / 2 + index + 1 - start
                guard length >= Self.longest || (length >= Self.shortest && silence >= Self.pause) else { continue }
                open.append(bytes.subdata(in: bytes.startIndex + start * 2 ..< bytes.startIndex + (index + 1) * 2))
                closed.append(take())
                start = index + 1
            }
        }
        if start < count {
            open.append(bytes.subdata(in: bytes.startIndex + start * 2 ..< bytes.startIndex + count * 2))
        }
        return closed
    }

    /// The open segment (the tail at Stop); the next segment starts fresh.
    mutating func take() -> Data {
        silence = 0
        defer { open = Data() }
        return open
    }
}
