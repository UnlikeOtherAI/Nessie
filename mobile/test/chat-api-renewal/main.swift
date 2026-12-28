import Foundation

@main
@MainActor
struct ChatAPIRenewalCheck {
  static func main() async throws {
    let origin = CommandLine.arguments[1]
    let mailbox = "/api/v1/comms/mail/accounts/mailbox/10000000-0000-4000-8000-000000000001"
    let grant = [
      "owner": "transport-fixture", "path": "/channels/inbox/mail/mailbox/10000000-0000-4000-8000-000000000001",
      "generation": "team-grant", "userId": "fixture-user", "organizationId": "fixture-org",
      "teamId": "fixture-team", "token": "expired-read",
    ]
    guard let api = ChatAPI(grant, origin, drafts: nil) else { preconditionFailure("The loopback grant must be valid") }
    defer {
      api.authorizationFailed = nil
      api.retire()
    }

    var readRenewals = 0
    api.authorizationFailed = {
      readRenewals += 1
      let foreign = grant.merging(["teamId": "other-team", "token": "foreign-token"]) { _, next in next }
      api.renew(foreign, origin)
      precondition(api.credentialRevision == 0, "A foreign team's token must not replace the selected team's bearer")
      _ = Task { @MainActor in
        try await Task.sleep(for: .milliseconds(25))
        api.renew(grant.merging(["token": "renewed-read"]) { _, next in next }, origin)
      }
    }
    let read = try await api.get(mailbox + "/threads?folder=Studio%2BReview")
    precondition(read["proof"].text == "renewed-read")
    precondition(readRenewals == 1 && api.credentialRevision == 1)

    var appGrant = grant
    appGrant["adminOrigin"] = "https://app.example.test/"
    appGrant["token"] = "mail-reader"
    guard let app = ChatAPI(appGrant, origin, drafts: nil), let thread = app.childPage("/mail") else {
      preconditionFailure("A mail page inherits its app's origin")
    }
    let marked = try await thread.get(mailbox + "/threads/t1/read", "POST", ["messageIds": ["m1"]])
    precondition(marked["proof"].text == "marked-read")
    thread.retire()
    app.retire()

    let (writeRenewals, writeRenewal) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
    api.authorizationFailed = {
      api.renew(grant.merging(["token": "renewed-write"]) { _, next in next }, origin)
      writeRenewal.yield(())
      writeRenewal.finish()
    }
    do {
      _ = try await api.get(mailbox + "/send", "POST", ["body": "fixture message"])
      preconditionFailure("A write that received 401 must fail even when its bearer renews")
    } catch let failure as ChatFailure {
      precondition(failure.status == 401)
    }
    for await _ in writeRenewals {}
    precondition(api.credentialRevision == 2, "The refused write must still request renewal")
    let nextRead = try await api.get("/api/v1/comms/mail/accounts")
    precondition(nextRead["proof"].text == "renewed-write")

    api.authorizationFailed = {
      api.renew(grant.merging(["token": "still-rejected"]) { _, next in next }, origin)
    }
    do {
      _ = try await api.get("/api/v1/comms/overview/queue")
      preconditionFailure("A second 401 must remain a failure")
    } catch let failure as ChatFailure {
      precondition(failure.status == 401 && api.credentialRevision == 3)
    }
    api.authorizationFailed = {
      api.renew(grant.merging(["token": "renewed-download"]) { _, next in next }, origin)
    }
    let destination = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: destination) }
    try await api.download("/api/attachments/file", to: destination)
    let downloaded = try Data(contentsOf: destination)
    precondition(downloaded == Data(repeating: 120, count: 1024 * 1024))
    precondition(api.credentialRevision == 4)
    for size in [256, 1024 * 1024] {
      let response = try await api.upload(
        Data(repeating: 120, count: size), name: "sample.bin", mime: "application/octet-stream")
      precondition(response["proof"].text == "uploaded")
    }
    // Leaving a page retires it while its reads are still starting.
    for _ in 0..<300 {
      guard let page = ChatAPI(grant, origin, drafts: nil) else { preconditionFailure("The loopback grant must be valid") }
      let reads = (0..<4).map { _ in Task.detached { try await page.get("/api/v1/leaving") } }
      await Task.yield()
      page.retire()
      for read in reads { _ = await read.result }
      do {
        _ = try await page.get("/api/v1/comms/mail/accounts")
        preconditionFailure("A retired page must not read")
      } catch is CancellationError {}
    }
    try await checkNativeSession(grant, origin)
  }

  /// The app's own session answers a refusal itself: the page is never asked and never waited for.
  static func checkNativeSession(_ grant: [String: String], _ origin: String) async throws {
    ChatSessionSource.current = ChatSessionSource(
      issued: { $0.hasPrefix("native-") }, renew: { $0 == "native-expired" ? "native-fresh" : nil })
    defer { ChatSessionSource.current = nil }
    func page(_ token: String) -> ChatAPI {
      guard let api = ChatAPI(grant.merging(["token": token]) { _, next in next }, origin, drafts: nil)
      else { preconditionFailure("The loopback grant must be valid") }
      api.authorizationFailed = { preconditionFailure("A bearer of the native session must not ask the page") }
      return api
    }

    let reader = page("native-expired")
    let read = try await reader.get("/api/v1/native/read")
    precondition(read["proof"].text == "native-read" && reader.credentialRevision == 1)

    let write = try await page("native-expired").get("/api/v1/native/write", "POST", ["body": "once"])
    precondition(write["proof"].text == "native-write", "A write refused for its bearer is sent again")

    var lines: [String] = []
    let streamer = page("native-expired")
    let stream = try await streamer.postEventStream("/api/v1/native/stream", ["body": "s"])
    for try await line in stream.lines { lines.append(line) }
    precondition(streamer.isActive && lines.joined().contains("native-stream"), "A stream refused for its bearer is opened again")

    let started = Date()
    do {
      _ = try await page("native-ended").get("/api/v1/native/read")
      preconditionFailure("An ended session must fail its reads")
    } catch let failure as ChatFailure {
      precondition(failure.status == 401)
    }
    precondition(Date().timeIntervalSince(started) < 4, "An ended session must not wait for the page")
  }
}
