package com.goamp.app

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.wifi.WifiManager
import android.os.PowerManager
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

/**
 * Foreground service (type mediaPlayback) that keeps GOAMP's process, and so
 * the WebView that plays the audio, running while something plays. Its media
 * session gives the notification, the lock screen, headset and Bluetooth
 * buttons (design Decision 3). Media3 promotes it to the foreground while the
 * player reports it is playing and lets it go when paused.
 */
@UnstableApi
class PlaybackService : MediaSessionService() {
  companion object {
    @Volatile var instance: PlaybackService? = null
      private set
  }

  private var session: MediaSession? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var wifiLock: WifiManager.WifiLock? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
    val open = PendingIntent.getActivity(
      this,
      0,
      Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    session = MediaSession.Builder(this, PlaybackBridge.player)
      .setSessionActivity(open)
      .build()
      // Nothing binds to the service (the page talks to the plugin), so hand
      // the session to the service ourselves: only added sessions get the
      // media notification and the foreground promotion.
      .also { addSession(it) }
    onPlayingChanged(PlaybackBridge.player.isPlayingNow)
  }

  override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

  /**
   * Between two tracks nothing plays for a few seconds while the next stream
   * URL resolves; with the screen off the CPU would sleep there and autoplay
   * would stall. Hold the CPU and Wi-Fi only while playing.
   */
  fun onPlayingChanged(playing: Boolean) {
    if (playing) {
      if (wakeLock == null) {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "goamp:playback").apply {
          setReferenceCounted(false)
          acquire()
        }
      }
      if (wifiLock == null) {
        val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        @Suppress("DEPRECATION")
        wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "goamp:playback").apply {
          setReferenceCounted(false)
          acquire()
        }
      }
    } else {
      wakeLock?.release()
      wakeLock = null
      wifiLock?.release()
      wifiLock = null
    }
  }

  /**
   * The app was swiped away from recents. That destroys the activity and the
   * WebView the audio plays in, so there is nothing left to keep alive.
   */
  override fun onTaskRemoved(rootIntent: Intent?) {
    PlaybackBridge.stopService()
  }

  override fun onDestroy() {
    onPlayingChanged(false)
    session?.release()
    session = null
    instance = null
    PlaybackBridge.serviceStopped()
    super.onDestroy()
  }
}
