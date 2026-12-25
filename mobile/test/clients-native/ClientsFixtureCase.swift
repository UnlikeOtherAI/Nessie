import UIKit
import XCTest

class ClientsFixtureCase: InstalledAppCase {
    var page: XCUIElement { element("nessie.native.clients") }
    /// The list of the Clients section: a screen of its own on iPhone, the leading column on iPad.
    var clientsMenu: XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format:
            "(identifier == 'nessie.interface.navigation' OR identifier BEGINSWITH 'nessie.interface.menu.')"
                + " AND label == 'Clients'"
        )).firstMatch
    }

    struct FixtureState: Decodable {
        struct FirstEmail: Decodable {
            let attempts: Int
            let refused: Int
            let mismatches: Int
            let originalKey: String?
        }
        let reads: [String]
        let dashboardQueueReads: Int
        let marker: String
        let replies: Int
        let denied: Bool
        let markedRead: Bool
        let previews: Int
        let staleWrites: Int
        let outboxBody: String
        let firstEmail: FirstEmail
    }

    func fixture(_ action: String? = nil) throws -> FixtureState {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:6517/__clients-fixture")!)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let action {
            request.httpMethod = "POST"
            request.setValue(action, forHTTPHeaderField: "X-Clients-Fixture")
        }
        let done = expectation(description: "loopback Clients fixture")
        var result: Result<FixtureState, Error>?
        URLSession.shared.dataTask(with: request) { data, response, error in
            result = Result {
                if let error { throw error }
                guard (response as? HTTPURLResponse)?.statusCode == 200, let data else {
                    throw NSError(domain: "NativeClientsFixture", code: 1)
                }
                return try JSONDecoder().decode(FixtureState.self, from: data)
            }
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 15)
        return try XCTUnwrap(result).get()
    }

    func launchFixture(_ orientation: UIDeviceOrientation) throws {
        continueAfterFailure = false
        app.terminate()
        _ = try fixture("reset")
        XCUIDevice.shared.orientation = orientation
        launchApp()
    }

    func launchApp() { launchSignedIn(["-AppleInterfaceStyle", "Light"]) }

    func nativePage() -> XCUIElement {
        XCTAssertTrue(page.waitForExistence(timeout: 20), app.debugDescription)
        return page
    }

    /// The app read this address below `/api/v1/comms/`: its path, and what its query has to name.
    func assertRead(_ path: String, _ query: String = "", file: StaticString = #filePath, line: UInt = #line) throws {
        let reads = try fixture().reads
        let found = reads.contains { ($0 == path || $0.hasPrefix(path + "?")) && (query.isEmpty || $0.contains(query)) }
        XCTAssertTrue(found, path + " " + query + "\n" + reads.joined(separator: "\n"), file: file, line: line)
    }

    func assertDashboardQueueSettles(at count: Int) throws {
        XCTAssertEqual(try fixture().dashboardQueueReads, count)
        // Keep the rendered rows visible across several SwiftUI layout cycles.
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 1))
        XCTAssertEqual(try fixture().dashboardQueueReads, count)
    }
}
