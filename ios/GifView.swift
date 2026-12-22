import ExpoModulesCore
import ImageIO
import UIKit

/// Plays a GIF with pinch and double-tap zoom. The system decodes frames as they are needed.
final class GifView: ExpoView, UIScrollViewDelegate {
  let onReady = EventDispatcher()
  let onScaleChange = EventDispatcher()
  let onTap = EventDispatcher()
  let onFail = EventDispatcher()

  private let scroll = UIScrollView()
  private let imageView = UIImageView()
  private var insets = UIEdgeInsets.zero
  private var uri: String?
  private var token = 0

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .white
    scroll.delegate = self
    scroll.maximumZoomScale = 4
    scroll.showsHorizontalScrollIndicator = false
    scroll.showsVerticalScrollIndicator = false
    scroll.contentInsetAdjustmentBehavior = .never
    imageView.contentMode = .scaleAspectFit
    imageView.isAccessibilityElement = true
    imageView.accessibilityTraits = .image
    scroll.addSubview(imageView)
    addSubview(scroll)
    let double = UITapGestureRecognizer(target: self, action: #selector(doubleTapped))
    double.numberOfTapsRequired = 2
    let single = UITapGestureRecognizer(target: self, action: #selector(tapped))
    single.require(toFail: double)
    scroll.addGestureRecognizer(double)
    scroll.addGestureRecognizer(single)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let frame = bounds.inset(by: insets)
    guard scroll.frame != frame else { return }
    scroll.zoomScale = 1
    scroll.frame = frame
    imageView.frame = CGRect(origin: .zero, size: frame.size)
    scroll.contentSize = frame.size
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { cancel() } else if imageView.image == nil, let uri = uri { play(uri) }
  }

  func setSourceUri(_ next: String?) {
    guard let next = next, next != uri else { return }
    uri = next
    play(next)
  }

  func setContentInsets(_ value: [String: Double]?) {
    insets = UIEdgeInsets(top: value?["top"] ?? 0, left: value?["left"] ?? 0, bottom: value?["bottom"] ?? 0, right: value?["right"] ?? 0)
    setNeedsLayout()
  }

  func setMaxScale(_ value: Double?) { scroll.maximumZoomScale = max(1, value ?? 4) }
  func setLabel(_ value: String?) { imageView.accessibilityLabel = value }
  func setHint(_ value: String?) { imageView.accessibilityHint = value }

  private func cancel() {
    token += 1
    imageView.image = nil
  }

  private func play(_ uri: String) {
    cancel()
    let mine = token
    let started = CACurrentMediaTime()
    guard let url = try? PdfSignatureSniffer.resolveFileURL(uri) else { return }
    let status = CGAnimateImageAtURLWithBlock(url as CFURL, nil) { [weak self] _, frame, stop in
      guard let self = self, self.token == mine else {
        stop.pointee = true
        return
      }
      let first = self.imageView.image == nil
      self.imageView.image = UIImage(cgImage: frame)
      if first { self.onReady(["uri": uri, "ms": (CACurrentMediaTime() - started) * 1000]) }
    }
    if status != noErr { onFail(["code": ViewerErrorCode.corrupt.rawValue, "message": "Picture could not be read"]) }
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

  func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
    onScaleChange(["scale": Double(scale)])
  }

  @objc private func tapped(_ g: UITapGestureRecognizer) {
    let p = g.location(in: self)
    onTap(["x": Double(p.x), "y": Double(p.y)])
  }

  @objc private func doubleTapped(_ g: UITapGestureRecognizer) {
    if scroll.zoomScale > 1.01 {
      scroll.setZoomScale(1, animated: true)
      return
    }
    let p = g.location(in: imageView)
    let size = CGSize(width: scroll.bounds.width / 2, height: scroll.bounds.height / 2)
    scroll.zoom(to: CGRect(x: p.x - size.width / 2, y: p.y - size.height / 2, width: size.width, height: size.height), animated: true)
  }
}
