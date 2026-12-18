// swift-tools-version: 5.9
import PackageDescription

// NessieUI is the SwiftUI half of @nessie/mobile-ui. The React Native half lives in src/.
// NessieUIGallery shows every component and the example screens; a host app can present it.
let package = Package(
  name: "NessieUI",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "NessieUI", targets: ["NessieUI"]),
    .library(name: "NessieUIGallery", targets: ["NessieUIGallery"]),
  ],
  targets: [
    .target(name: "NessieUI", path: "ios/Sources/NessieUI"),
    .target(name: "NessieUIGallery", dependencies: ["NessieUI"], path: "ios/Sources/NessieUIGallery"),
    .testTarget(
      name: "NessieUITests", dependencies: ["NessieUI", "NessieUIGallery"], path: "ios/Tests/NessieUITests"),
  ]
)
