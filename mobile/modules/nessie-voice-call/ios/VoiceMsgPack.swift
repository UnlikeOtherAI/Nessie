import Foundation

/// The part of MessagePack that Fish's call socket speaks: maps with text keys, lists, text, bytes, numbers,
/// booleans and nil. Nothing larger than one bounded frame is read.
enum VoiceMsgPack {
    static let maxFrame = 131_072
    private static let maxEntries = 32
    private static let maxDepth = 4

    static func encode(_ value: Any) -> Data {
        var out = Data()
        write(value, into: &out)
        return out
    }

    /// Nil for anything this app does not read, a frame cut short included.
    static func decode(_ data: Data) -> Any? {
        guard data.count <= maxFrame else { return nil }
        var reader = Reader(bytes: [UInt8](data))
        guard let value = reader.value(depth: 0), reader.index == reader.bytes.count else { return nil }
        return value
    }

    private static func write(_ value: Any, into out: inout Data) {
        switch value {
        case let text as String:
            let utf8 = Data(text.utf8)
            header(utf8.count, Kind(fix: 0xa0, fixMax: 31, byte: 0xd9, word: 0xda, long: 0xdb), into: &out)
            out.append(utf8)
        case let bytes as Data:
            header(bytes.count, Kind(byte: 0xc4, word: 0xc5, long: 0xc6), into: &out)
            out.append(bytes)
        case let flag as Bool:
            out.append(flag ? 0xc3 : 0xc2)
        case let number as Int:
            if (0...127).contains(number) {
                out.append(UInt8(number))
            } else {
                out.append(0xd3)
                big(UInt64(bitPattern: Int64(number)), 8, into: &out)
            }
        case let map as [String: Any]:
            header(map.count, Kind(fix: 0x80, fixMax: 15, word: 0xde, long: 0xdf), into: &out)
            for (key, held) in map {
                write(key, into: &out)
                write(held, into: &out)
            }
        case let list as [Any]:
            header(list.count, Kind(fix: 0x90, fixMax: 15, word: 0xdc, long: 0xdd), into: &out)
            for held in list { write(held, into: &out) }
        default:
            out.append(0xc0)
        }
    }

    /// The leading bytes one kind of value uses for each size of its length.
    private struct Kind {
        var fix: UInt8?
        var fixMax = 0
        var byte: UInt8?
        let word: UInt8
        let long: UInt8
    }

    private static func header(_ count: Int, _ kind: Kind, into out: inout Data) {
        if let fix = kind.fix, count <= kind.fixMax {
            out.append(fix | UInt8(count))
        } else if let byte = kind.byte, count <= Int(UInt8.max) {
            out.append(byte)
            out.append(UInt8(count))
        } else if count <= Int(UInt16.max) {
            out.append(kind.word)
            big(UInt64(count), 2, into: &out)
        } else {
            out.append(kind.long)
            big(UInt64(count), 4, into: &out)
        }
    }

    private static func big(_ value: UInt64, _ width: Int, into out: inout Data) {
        for shift in stride(from: (width - 1) * 8, through: 0, by: -8) {
            out.append(UInt8(truncatingIfNeeded: value >> UInt64(shift)))
        }
    }

    private struct Reader {
        let bytes: [UInt8]
        var index = 0

        mutating func value(depth: Int) -> Any? {
            guard depth <= maxDepth, let head = byte() else { return nil }
            switch head {
            case 0x00...0x7f: return Int(head)
            case 0xe0...0xff: return Int(Int8(bitPattern: head))
            case 0x80...0x8f: return map(Int(head & 0x0f), depth: depth)
            case 0x90...0x9f: return list(Int(head & 0x0f), depth: depth)
            case 0xa0...0xbf: return text(Int(head & 0x1f))
            case 0xc0: return NSNull()
            case 0xc2: return false
            case 0xc3: return true
            case 0xca...0xd3: return scalar(head)
            default: return sized(head, depth: depth)
            }
        }

        private mutating func scalar(_ head: UInt8) -> Any? {
            switch head {
            case 0xca: return number(4).map { Double(Float(bitPattern: UInt32(truncatingIfNeeded: $0))) }
            case 0xcb: return number(8).map { Double(bitPattern: $0) }
            case 0xcc...0xcf: return number(1 << Int(head - 0xcc)).map { Int(truncatingIfNeeded: $0) }
            case 0xd0: return number(1).map { Int(Int8(truncatingIfNeeded: $0)) }
            case 0xd1: return number(2).map { Int(Int16(truncatingIfNeeded: $0)) }
            case 0xd2: return number(4).map { Int(Int32(truncatingIfNeeded: $0)) }
            default: return number(8).map { Int(truncatingIfNeeded: $0) }
            }
        }

        /// Bytes, text, lists and maps whose length follows the leading byte.
        private mutating func sized(_ head: UInt8, depth: Int) -> Any? {
            switch head {
            case 0xc4...0xc6: return length(1 << Int(head - 0xc4)).flatMap { take($0) }
            case 0xd9...0xdb: return length(1 << Int(head - 0xd9)).flatMap { text($0) }
            case 0xdc, 0xdd: return length(head == 0xdc ? 2 : 4).flatMap { list($0, depth: depth) }
            case 0xde, 0xdf: return length(head == 0xde ? 2 : 4).flatMap { map($0, depth: depth) }
            default: return nil
            }
        }

        private mutating func byte() -> UInt8? {
            guard index < bytes.count else { return nil }
            defer { index += 1 }
            return bytes[index]
        }

        private mutating func number(_ width: Int) -> UInt64? {
            var value: UInt64 = 0
            for _ in 0..<width {
                guard let next = byte() else { return nil }
                value = value << 8 | UInt64(next)
            }
            return value
        }

        private mutating func length(_ width: Int) -> Int? {
            guard let value = number(width), value <= UInt64(maxFrame) else { return nil }
            return Int(value)
        }

        private mutating func take(_ count: Int) -> Data? {
            guard count <= bytes.count - index else { return nil }
            defer { index += count }
            return Data(bytes[index..<index + count])
        }

        private mutating func text(_ count: Int) -> String? {
            take(count).flatMap { String(data: $0, encoding: .utf8) }
        }

        private mutating func list(_ count: Int, depth: Int) -> [Any]? {
            guard count <= maxEntries else { return nil }
            var held: [Any] = []
            for _ in 0..<count {
                guard let next = value(depth: depth + 1) else { return nil }
                held.append(next)
            }
            return held
        }

        private mutating func map(_ count: Int, depth: Int) -> [String: Any]? {
            guard count <= maxEntries else { return nil }
            var held: [String: Any] = [:]
            for _ in 0..<count {
                guard let key = value(depth: depth + 1) as? String,
                      let next = value(depth: depth + 1) else { return nil }
                held[key] = next
            }
            return held
        }
    }
}
