package com.goamp.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.drawable.Drawable
import kotlin.math.min

/**
 * Black, with a strip of its own color behind each system bar. Behind the
 * clock the skin's header can go on upwards (src/phone/bars.ts).
 */
class BarsDrawable(private val density: Float) : Drawable() {
  /** The header's corner and tile side by side, and the plates' outline. */
  class Strip(val skin: Bitmap, val scale: Int, val edge: Int)

  private var skin: Strip? = null
  // Skin pixels stay sharp.
  private val pixels = Paint().apply { isFilterBitmap = false; isAntiAlias = false }
  private val paint = Paint()
  private var top = Color.BLACK
  private var bottom = Color.BLACK
  private var topHeight = 0
  private var bottomHeight = 0

  fun set(top: Int, bottom: Int, strip: Strip?) {
    skin = strip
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
    val s = skin
    if (s == null) strip(canvas, top, b.top, b.top + topHeight) else header(canvas, s)
    strip(canvas, bottom, b.bottom - bottomHeight, b.bottom)
  }

  /** The header's picture above the page's own, its upper edge pulled up to the top. */
  private fun header(canvas: Canvas, s: Strip) {
    if (topHeight == 0) return
    canvas.save()
    canvas.clipRect(bounds.left, bounds.top, bounds.right, bounds.top + topHeight)
    val k = s.scale
    val from = bounds.top + topHeight - 20 * k
    fun part(column: Int, x: Int, mirror: Boolean = false) {
      canvas.save()
      if (mirror) canvas.scale(-1f, 1f, x + 12.5f * k, 0f)
      if (from > bounds.top) canvas.drawBitmap(s.skin, Rect(column, 0, column + 25, 1), Rect(x, bounds.top, x + 25 * k, from), pixels)
      canvas.drawBitmap(s.skin, Rect(column, 0, column + 25, 20), Rect(x, from, x + 25 * k, from + 20 * k), pixels)
      canvas.restore()
    }
    // As in the page: tiles from the right, corners over them.
    var x = bounds.right - 50 * k
    while (x > bounds.left) { part(25, x); x -= 25 * k }
    part(0, bounds.left)
    part(0, bounds.right - 25 * k, mirror = true)
    val width = bounds.width()
    plate(canvas, s, bounds.left + 5 * k, bounds.left + min(width * 0.38f, 150 * density).toInt())
    plate(canvas, s, bounds.right - min(width * 0.28f, 110 * density).toInt(), bounds.right - 5 * k)
    canvas.restore()
  }

  private fun plate(canvas: Canvas, s: Strip, left: Int, right: Int) {
    val half = min(topHeight / 2f - density, 13 * density)
    val middle = bounds.top + topHeight / 2f
    paint.color = s.edge
    canvas.drawRect(left.toFloat(), middle - half, right.toFloat(), middle + half, paint)
    paint.color = top
    canvas.drawRect(left + density, middle - half + density, right - density, middle + half - density, paint)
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
