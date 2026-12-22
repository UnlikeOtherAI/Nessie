import Foundation

extension ChatAPI {
  /// Synchronously reads the last cached `data` payload for this generation and API path
  /// so screens can paint immediately on revisit and refresh in the background.
  func cachedGet(_ path: String) -> ChatValue? {
    ChatReadCache.shared.cachedGet(generation: generation, path: path)
  }

  func cachedPage(_ path: String) -> ChatValue? {
    ChatReadCache.shared.cachedPage(generation: generation, path: path)
  }

  func resolveCachedRead(path: String, method: String, body: [String: Any]?) -> ChatValue? {
    guard method == "GET", body == nil else { return nil }
    return ChatReadCache.shared.freshPage(generation: generation, path: path)
  }

  func recordExchange(path: String, method: String, body: [String: Any]?, decoded: ChatValue) {
    if method == "GET", body == nil {
      ChatReadCache.shared.store(generation: generation, path: path, value: decoded)
    } else if method != "GET" {
      ChatReadCache.shared.noteMutation(generation: generation)
    }
  }

  func evictReadFailure(path: String, status: Int) {
    if status == 401 {
      ChatReadCache.shared.retire(generation)
    } else if status == 403 || status == 404 {
      ChatReadCache.shared.evict(generation: generation, path: path)
    }
  }
}
