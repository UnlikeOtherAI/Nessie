import Foundation

@main
struct DictationSegmenterTests {
    static func samples(_ seconds: Double, _ value: Int16) -> Data {
        pcm(Int(seconds * 16000)) { _ in value }
    }
    static func pcm(_ count: Int, _ value: (Int) -> Int16) -> Data {
        var data = Data(count: count * 2)
        data.withUnsafeMutableBytes { raw in
            for index in 0..<count {
                raw.storeBytes(of: value(index).littleEndian, toByteOffset: index * 2, as: Int16.self)
            }
        }
        return data
    }
    /// Loud, varying speech with silent 40 ms gaps (shorter than a pause) starting at the given seconds.
    static func speech(_ seconds: Double, gaps: [Double]) -> Data {
        pcm(Int(seconds * 16000)) { index in
            let inGap = gaps.contains { index >= Int($0 * 16000) && index < Int($0 * 16000) + 640 }
            return inGap ? 0 : Int16(1000 + index % 7000) * (index % 2 == 0 ? 1 : -1)
        }
    }
    static func main() {
        func check(_ value: Bool, _ message: String) {
            precondition(value, message); print("PASS \(message)")
        }
        let full = 30 * 16000
        var segmenter = DictationSegmenter()
        var closed = segmenter.push(samples(31, 8000))
        check(closed.map(\.count) == [(full - 160) * 2] && segmenter.open.count == (16000 + 160) * 2,
              "uniform speech splits at the latest window of its last 5 s, never a hard cut at 30 s")
        closed = segmenter.push(samples(14, 8000) + samples(0.4, 100))
        check(closed.isEmpty, "a short pause does not close a segment")
        closed = segmenter.push(samples(0.1, -327))
        check(closed.count == 1 && closed[0].count == (Int(15.5 * 16000) + 160) * 2,
              "half a second of silence closes after 15 s")
        closed = segmenter.push(samples(10, 8000) + samples(1, 0))
        check(closed.isEmpty, "silence before 15 seconds keeps the segment open")
        closed = segmenter.push(samples(5, 328))
        check(closed.isEmpty, "0.01 full scale is not silence")
        let tail = segmenter.take()
        check(tail.count == 16 * 32000 && segmenter.take().isEmpty, "the tail holds every remaining sample once")

        let gapped = speech(31, gaps: [27])
        var quiet = DictationSegmenter()
        closed = quiet.push(gapped)
        check(closed.map { $0.count / 2 } == [27 * 16000 + 480], "the split lands in the quiet gap")
        check(closed[0] + quiet.open == gapped, "samples after the split carry over unchanged into the next segment")
        var early = DictationSegmenter()
        closed = early.push(speech(31, gaps: [24]))
        check(closed.count == 1 && closed[0].count / 2 >= 25 * 16000, "a gap before the last 5 s is not searched")
        var twice = DictationSegmenter()
        closed = twice.push(speech(31, gaps: [26, 28]))
        check(closed.map { $0.count / 2 } == [28 * 16000 + 480], "equally quiet windows split at the latest")

        var chunked = DictationSegmenter()
        var joined = Data()
        let whole = speech(95, gaps: [27, 50.5, 88])
        for offset in stride(from: 0, to: whole.count, by: 1366) {
            let chunk = whole.subdata(in: offset..<min(whole.count, offset + 1366))
            for segment in chunked.push(chunk) {
                check(segment.count <= full * 2, "no segment exceeds 30 seconds")
                joined += segment
            }
        }
        joined += chunked.take()
        check(joined == whole, "odd-sized chunks lose, repeat or reorder no samples")
        print("All segmenter checks passed")
    }
}
