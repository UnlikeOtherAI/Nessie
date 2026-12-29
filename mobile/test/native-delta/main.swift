import Foundation

@main
@MainActor
struct NativeDeltaLoopbackCheck {
  static func main() async throws {
    let origin = CommandLine.arguments[1]
    ChatReadCache.shared.clearAllDisk()
    defer { ChatReadCache.shared.clearAllDisk() }

    let grant = [
      "owner": "delta-fixture", "path": "/channels",
      "generation": "delta-gen", "userId": "u-delta", "organizationId": "o-delta",
      "teamId": "t-delta", "token": "valid-token",
    ]
    guard let api = ChatAPI(grant, origin, drafts: nil) else {
      preconditionFailure("Delta fixture grant must be valid")
    }
    defer { api.retire() }

    // 1. Channels: full -> 304 -> patch on edit -> corrupted patch auto-recovers via full retry
    let c1 = try await api.get("/api/v1/messaging/channels", forceNetwork: true)
    precondition(c1.items.first?["topic"].text == "v1")
    let c2 = try await api.get("/api/v1/messaging/channels", forceNetwork: true)
    precondition(c2.items.first?["topic"].text == "v1", "304 must return cached value")
    let c3 = try await api.get("/api/v1/messaging/channels", forceNetwork: true)
    precondition(c3.items.first?["topic"].text == "v2 edited", "patch must update edited field")
    let c4 = try await api.get("/api/v1/messaging/channels", forceNetwork: true)
    precondition(c4.items.first?["topic"].text == "v3 recovered", "hash mismatch must auto-recover with full fetch")

    // 2. POST /api/v1/tables/:id/query: full -> 200 {"$d":"nm"} -> patch on cell edit
    let tablePath = "/api/v1/tables/00000000-0000-4000-8000-000000000001/query"
    let t1 = try await api.get(tablePath, "POST", ["filter": "all"], forceNetwork: true)
    precondition(t1.items.first?["score"].count == 10)
    let t2 = try await api.get(tablePath, "POST", ["filter": "all"], forceNetwork: true)
    precondition(t2.items.first?["score"].count == 10, "200 not-modified must preserve cached table query")
    let t3 = try await api.get(tablePath, "POST", ["filter": "all"], forceNetwork: true)
    precondition(t3.items.first?["score"].count == 99, "POST table query patch must apply cell edit")

    // 3. Thread messages X-Nessie-Sync-At + updatedSince/fromCreatedAt delta
    let initial = try await api.pageWithSync("/api/v1/messaging/threads/t1/messages", forceNetwork: true)
    precondition(initial.syncAt == "2026-12-23T10:02:00Z")
    precondition(initial.value["data"].items.count == 2)
    let delta = try await api.pageWithSync(
      "/api/v1/messaging/threads/t1/messages?updatedSince=2026-12-23T10:02:00Z&fromCreatedAt=2026-12-23T10:00:00Z",
      forceNetwork: true
    )
    precondition(delta.syncAt == "2026-12-23T10:06:01Z")
    precondition(delta.value["data"].items.first?["content"].text == "Older edited!")
    precondition(delta.value["data"].items.count == 2)

    // 4. Revoked 403 evicts previously cached resource
    let ok = try await api.get("/api/v1/tasks/projects/p-revoked", forceNetwork: true)
    precondition(ok["id"].text == "p-revoked")
    precondition(api.cachedGet("/api/v1/tasks/projects/p-revoked") != nil)
    do {
      _ = try await api.get("/api/v1/tasks/projects/p-revoked", forceNetwork: true)
      preconditionFailure("Expected 403 on revoked resource")
    } catch let failure as ChatFailure {
      precondition(failure.status == 403)
    }
    precondition(api.cachedGet("/api/v1/tasks/projects/p-revoked") == nil, "403 must evict cached resource")

    // 5. Admin & Finance route ChatAPI NEVER cache or send X-Nessie-Native-Delta
    let adminGrant = grant.merging(["path": "/admin/agents", "adminPage": "agents"]) { _, next in next }
    guard let adminAPI = ChatAPI(adminGrant, origin, drafts: nil) else {
      preconditionFailure("Admin grant must be valid")
    }
    defer { adminAPI.retire() }
    precondition(!adminAPI.allowsDeltaCache)
    _ = try await adminAPI.get("/api/v1/agents", forceNetwork: true, headers: ["X-Test-Expect-No-Delta": "1"])
    precondition(adminAPI.cachedGet("/api/v1/agents") == nil)

    let financeGrant = grant.merging(["path": "/finance/receipts"]) { _, next in next }
    guard let financeAPI = ChatAPI(financeGrant, origin, drafts: nil) else {
      preconditionFailure("Finance grant must be valid")
    }
    defer { financeAPI.retire() }
    precondition(!financeAPI.allowsDeltaCache, "/finance/* screen must never delta-cache")

    // 6. Policy & eviction invariants: 4-part /tasks/:id, non-cacheable ?updatedSince= 404, sensitive routes, epoch fence
    precondition(!ChatReadCache.isCacheable(path: "/api/v1/comms/agent-email/approvals/1/draft"))
    precondition(!ChatReadCache.isCacheable(path: "/api/v1/%66inance/terms"))
    precondition(!ChatReadCache.isCacheable(path: "/api/v1/executors/dev/machines/t3-sessions"))
    precondition(!ChatReadCache.isCacheable(path: "/api/v1/messaging/alerts"))
    precondition(!ChatReadCache.isCacheable(path: "/api/v1/messaging/search?q=hi"))
    precondition(!ChatReadCache.isCacheable(path: "/api/v1/messaging/messages/search?q=hi"))
    precondition(!ChatReadCache.isCacheable(path: "/api/v1/messaging/messages/search/page"))
    precondition(!ChatReadCache.isCacheable(path: "/api/v1/messaging/channels/c1/messages/search?q=hi"))
    precondition(ChatReadCache.isCacheable(path: "/api/v1/messaging/alerts/summary"))
    precondition(ChatReadCache.isCacheable(path: "/api/v1/knowledge/messages/m1/attachments"))
    precondition(ChatReadCache.isCacheable(path: "/api/v1/knowledge/search", method: "POST"))

    let scope = api.cacheScope
    // Back can preview a verified ordinary room in this session. Never confuse a missing
    // answer, a different room, a disk-only response or a previous sign-in with an explicit null.
    let gate = "/api/v1/tasks/threads/thr-9/ticket-work?channelId=room"
    for generation in ["", "other"] {
      ChatReadCache.shared.store(scope: scope, generation: generation, path: gate, value: .object(["data": .null]))
      precondition(api.sessionValue(gate) == nil)
    }
    ChatReadCache.shared.store(scope: scope, generation: api.generation, path: gate, value: .object([:]))
    precondition(api.sessionValue(gate) == nil)
    ChatReadCache.shared.store(scope: scope, generation: api.generation, path: gate, value: .object(["data": .null]))
    precondition(api.sessionValue(gate) == .null)
    precondition(api.sessionValue(gate + "-other") == nil)
    ChatReadCache.shared.evict(scope: scope, path: gate)
    precondition(api.sessionValue(gate) == nil)

    ChatReadCache.shared.store(scope: scope, generation: "g", path: "/api/v1/tasks/t-9/comments", value: .object(["data": .array([])]))
    ChatReadCache.shared.evictSubtree(scope: scope, path: "/api/v1/tasks/t-9")
    precondition(ChatReadCache.shared.record(scope: scope, path: "/api/v1/tasks/t-9/comments") == nil, "4-part /tasks/:id must evict child routes")

    ChatReadCache.shared.store(scope: scope, generation: "g", path: "/api/v1/messaging/threads/thr-9/messages", value: .object(["data": .array([])]))
    ChatReadCache.shared.evictSubtree(scope: scope, path: "/api/v1/messaging/threads/thr-9/messages?updatedSince=2026-01-01T00:00:00Z")
    precondition(ChatReadCache.shared.record(scope: scope, path: "/api/v1/messaging/threads/thr-9/messages") == nil, "non-cacheable delta 404 must evict thread transcript")

    let staleEpoch = ChatReadCache.shared.currentEpoch()
    ChatReadCache.shared.clearAllDisk()
    ChatReadCache.shared.store(
      scope: scope, generation: "g", path: "/api/v1/agents", value: .object(["data": .array([])]), expectedEpoch: staleEpoch
    )
    precondition(ChatReadCache.shared.record(scope: scope, path: "/api/v1/agents") == nil, "stale epoch must not repopulate after wipe")
  }
}
