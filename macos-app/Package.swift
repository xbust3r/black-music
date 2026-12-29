// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "BlackMusic",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "BlackMusic", targets: ["BlackMusic"])
    ],
    targets: [
        .executableTarget(
            name: "BlackMusic",
            path: "Sources/BlackMusic",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
                .linkedFramework("AVFoundation"),
                .linkedFramework("MediaPlayer")
            ]
        )
    ]
)
