import Foundation
import os

// Typed decoding from an answer the API has already parsed, and the words the
// tables screens show.

private let tablesLog = Logger(subsystem: "com.unlikeotherai.nessie", category: "tables")

extension ChatValue {
  /// The value as `JSONSerialization` reads and writes it, so a typed model can be decoded from it.
  var foundation: Any {
    switch self {
    case .object(let fields): return fields.mapValues { $0.foundation }
    case .array(let items): return items.map { $0.foundation }
    case .string(let text): return text
    case .number(let number): return number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }

  /// The value as a table cell.
  var cell: TableCellValue {
    switch self {
    case .string(let text): return .string(text)
    case .number(let number): return .number(number)
    case .flag(let flag): return .flag(flag)
    case .null, .object, .array: return .null
    }
  }
}

/// An answer this build cannot read: a field missing, or of another type than the schema says.
struct TablesShapeError: Error {
  let model: String
  let path: String
}

/// Where in an answer a decoding failed, as the JSON pointer names it; empty for the answer itself.
func tablesDecodingPath(_ error: DecodingError) -> String {
  let path: [any CodingKey]
  switch error {
  case .keyNotFound(_, let context): path = context.codingPath
  case .valueNotFound(_, let context): path = context.codingPath
  case .typeMismatch(_, let context): path = context.codingPath
  case .dataCorrupted(let context): path = context.codingPath
  @unknown default: return ""
  }
  return path.map { "/" + ($0.intValue.map { String($0) } ?? $0.stringValue) }.joined()
}

/// Decodes a typed model from an answer. A field the schema does not describe fails the whole read
/// and is logged by its place, never by its content.
func tablesDecode<T: Decodable>(_ type: T.Type, from value: ChatValue) throws -> T {
  do {
    return try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: value.foundation))
  } catch {
    let path = (error as? DecodingError).map(tablesDecodingPath) ?? ""
    let model = String(describing: type)
    tablesLog.error("A tables answer could not be read as \(model, privacy: .public) at \(path, privacy: .public)")
    throw TablesShapeError(model: String(describing: type), path: path)
  }
}
