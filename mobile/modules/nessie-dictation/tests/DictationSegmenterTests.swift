import Foundation

@main
struct DictationSegmenterTests {
    static func samples(_ seconds: Double, _ value: Int16) -> Data {
        var data = Data(count: Int(seconds * 16000) * 2)
        data.withUnsafeMutableBytes { raw in
            for index in 0..<raw.count / 2 {
                raw.storeBytes(of: value.littleEndian, toByteOffset: index * 2, as: Int16.self)
            }
        }
        return data
    }
    static func main() {
        func check(_ value: Bool, _ message: String) {
            precondition(value, message); print("PASS \(message)")
        }
        var segmenter = DictationSegmenter()
        var closed = segmenter.push(samples(31, 8000))
        check(closed.map(\.count) == [30 * 32000] && segmenter.open.count == 32000, "speech closes at 30 seconds")
        closed = segmenter.push(samples(14, 8000) + samples(0.4, 100))
        check(closed.isEmpty, "a short pause does not close a segment")
        closed = segmenter.push(samples(0.1, -327))
        check(closed.count == 1 && closed[0].count == Int(15.5 * 32000), "half a second of silence closes after 15 s")
        closed = segmenter.push(samples(10, 8000) + samples(1, 0))
        check(closed.isEmpty, "silence before 15 seconds keeps the segment open")
        closed = segmenter.push(samples(5, 328))
        check(closed.isEmpty, "0.01 full scale is not silence")
        let tail = segmenter.take()
        check(tail.count == 16 * 32000 && segmenter.take().isEmpty, "the tail holds every remaining sample once")
        var chunked = DictationSegmenter()
        var total = 0
        let whole = samples(95, 8000)
        for offset in stride(from: 0, to: whole.count, by: 1366) {
            let chunk = whole.subdata(in: offset..<min(whole.count, offset + 1366))
            total += chunked.push(chunk).reduce(0) { $0 + $1.count }
        }
        check(total == 90 * 32000 && chunked.take().count == 5 * 32000, "odd-sized chunks lose no samples")
        print("All segmenter checks passed")
    }
}
