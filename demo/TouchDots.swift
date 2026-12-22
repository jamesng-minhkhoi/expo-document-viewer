// Draws a dot under each finger, because simulator recordings do not show touches.
// For recording only: append this file to example/ios/EDVExample/AppDelegate.swift and call
// `TouchDots.install()` at the start of didFinishLaunching.
import UIKit

enum TouchDots {
  static func install() {
    guard let original = class_getInstanceMethod(UIWindow.self, #selector(UIWindow.sendEvent(_:))),
          let replacement = class_getInstanceMethod(UIWindow.self, #selector(UIWindow.touchDots_sendEvent(_:))) else { return }
    method_exchangeImplementations(original, replacement)
  }

  private static var dots: [ObjectIdentifier: UIView] = [:]

  static func track(_ event: UIEvent, in window: UIWindow) {
    for touch in event.touches(for: window) ?? [] {
      let key = ObjectIdentifier(touch)
      switch touch.phase {
      case .began:
        let dot = UIView(frame: CGRect(x: 0, y: 0, width: 46, height: 46))
        dot.center = touch.location(in: window)
        dot.backgroundColor = UIColor(red: 0.17, green: 0.31, blue: 0.72, alpha: 0.35)
        dot.layer.borderColor = UIColor(red: 0.17, green: 0.31, blue: 0.72, alpha: 0.8).cgColor
        dot.layer.borderWidth = 2
        dot.layer.cornerRadius = 23
        dot.layer.zPosition = 10_000
        dot.isUserInteractionEnabled = false
        window.addSubview(dot)
        dots[key] = dot
      case .ended, .cancelled:
        guard let dot = dots.removeValue(forKey: key) else { break }
        UIView.animate(withDuration: 0.35, animations: {
          dot.alpha = 0
          dot.transform = CGAffineTransform(scaleX: 1.5, y: 1.5)
        }, completion: { _ in dot.removeFromSuperview() })
      default:
        dots[key]?.center = touch.location(in: window)
      }
    }
  }
}

extension UIWindow {
  @objc func touchDots_sendEvent(_ event: UIEvent) {
    touchDots_sendEvent(event) // the original
    if event.type == .touches { TouchDots.track(event, in: self) }
  }
}
