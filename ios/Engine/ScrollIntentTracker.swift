import CoreGraphics

public enum ScrollDirection: String {
  case up
  case down
}

public struct ScrollIntent: Equatable {
  public let direction: ScrollDirection
  public let atTop: Bool
  public let atEnd: Bool
}

/// Turns scroll positions into "the reader is heading down / up". Same rules as ScrollIntentTracker.kt; keep them in step.
/// Offsets are in points from the top of the document, already clamped so a rubber-band bounce is not movement.
struct ScrollIntentTracker {
  var downThreshold: CGFloat = 24
  var upThreshold: CGFloat = 12

  private var lastOffset: CGFloat = 0
  /// Signed travel since the last change of direction; positive is down.
  private var travel: CGFloat = 0
  private var reported: ScrollDirection?
  private var wasAtTop = true
  private var wasAtEnd = false

  /// The document or the app moved the page on purpose: forget what was reported.
  mutating func reset(offset: CGFloat, atTop: Bool, atEnd: Bool) {
    reported = nil
    rebase(offset: offset, atTop: atTop, atEnd: atEnd)
  }

  /// The position changed without the reader scrolling (zoom, layout): carry on from here.
  mutating func rebase(offset: CGFloat, atTop: Bool, atEnd: Bool) {
    lastOffset = offset
    travel = 0
    wasAtTop = atTop
    wasAtEnd = atEnd
  }

  mutating func onUserScroll(offset: CGFloat, atTop: Bool, atEnd: Bool) -> ScrollIntent? {
    let delta = offset - lastOffset
    let arrivedAtTop = atTop && !wasAtTop
    let arrivedAtEnd = atEnd && !wasAtEnd
    lastOffset = offset
    wasAtTop = atTop
    wasAtEnd = atEnd
    if delta == 0 || (atTop && atEnd) { return nil } // nothing moved, or the whole document fits on screen

    travel = (travel > 0) == (delta > 0) ? travel + delta : delta
    let direction: ScrollDirection = delta > 0 ? .down : .up
    let crossed = reported != direction && abs(travel) >= (direction == .down ? downThreshold : upThreshold)
    guard crossed || (arrivedAtTop && direction == .up) || (arrivedAtEnd && direction == .down) else { return nil }
    reported = direction
    return ScrollIntent(direction: direction, atTop: atTop, atEnd: atEnd)
  }
}
