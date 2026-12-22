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
  }
}
