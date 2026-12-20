import UIKit

@main
struct AvatarMemoryCheck {
  static func main() {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let size = CGSize(width: 4096, height: 3072)
    let data = UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.8) {
      $0.fill(CGRect(origin: .zero, size: size))
    }
    guard let image = ChatAvatarImages.downsample(data, maxPixelSize: 144) else {
      fatalError("Unable to decode avatar")
    }
    precondition(image.size == CGSize(width: 144, height: 108))
    let bytes = ChatAvatarImages.pixelCost(image)
    precondition(bytes <= 128 * 1024)
    precondition(ChatAvatarImages.downsample(Data(), maxPixelSize: 144) == nil)
    print("4096x3072 JPEG decoded to 144x108, \(bytes) bytes of bitmap storage")
  }
}
