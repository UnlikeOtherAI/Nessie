import Foundation

/// Splits 16 kHz mono s16le audio by the shared continuous-dictation rule, identical on every platform:
/// - close at 15 s or later once 0.5 s (8000 samples) in a row are below 0.01 full scale;
/// - at 30 s without such a pause, split at the quietest 20 ms window (320 samples, lowest mean |s|,
///   ties to the latest) within the segment's last 5 s. The split falls at that window's centre; the
///   samples after it carry over as the start of the next segment, so no sample is lost or repeated.
/// Only the open segment is held; closed segments go straight to recognition and are never written to disk.
struct DictationSegmenter {
    static let rate = 16000
    private static let longest = 30 * rate
    private static let shortest = 15 * rate
    private static let pause = rate / 2
    private static let window = rate / 50
    private static let searched = 5 * rate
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
                let paused = length >= Self.shortest && silence >= Self.pause
                guard paused || length >= Self.longest else { continue }
                open.append(bytes.subdata(in: bytes.startIndex + start * 2 ..< bytes.startIndex + (index + 1) * 2))
                start = index + 1
                if paused { closed.append(take()); continue }
                let split = Self.quietestSplit(open)
                closed.append(open.subdata(in: 0 ..< split * 2))
                open = open.subdata(in: split * 2 ..< open.count)
                // The pause counter describes the stream's latest samples, which now all belong to the carry-over.
                silence = min(silence, open.count / 2)
            }
        }
        if start < count {
            open.append(bytes.subdata(in: bytes.startIndex + start * 2 ..< bytes.startIndex + count * 2))
        }
        return closed
    }

    /// Sample index (in `pcm`, starting at 0) where a full segment splits.
    private static func quietestSplit(_ pcm: Data) -> Int {
        let total = pcm.count / 2
        let first = total - searched
        return pcm.withUnsafeBytes { raw in
            func level(_ index: Int) -> Int {
                abs(Int(Int16(littleEndian: raw.loadUnaligned(fromByteOffset: index * 2, as: Int16.self))))
            }
            var sum = (first ..< first + window).reduce(0) { $0 + level($1) }
            var best = (sum: sum, start: first)
            for begin in first + 1 ... total - window {
                sum += level(begin + window - 1) - level(begin - 1)
                if sum <= best.sum { best = (sum, begin) }
            }
            return best.start + window / 2
        }
    }

    /// The open segment (the tail at Stop, or at the one-hour cap, which never splits).
    mutating func take() -> Data {
        silence = 0
        defer { open = Data() }
        return open
    }
}
