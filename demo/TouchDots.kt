// Draws a dot under each finger in Android recordings, the same as TouchDots.swift on iOS.
// For recording only: append this file to example/android/app/src/main/java/com/edv/example/MainActivity.kt
// and add this override to MainActivity:
//   override fun dispatchTouchEvent(ev: android.view.MotionEvent) = TouchDots.track(this, ev).let { super.dispatchTouchEvent(ev) }
object TouchDots {
  private class Dot(private val density: Float) : android.graphics.drawable.Drawable() {
    var x = 0f
    var y = 0f
    private val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)

    override fun draw(canvas: android.graphics.Canvas) {
      paint.style = android.graphics.Paint.Style.FILL
      paint.color = android.graphics.Color.argb(89 * level / 100, 43, 79, 184)
      canvas.drawCircle(x, y, 23 * density, paint)
      paint.style = android.graphics.Paint.Style.STROKE
      paint.strokeWidth = 2 * density
      paint.color = android.graphics.Color.argb(204 * level / 100, 43, 79, 184)
      canvas.drawCircle(x, y, 23 * density, paint)
    }

    override fun onLevelChange(level: Int): Boolean = true.also { invalidateSelf() }
    override fun setAlpha(alpha: Int) = Unit
    override fun setColorFilter(filter: android.graphics.ColorFilter?) = Unit

    @Deprecated("Deprecated in Java")
    override fun getOpacity() = android.graphics.PixelFormat.TRANSLUCENT
  }

  private var dot: Dot? = null

  fun track(activity: android.app.Activity, event: android.view.MotionEvent) {
    val root = activity.window.decorView
    when (event.actionMasked) {
      android.view.MotionEvent.ACTION_DOWN -> {
        val added = Dot(root.resources.displayMetrics.density)
        added.setBounds(0, 0, root.width, root.height)
        added.level = 100
        root.overlay.add(added)
        dot = added
      }
      android.view.MotionEvent.ACTION_UP, android.view.MotionEvent.ACTION_CANCEL -> {
        val ended = dot ?: return
        dot = null
        android.animation.ValueAnimator.ofInt(100, 0).apply {
          duration = 350
          addUpdateListener {
            ended.level = it.animatedValue as Int
            if (ended.level == 0) root.overlay.remove(ended)
          }
        }.start()
      }
    }
    dot?.let {
      it.x = event.x
      it.y = event.y
      it.invalidateSelf()
    }
  }
}
