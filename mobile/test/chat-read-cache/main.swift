import Foundation

struct GoldenFixture: Decodable {
  struct CanonicalVector: Decodable {
    let name: String
    let value: ChatValue
    let canonical: String
    let sha256: String
  }
  struct DeltaVector: Decodable {
    let name: String
    let base: ChatValue
    let patch: ChatValue
    let target: ChatValue
    let baseHash: String
    let targetHash: String
  }
  let version: Int
  let canonical: [CanonicalVector]
  let deltas: [DeltaVector]
}

func checkGoldenVectors() {
  let thisFile = URL(fileURLWithPath: #filePath)
  let fixtureURL = thisFile.deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("fixtures/native-delta-vectors.json")
  let data = try! Data(contentsOf: fixtureURL)
  let fixture = try! JSONDecoder().decode(GoldenFixture.self, from: data)
  precondition(fixture.canonical.count >= 5)
  precondition(fixture.deltas.count >= 8)

  for vec in fixture.canonical {
    let actualJson = NativeDeltaCodec.canonicalJSON(vec.value)
    precondition(actualJson == vec.canonical, "canonical mismatch for \(vec.name): \(actualJson) != \(vec.canonical)")
    let actualHash = NativeDeltaCodec.canonicalHash(vec.value)
    precondition(actualHash == vec.sha256, "sha256 mismatch for \(vec.name): \(actualHash) != \(vec.sha256)")
  }
  for vec in fixture.deltas {
    precondition(NativeDeltaCodec.canonicalHash(vec.base) == vec.baseHash, "baseHash mismatch for \(vec.name)")
    guard let applied = NativeDeltaCodec.applyDelta(base: vec.base, patch: vec.patch) else {
      preconditionFailure("applyDelta returned nil for \(vec.name)")
    }
    precondition(applied == vec.target, "applyDelta value mismatch for \(vec.name)")
    precondition(NativeDeltaCodec.canonicalHash(applied) == vec.targetHash, "targetHash mismatch for \(vec.name)")
  }

  let sampleHash = fixture.canonical[0].sha256
  precondition(NativeDeltaCodec.parseEtagHash("W/\"nd1-\(sampleHash)\"") == sampleHash)
  precondition(NativeDeltaCodec.parseEtagHash("\"nd1-\(sampleHash)-gzip\"") == sampleHash)
  precondition(NativeDeltaCodec.parseEtagHash("w/\"nd1-\(sampleHash)-br\"") == sampleHash)
  precondition(NativeDeltaCodec.parseEtagHash("\"7\"") == nil)
}

func checkPolicy() {
  let allowed: [(String, String)] = [
    ("GET", "/api/v1/messaging/channels"),
    ("GET", "/api/v1/messaging/alerts/summary"),
    ("GET", "/api/v1/tasks/projects"),
    ("POST", "/api/v1/tables/00000000-0000-4000-8000-000000000001/query"),
    ("POST", "/api/v1/knowledge/search"),
    ("GET", "/api/v1/knowledge/messages/00000000-0000-4000-8000-000000000001/attachments"),
    ("GET", "/api/v1/comms/conversations"),
    ("GET", "/api/v1/comms/calendar/team-week?week=2026-12-21"),
    ("GET", "/api/v1/executors/dev/work"),
    ("GET", "/api/v1/integrations/dashboards"),
  ]
  for (method, path) in allowed {
    precondition(NativeDeltaPolicy.isCacheable(path: path, method: method), "expected cacheable: \(method) \(path)")
  }

  let denied: [(String, String)] = [
    ("GET", "/api/v1/finance/terms/status"),
    ("GET", "/api/v1/admin/overview"),
    ("GET", "/api/v1/billing/summary"),
    ("GET", "/api/v1/billing-platform/admin/overview"),
    ("GET", "/api/v1/ops/health"),
    ("GET", "/api/v1/audit-log"),
    ("GET", "/api/v1/comms/mail/accounts"),
    ("GET", "/api/v1/gmail/accounts"),
    ("GET", "/api/v1/integrations/deeptest/runs"),
    ("GET", "/api/v1/executors/00000000-0000-4000-8000-000000000001/coding-sessions"),
    ("GET", "/api/v1/dev/builds"),
    ("GET", "/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001/public-link"),
    ("GET", "/api/v1/knowledge/pages/00000000-0000-4000-8000-000000000001/live-draft"),
    ("GET", "/api/auth/refresh"),
    ("GET", "/api/v1/messaging/events/stream"),
    ("GET", "/api/v1/messaging/search?q=hi"),
    ("GET", "/api/v1/messaging/threads/t1/messages?updatedSince=2026-12-23T00:00:00Z"),
    ("GET", "/api/v1/comms/conversations/c1/messages?afterSeq=5"),
    ("POST", "/api/v1/tasks"),
  ]
  for (method, path) in denied {
    precondition(!NativeDeltaPolicy.isCacheable(path: path, method: method), "expected denied: \(method) \(path)")
  }
}

func checkChatReadCacheAndDiskPersistence() {
  let tempDir = FileManager.default.temporaryDirectory
    .appendingPathComponent("nessie-ios-read-cache-\(UUID().uuidString)", isDirectory: true)
  defer { try? FileManager.default.removeItem(at: tempDir) }

  let cache = ChatReadCache(diskDirectory: tempDir)
  let projects: ChatValue = .object(["data": .array([.object(["id": .string("p1"), "name": .string("Alpha")])])])
  let scopeA = "https://t1.org.nessie.works|u1|o1|t1"
  let scopeB = "https://t2.org.nessie.works|u1|o1|t2"

  // Stores and serves fresh values within the freshness window.
  cache.store(generation: "gen-a", path: "/api/v1/tasks/projects", value: projects, now: 100)
  precondition(cache.cachedGet(generation: "gen-a", path: "/api/v1/tasks/projects") == projects["data"])
  precondition(cache.freshPage(generation: "gen-a", path: "/api/v1/tasks/projects", now: 102) == projects)
  precondition(cache.freshPage(generation: "gen-a", path: "/api/v1/tasks/projects", now: 105) == nil)
  precondition(cache.cachedGet(generation: "gen-a", path: "/api/v1/tasks/projects") == projects["data"])

  // Team generation isolation and mutation invalidation.
  precondition(cache.cachedGet(generation: "gen-b", path: "/api/v1/tasks/projects") == nil)
  cache.store(generation: "gen-b", path: "/api/v1/tasks/projects", value: projects, now: 100)
  cache.noteMutation(generation: "gen-a", now: 101)
  precondition(cache.freshPage(generation: "gen-a", path: "/api/v1/tasks/projects", now: 102) == nil)
  precondition(cache.freshPage(generation: "gen-b", path: "/api/v1/tasks/projects", now: 102) == projects)

  // Persistent disk round-trip across simulated cold launch with ETag + deltaBase + syncAt.
  let hash = NativeDeltaCodec.canonicalHash(projects)
  cache.store(
    scope: scopeA, generation: "gen-a", path: "/api/v1/tasks/projects",
    value: projects, etag: "W/\"nd1-\(hash)\"", deltaBase: "base-1", contentHash: hash,
    syncAt: "2026-12-23T22:00:00.000Z", now: 200
  )
  cache.store(
    scope: scopeA, generation: "gen-a", path: "/api/v1/tasks/projects/p1/boards",
    value: projects, etag: "W/\"nd1-\(hash)\"", deltaBase: "base-2", contentHash: hash, now: 200
  )
  let projectsB: ChatValue = .object(["data": .array([.object(["id": .string("p2")])])])
  cache.store(
    scope: scopeB, generation: "gen-b", path: "/api/v1/tasks/projects",
    value: projectsB,
    etag: "W/\"nd1-\(hash)\"", deltaBase: "base-b", contentHash: hash, now: 200
  )
  cache.flushDiskForTesting()

  // New cache instance simulates cold app launch (empty RAM, reads from disk).
  let relaunched = ChatReadCache(diskDirectory: tempDir)
  let hydrated = relaunched.record(scope: scopeA, path: "/api/v1/tasks/projects")
  precondition(hydrated?.value == projects)
  precondition(hydrated?.deltaBase == "base-1")
  precondition(hydrated?.syncAt == "2026-12-23T22:00:00.000Z")
  precondition(relaunched.record(scope: scopeB, path: "/api/v1/tasks/projects")?.deltaBase == "base-b")

  // Subtree eviction removes resource + children only in scopeA.
  relaunched.evictSubtree(scope: scopeA, path: "/api/v1/tasks/projects/p1")
  relaunched.flushDiskForTesting()
  precondition(relaunched.record(scope: scopeA, path: "/api/v1/tasks/projects/p1/boards") == nil)
  precondition(relaunched.record(scope: scopeB, path: "/api/v1/tasks/projects") != nil)

  // retire() keeps disk (routine 401 before renewal); retireScope() wipes disk (failed renewal).
  relaunched.retire("gen-a")
  precondition(relaunched.record(scope: scopeA, path: "/api/v1/tasks/projects") != nil)
  relaunched.retireScope(scopeA, generation: "gen-a")
  relaunched.flushDiskForTesting()
  precondition(relaunched.record(scope: scopeA, path: "/api/v1/tasks/projects") == nil)
  precondition(relaunched.record(scope: scopeB, path: "/api/v1/tasks/projects") != nil)

  // clearAllDisk() wipes every scope (sign-out).
  relaunched.clearAllDisk()
  relaunched.flushDiskForTesting()
  precondition(relaunched.record(scope: scopeB, path: "/api/v1/tasks/projects") == nil)

  // keepOnly() leaves the signed-in person's teams. What another account or a lost team had read goes
  // from memory and disk, and a late answer cannot put it back.
  let spelled = ChatReadCache.scope(origin: "https://t1.org.nessie.works", user: "u1", organization: "o1", team: "t1")
  precondition(spelled == scopeA)
  let path = "/api/v1/tasks/projects"
  let shared = ChatReadCache(diskDirectory: tempDir)
  shared.store(scope: scopeA, generation: "gen-a", path: path, value: projects, now: 300)
  shared.store(scope: scopeB, generation: "gen-b", path: path, value: projectsB, now: 300)
  shared.flushDiskForTesting()
  // A cold start that opens team A: B was read in an earlier run and is only on disk.
  let next = ChatReadCache(diskDirectory: tempDir)
  let late = next.currentEpoch()
  next.keepOnly([scopeA])
  precondition(next.record(scope: scopeA, path: path)?.value == projects)
  precondition(next.record(scope: scopeB, path: path) == nil)
  next.store(scope: scopeB, generation: "gen-b", path: path, value: projectsB, now: 400)
  next.store(scope: scopeA, generation: "gen-a", path: path, value: projectsB, now: 400, expectedEpoch: late)
  next.flushDiskForTesting()
  precondition(next.record(scope: scopeB, path: path) == nil)
  precondition(next.record(scope: scopeA, path: path)?.value == projects)
  let reopened = ChatReadCache(diskDirectory: tempDir)
  precondition(reopened.record(scope: scopeB, path: path) == nil)
  precondition(reopened.record(scope: scopeA, path: path)?.value == projects)
  // Nobody is signed in.
  next.keepOnly([])
  precondition(ChatReadCache(diskDirectory: tempDir).record(scope: scopeA, path: path) == nil)

  // Privacy-sensitive Finance, Admin, and auth/stream endpoints are never cached.
  cache.store(scope: scopeA, generation: "gen-a", path: "/api/v1/finance/terms/status", value: projects, now: 100)
  cache.store(scope: scopeA, generation: "gen-a", path: "/api/v1/admin/overview", value: projects, now: 100)
  cache.store(scope: scopeA, generation: "gen-a", path: "/api/auth/refresh", value: projects, now: 100)
  cache.store(scope: scopeA, generation: "gen-a", path: "/api/v1/messaging/events/stream", value: projects, now: 100)
  precondition(cache.record(scope: scopeA, path: "/api/v1/finance/terms/status") == nil)
  precondition(cache.record(scope: scopeA, path: "/api/v1/admin/overview") == nil)
  precondition(cache.record(scope: scopeA, path: "/api/auth/refresh") == nil)
  precondition(cache.record(scope: scopeA, path: "/api/v1/messaging/events/stream") == nil)

  // Mutation timestamp tracking stays per-generation for DevSnapshots fresh-window invalidation
  precondition(cache.lastMutationTime(generation: "gen-dev") == nil)
  cache.noteMutation(generation: "gen-dev", now: 420.5)
  precondition(cache.lastMutationTime(generation: "gen-dev") == 420.5)
  precondition(cache.lastMutationTime(generation: "gen-other") == nil)

  print("Chat read cache, golden vectors, policy, and disk persistence checks passed")
}

checkGoldenVectors()
checkPolicy()
checkChatReadCacheAndDiskPersistence()

func checkSharedReadCancellation() async {
  let first = UUID()
  let second = UUID()
  let operation = Task<Int, Error> { 7 }
  let shared = ChatReadTask(operation, reader: first)
  precondition(shared.join(second))

  let departed = Task {
    withUnsafeCurrentTask { $0?.cancel() }
    return try await shared.value(for: first)
  }
  if case .success = await departed.result { preconditionFailure("A canceled reader received a value") }
  precondition(!operation.isCancelled, "A remaining reader keeps the operation alive")
  let received = try? await shared.value(for: second)
  precondition(received == 7)

  let onlyReader = UUID()
  let abandonedOperation = Task<Int, Error> {
    try await Task.sleep(for: .seconds(1))
    return 9
  }
  let abandoned = ChatReadTask(abandonedOperation, reader: onlyReader)
  let canceled = Task {
    withUnsafeCurrentTask { $0?.cancel() }
    return try await abandoned.value(for: onlyReader)
  }
  if case .success = await canceled.result { preconditionFailure("The last canceled reader received a value") }
  precondition(abandonedOperation.isCancelled, "The last reader cancels the underlying operation")
  if case .success = await abandonedOperation.result { preconditionFailure("The abandoned operation completed") }
  precondition(!abandoned.join(UUID()), "A new reader must start a fresh operation")
}

await checkSharedReadCancellation()
