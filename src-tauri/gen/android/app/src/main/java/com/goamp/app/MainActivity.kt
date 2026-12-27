package com.goamp.app

import android.graphics.Color
import android.os.Bundle
import android.os.SystemClock
import android.view.ViewTreeObserver
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private val bars by lazy { BarsDrawable(resources.displayMetrics.density) }
  private var drawn = false

  /** The page says what is next to the bars (src/phone/bars.ts). */
  fun setBarColors(top: Int, bottom: Int, strip: BarsDrawable.Strip?) {
    drawn = true // the player is laid out by then
    bars.set(top, bottom, strip)
    // Dark icons on a light skin.
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = ColorUtils.calculateLuminance(top) > 0.4
      isAppearanceLightNavigationBars = ColorUtils.calculateLuminance(bottom) > 0.4
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Until the page tells the colors: light icons on black bars.
    val dark = SystemBarStyle.dark(Color.TRANSPARENT)
    enableEdgeToEdge(dark, dark)
    // Back with no GOAMP window open sends the app to the background, as a
    // music player should, instead of finishing the activity (which also stops
    // playback). Added first, so it has the lowest priority: the app plugin's
    // handler, there while the page listens for back, still comes first.
    onBackPressedDispatcher.addCallback(object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        moveTaskToBack(true)
      }
    })
    super.onCreate(savedInstanceState)
    // Edge-to-edge draws the WebView under the status and navigation bars;
    // keep the player out from under them and the camera cutout.
    val content = findViewById<android.view.View>(android.R.id.content)
    content.background = bars
    // The start picture stays until there is a player to show, 4 s at most.
    val since = SystemClock.uptimeMillis()
    content.viewTreeObserver.addOnPreDrawListener(object : ViewTreeObserver.OnPreDrawListener {
      override fun onPreDraw(): Boolean {
        if (!drawn && SystemClock.uptimeMillis() - since < 4000) return false
        content.viewTreeObserver.removeOnPreDrawListener(this)
        return true
      }
    })
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val edges = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
      bars.setHeights(edges.top, edges.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
