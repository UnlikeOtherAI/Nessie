import Foundation

/// Reads what a widget shows now, with the key of its feed. The Home Screen asks this without the app.
struct HomeWidgetReading {
  enum Outcome {
    case fresh(HomeWidgetContent)
    /// The key ended: the person signed out, left the team, or did not open Nessie for weeks. Nothing of what was
    /// read stays on the device then.
    case ended
    /// No connection, or the server could not answer. What the widget last showed stands.
    case later
  }

  let store: HomeWidgetStore
  var session = URLSession(configuration: {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = 20
    configuration.timeoutIntervalForResource = 25
    configuration.httpShouldSetCookies = false
    configuration.urlCache = nil
    return configuration
  }())

  func read(_ record: HomeWidgetRecord) async -> Outcome {
    guard let feed = store.feed(user: record.userID, team: record.teamID) else {
      store.forgetContent(record.id)
      return .ended
    }
    guard let request = Self.request(record.id, feed), let (data, response) = try? await session.data(for: request),
      let status = (response as? HTTPURLResponse)?.statusCode else { return .later }
    if status == 401 {
      store.forgetFeed(user: record.userID, team: record.teamID)
      store.forgetContent(record.id)
      return .ended
    }
    guard status == 200, let json = HomeWidgetJSON(data: data)?["data"], let content = HomeWidgetContent(json)
    else { return .later }
    store.saveContent(json, of: record.id)
    return .fresh(content)
  }

  static func request(_ widget: String, _ feed: HomeWidgetStore.Feed) -> URLRequest? {
    var parts = URLComponents(url: feed.endpoint, resolvingAgainstBaseURL: false)
    parts?.path = "/api/v1/integrations/home-widgets/feed/widgets/" + widget
    parts?.queryItems = [URLQueryItem(name: "timeZone", value: TimeZone.current.identifier)]
    guard let url = parts?.url else { return nil }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
    request.setValue("Bearer " + feed.key, forHTTPHeaderField: "Authorization")
    return request
  }
}
