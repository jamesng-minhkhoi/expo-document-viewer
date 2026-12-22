package expo.modules.documentviewer.engine

import kotlin.math.abs

enum class ScrollDirection(val wireName: String) { UP("up"), DOWN("down") }

data class ScrollIntent(val direction: ScrollDirection, val atTop: Boolean, val atEnd: Boolean)

/**
 * Turns scroll positions into "the reader is heading down / up". Same rules as ScrollIntentTracker.swift; keep them in step.
 * Offsets are in dp from the top of the document.
 */
internal class ScrollIntentTracker {
  var downThreshold = 24f
  var upThreshold = 12f

  private var lastOffset = 0f

  /** Signed travel since the last change of direction; positive is down. */
  private var travel = 0f
  private var reported: ScrollDirection? = null
  private var wasAtTop = true
  private var wasAtEnd = false

  /** The document or the app moved the page on purpose: forget what was reported. */
  fun reset(offset: Float, atTop: Boolean, atEnd: Boolean) {
    reported = null
    rebase(offset, atTop, atEnd)
  }

  /** The position changed without the reader scrolling (zoom, layout): carry on from here. */
  fun rebase(offset: Float, atTop: Boolean, atEnd: Boolean) {
    lastOffset = offset
    travel = 0f
    wasAtTop = atTop
    wasAtEnd = atEnd
  }

  fun onUserScroll(offset: Float, atTop: Boolean, atEnd: Boolean): ScrollIntent? {
    val delta = offset - lastOffset
    val arrivedAtTop = atTop && !wasAtTop
    val arrivedAtEnd = atEnd && !wasAtEnd
    lastOffset = offset
    wasAtTop = atTop
    wasAtEnd = atEnd
    if (delta == 0f || (atTop && atEnd)) return null // nothing moved, or the whole document fits on screen

    travel = if ((travel > 0) == (delta > 0)) travel + delta else delta
    val direction = if (delta > 0) ScrollDirection.DOWN else ScrollDirection.UP
    val threshold = if (direction == ScrollDirection.DOWN) downThreshold else upThreshold
    val crossed = reported != direction && abs(travel) >= threshold
    val arrived = (arrivedAtTop && direction == ScrollDirection.UP) || (arrivedAtEnd && direction == ScrollDirection.DOWN)
    if (!crossed && !arrived) return null
    reported = direction
    return ScrollIntent(direction, atTop, atEnd)
  }
}
