package com.goamp.app

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable

/** Black, with a strip of its own color behind each system bar. */
class BarsDrawable : Drawable() {
  private val paint = Paint()
  private var top = Color.BLACK
  private var bottom = Color.BLACK
  private var topHeight = 0
  private var bottomHeight = 0

  fun setColors(top: Int, bottom: Int) {
    this.top = top
    this.bottom = bottom
    invalidateSelf()
  }

  fun setHeights(top: Int, bottom: Int) {
    topHeight = top
    bottomHeight = bottom
    invalidateSelf()
  }

  override fun draw(canvas: Canvas) {
    canvas.drawColor(Color.BLACK)
    val b = bounds
    strip(canvas, top, b.top, b.top + topHeight)
    strip(canvas, bottom, b.bottom - bottomHeight, b.bottom)
  }

  private fun strip(canvas: Canvas, color: Int, from: Int, to: Int) {
    paint.color = color
    canvas.drawRect(bounds.left.toFloat(), from.toFloat(), bounds.right.toFloat(), to.toFloat(), paint)
  }

  override fun setAlpha(alpha: Int) {}

  override fun setColorFilter(filter: ColorFilter?) {}

  @Deprecated("Deprecated in Java")
  override fun getOpacity(): Int = PixelFormat.OPAQUE
}
