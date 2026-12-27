package com.goamp.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.media3.common.util.UnstableApi

/**
 * Glue between the page (through [GoampPlugin]) and Android's media machinery:
 * the stand-in player the media session shows, the playback service that
 * keeps the process in the foreground, and "becoming noisy" (headphones
 * unplugged). Everything runs on the main thread.
 *
 * Audio focus is not handled here: the WebView's own media code
 * (Chromium's AudioFocusDelegate) requests focus when the `<audio>` element
 * starts, pauses it on a loss (another player, a call), ducks it on a
 * can-duck loss and resumes it when a transient loss ends. A second request
 * from the app would take focus away from the WebView and pause the music.
 * The page sees those pauses as ordinary `pause`/`play` events of the element.
 */
@UnstableApi
object PlaybackBridge {
  private const val TAG = "GOAMP"
  private val main = Handler(Looper.getMainLooper())

  private lateinit var app: Context
  /** Sends a media action ("play", "pause", "next", "prev") to the page. */
  @Volatile var actionSink: ((String) -> Unit)? = null

  val player: WebViewPlayer by lazy { WebViewPlayer { action -> sendAction(action) } }

  private var serviceRunning = false
  private var noisyRegistered = false

  fun init(context: Context) {
    app = context.applicationContext
  }

  private fun sendAction(action: String) {
    actionSink?.invoke(action) ?: Log.w(TAG, "media action $action with no page listening")
  }

  /** The page's latest state: start or update the service. */
  fun update(state: NowPlaying) = main.post {
    player.update(state)
    if (state.playing) {
      registerNoisy()
      if (!serviceRunning) {
        serviceRunning = true
        // startService, not startForegroundService: the page only starts
        // playback while the app is in front (or the service already runs),
        // and the media session promotes the service to the foreground itself
        // once the player reports it is playing.
        try {
          app.startService(Intent(app, PlaybackService::class.java))
        } catch (e: IllegalStateException) {
          serviceRunning = false
          Log.w(TAG, "cannot start the playback service", e)
        }
      }
    } else {
      unregisterNoisy()
    }
    PlaybackService.instance?.onPlayingChanged(state.playing)
  }

  /** Called when the notification is dismissed while paused, or the task is removed. */
  fun stopService() = main.post {
    unregisterNoisy()
    player.update(null)
    PlaybackService.instance?.stopSelf()
    serviceRunning = false
  }

  internal fun serviceStopped() {
    serviceRunning = false
  }

  // --- headphones unplugged ---

  private val noisyReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY && player.isPlayingNow) {
        sendAction("pause")
      }
    }
  }

  private fun registerNoisy() {
    if (noisyRegistered) return
    ContextCompat.registerReceiver(
      app,
      noisyReceiver,
      IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
      ContextCompat.RECEIVER_NOT_EXPORTED,
    )
    noisyRegistered = true
  }

  private fun unregisterNoisy() {
    if (!noisyRegistered) return
    app.unregisterReceiver(noisyReceiver)
    noisyRegistered = false
  }
}
