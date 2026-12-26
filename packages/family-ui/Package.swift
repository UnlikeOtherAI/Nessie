// swift-tools-version: 5.9
import PackageDescription

// NessieFamilyUI is the SwiftUI half of @nessie/family-ui, the family's design system. It stands
// on NessieUI: the shared components take the family's shape and colours from `famAppearance`.
let package = Package(
  name: "NessieFamilyUI",
  platforms: [.iOS(.v17)],
  products: [.library(name: "NessieFamilyUI", targets: ["NessieFamilyUI"])],
  dependencies: [.package(path: "../mobile-ui")],
  targets: [
    .target(
      name: "NessieFamilyUI", dependencies: [.product(name: "NessieUI", package: "mobile-ui")],
      path: "ios/Sources/NessieFamilyUI"),
    .testTarget(
      name: "NessieFamilyUITests", dependencies: ["NessieFamilyUI"], path: "ios/Tests/NessieFamilyUITests"),
  ]
)
