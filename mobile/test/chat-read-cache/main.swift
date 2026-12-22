import Foundation

func checkChatReadCache() {
  let cache = ChatReadCache()
  let projects: ChatValue = .object(["data": .array([.object(["id": .string("p1")])])])

  // Stores and serves fresh values within the freshness window.
  cache.store(generation: "gen-a", path: "/api/v1/tasks/projects", value: projects, now: 100)
  precondition(cache.cachedGet(generation: "gen-a", path: "/api/v1/tasks/projects") == projects["data"])
  precondition(cache.freshPage(generation: "gen-a", path: "/api/v1/tasks/projects", now: 102) == projects)
  precondition(cache.freshPage(generation: "gen-a", path: "/api/v1/tasks/projects", now: 105) == nil)
  // Stale cached value remains available for instant frame-0 hydration while refreshing.
  precondition(cache.cachedGet(generation: "gen-a", path: "/api/v1/tasks/projects") == projects["data"])

  // Team generation isolation.
  precondition(cache.cachedGet(generation: "gen-b", path: "/api/v1/tasks/projects") == nil)

  // Mutations mark prior reads stale for that generation only.
  cache.store(generation: "gen-b", path: "/api/v1/tasks/projects", value: projects, now: 100)
  cache.noteMutation(generation: "gen-a", now: 101)
  precondition(cache.freshPage(generation: "gen-a", path: "/api/v1/tasks/projects", now: 102) == nil)
  precondition(cache.freshPage(generation: "gen-b", path: "/api/v1/tasks/projects", now: 102) == projects)

  // Privacy-sensitive Finance and auth/stream endpoints are never cached.
  cache.store(generation: "gen-a", path: "/api/v1/finance/terms/status", value: projects, now: 100)
  cache.store(generation: "gen-a", path: "/api/auth/refresh", value: projects, now: 100)
  cache.store(generation: "gen-a", path: "/api/v1/messaging/events/stream", value: projects, now: 100)
  precondition(cache.cachedPage(generation: "gen-a", path: "/api/v1/finance/terms/status") == nil)
  precondition(cache.cachedPage(generation: "gen-a", path: "/api/auth/refresh") == nil)
  precondition(cache.cachedPage(generation: "gen-a", path: "/api/v1/messaging/events/stream") == nil)

  // Scope retirement and clear wipe cached reads.
  cache.retire("gen-a")
  precondition(cache.cachedPage(generation: "gen-a", path: "/api/v1/tasks/projects") == nil)
  precondition(cache.cachedPage(generation: "gen-b", path: "/api/v1/tasks/projects") == projects)
  cache.clear()
  precondition(cache.cachedPage(generation: "gen-b", path: "/api/v1/tasks/projects") == nil)

  print("Chat read cache checks passed")
}

checkChatReadCache()
