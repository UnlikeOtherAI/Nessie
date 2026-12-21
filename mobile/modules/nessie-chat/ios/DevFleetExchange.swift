import CryptoKit
import Foundation
import zlib

/// The same private exchange as admin/builderella/transport.ts. Only the envelope goes to Nessie.
struct DevFleetExchange {
  let host: ChatValue
  let token: String

  enum Failure: Error { case invalid, denied, expired, unavailable }

  private struct Packet: Decodable {
    let status: Int
    let text: String
  }

  private func encode(_ data: Data) -> String {
    data.base64EncodedString().replacingOccurrences(of: "=", with: "")
      .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
  }

  private func decode(_ value: String) throws -> Data {
    let padded = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
      + String(repeating: "=", count: (4 - value.count % 4) % 4)
    guard let data = Data(base64Encoded: padded) else { throw Failure.invalid }
    return data
  }

  private func inflateReply(_ compressed: Data) throws -> Data {
    var stream = z_stream()
    guard inflateInit2_(&stream, 15 + 16, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
      throw Failure.invalid
    }
    defer { inflateEnd(&stream) }
    var output = Data()
    var input = compressed
    try input.withUnsafeMutableBytes { (source: UnsafeMutableRawBufferPointer) in
      stream.next_in = source.bindMemory(to: Bytef.self).baseAddress
      stream.avail_in = uInt(source.count)
      var block = [UInt8](repeating: 0, count: 32_768)
      while true {
        let result = block.withUnsafeMutableBufferPointer { target -> Int32 in
          stream.next_out = target.baseAddress
          stream.avail_out = uInt(target.count)
          return inflate(&stream, Z_NO_FLUSH)
        }
        let length = block.count - Int(stream.avail_out)
        guard output.count + length <= 8 * 1_024 * 1_024 else { throw Failure.invalid }
        output.append(contentsOf: block.prefix(length))
        if result == Z_STREAM_END && stream.avail_in == 0 { return }
        guard result == Z_OK, length > 0 else { throw Failure.invalid }
      }
    }
    return output
  }

  func send(
    path: String, method: String = "GET", body: [String: Any]? = nil,
    relay: ([String: Any]) async throws -> ChatValue
  ) async throws -> ChatValue {
    guard !token.isEmpty, token.utf8.count <= 1_024,
      token.utf8.allSatisfy({ (33...126).contains($0) }) else { throw Failure.denied }
    let publicKey = host["publicKey"].text
    let machine = try P256.KeyAgreement.PublicKey(x963Representation: decode(publicKey))
    let pair = P256.KeyAgreement.PrivateKey()
    let secret = try pair.sharedSecretFromKeyAgreement(with: machine)
    let key = secret.withUnsafeBytes { SymmetricKey(data: $0) }
    let requestID = UUID().uuidString.lowercased()
    let deadline = Int(Date().timeIntervalSince1970 * 1_000) + 30_000
    let fleet = host["fleetId"].text
    let context = [requestID, String(deadline), fleet, publicKey].joined(separator: "|")
    var input: [String: Any] = ["method": method, "path": path, "token": token]
    input["body"] = body
    let message = try JSONSerialization.data(withJSONObject: input)
    let box = try AES.GCM.seal(message, using: key, authenticating: Data(("request|" + context).utf8))
    guard let payload = box.combined else { throw Failure.invalid }
    let reply = try await relay([
      "id": requestID, "executorId": host["executorId"].text, "expiresAt": deadline,
      "fleetId": fleet, "publicKey": publicKey, "clientKey": encode(pair.publicKey.x963Representation),
      "payload": encode(payload)
    ])
    try Task.checkCancellation()
    guard reply.id == requestID, reply["payload"].text.utf8.count <= 524_288,
      Int(Date().timeIntervalSince1970 * 1_000) < deadline else { throw Failure.expired }
    let response = try AES.GCM.SealedBox(combined: decode(reply["payload"].text))
    let bytes = try AES.GCM.open(response, using: key, authenticating: Data(("response|" + context).utf8))
    let packet = try JSONDecoder().decode(Packet.self, from: inflateReply(bytes))
    if packet.status == 401 { throw Failure.denied }
    if packet.status == 409 { throw Failure.expired }
    guard (200...299).contains(packet.status) else { throw Failure.unavailable }
    if packet.text.isEmpty && method != "GET" { return .null }
    return try JSONDecoder().decode(ChatValue.self, from: Data(packet.text.utf8))
  }
}
