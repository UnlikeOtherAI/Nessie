import UIKit
import XCTest

final class NativeClientsPadTests: ClientsFixtureCase {
    private var web: XCUIElement { app.webViews.firstMatch }
    private var clientsMenu: XCUIElement { app.descendants(matching: .any)["nessie.interface.menu.clients"].firstMatch }

    override func setUpWithError() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Requires iPad")
        try launchFixture(.landscapeLeft)
        let landscape = NSPredicate { [self] _, _ in app.frame.width > app.frame.height }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: landscape, evaluatedWith: app)], timeout: 20), .completed)
    }

    private func showQueueRow(_ row: XCUIElement, beside dashboard: XCUIElement) {
        _ = row.waitForExistence(timeout: 10)
        // Scroll the detail column without disturbing either navigation column.
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.8))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.45))
        for _ in 0..<12 {
            if row.exists && row.isHittable { break }
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(row.exists && row.isHittable, app.debugDescription)
        XCTAssertTrue(dashboard.isHittable, app.debugDescription)
        XCTAssertGreaterThan(row.frame.midX, dashboard.frame.maxX)
    }

    func testBeforeSplitDashboard() {
        let clients = web.links["Clients"].firstMatch
        let dashboard = web.links["Dashboard"].firstMatch
        XCTAssertTrue(clients.waitForExistence(timeout: 90), app.debugDescription)
        clients.tap()
        XCTAssertTrue(dashboard.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertGreaterThan(dashboard.frame.midX, clients.frame.midX)
        dashboard.tap()
        let row = web.links.matching(NSPredicate(format: "label CONTAINS %@", "Casey Morgan")).firstMatch
        showQueueRow(row, beside: dashboard)
        XCTAssertFalse(page.exists)
        capture("clients-dashboard-ipad-landscape-before")
    }

    func testSplitDashboard() throws {
        let dashboard = clientsMenu.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] %@", "Dashboard")).firstMatch
        XCTAssertTrue(dashboard.waitForExistence(timeout: 90), app.debugDescription)
        dashboard.tap()
        XCTAssertTrue(page.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertFalse(web.descendants(matching: .any)[pageID].exists)
        let row = page.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Casey Morgan")).firstMatch
        showQueueRow(row, beside: dashboard)
        capture("clients-dashboard-ipad-landscape-after")
        row.tap()
        let receipt = "Fixture receipt " + (try fixture().marker)
        let message = page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", receipt)).firstMatch
        showQueueRow(message, beside: dashboard)
        dashboard.tap()
        showQueueRow(row, beside: dashboard)
    }
}
