package com.goamp.app

import android.net.Uri
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.SimpleBasePlayer
import androidx.media3.common.util.UnstableApi
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture

/** What the page reports about the player: the current track and whether it plays. */
data class NowPlaying(
  val title: String,
  val artist: String,
  val artwork: String?,
  val playing: Boolean,
  val positionMs: Long?,
  val durationMs: Long?,
)

/**
 * The audio plays in the WebView, so the media session gets a stand-in player:
 * its state is what the page reports through the plugin, and the commands the
 * notification, lock screen and headset send to it go back to the page as
 * media actions ("play", "pause", "next", "prev"), which the player already
 * handles for desktop media keys.
 */
@UnstableApi
class WebViewPlayer(private val onAction: (String) -> Unit) :
  SimpleBasePlayer(Looper.getMainLooper()) {

  private var now: NowPlaying? = null
  private var positionAtMs: Long = 0
  private var positionSetAt: Long = 0

  /** Called on the main thread with the page's latest state. */
  fun update(next: NowPlaying?) {
    now = next
    positionAtMs = next?.positionMs ?: 0
    positionSetAt = android.os.SystemClock.elapsedRealtime()
    invalidateState()
  }

  val isPlayingNow: Boolean get() = now?.playing == true

  override fun getState(): State {
    val commands = Player.Commands.Builder()
      .addAll(
        Player.COMMAND_PLAY_PAUSE,
        Player.COMMAND_STOP,
        Player.COMMAND_SEEK_TO_NEXT,
        Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
        Player.COMMAND_SEEK_TO_PREVIOUS,
        Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
        Player.COMMAND_GET_CURRENT_MEDIA_ITEM,
        Player.COMMAND_GET_METADATA,
        Player.COMMAND_GET_TIMELINE,
      )
      .build()
    val state = State.Builder().setAvailableCommands(commands)
    val track = now ?: return state.setPlaybackState(Player.STATE_IDLE).build()

    val meta = MediaMetadata.Builder()
      .setTitle(track.title)
      .setArtist(track.artist)
      .setDisplayTitle(track.title)
    track.artwork?.takeIf { it.startsWith("http") }?.let { meta.setArtworkUri(Uri.parse(it)) }
    val item = MediaItemData.Builder("current")
      .setMediaItem(MediaItem.Builder().setMediaId("current").build())
      .setMediaMetadata(meta.build())
      .apply { track.durationMs?.takeIf { it > 0 }?.let { setDurationUs(it * 1000) } }
      .build()

    val elapsed = if (track.playing) {
      android.os.SystemClock.elapsedRealtime() - positionSetAt
    } else {
      0
    }
    return state
      .setPlaylist(listOf(item))
      .setCurrentMediaItemIndex(0)
      // One item standing for the whole GOAMP playlist: "repeat all" makes it
      // its own next and previous item, so next/previous are never no-ops
      // and reach handleSeek, which hands them to the page.
      .setRepeatMode(Player.REPEAT_MODE_ALL)
      .setPlaybackState(Player.STATE_READY)
      .setPlayWhenReady(track.playing, Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
      .setContentPositionMs(positionAtMs + elapsed)
      .build()
  }

  override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> {
    now = now?.copy(playing = playWhenReady)
    onAction(if (playWhenReady) "play" else "pause")
    return Futures.immediateVoidFuture()
  }

  override fun handleSeek(
    mediaItemIndex: Int,
    positionMs: Long,
    seekCommand: Int,
  ): ListenableFuture<*> {
    when (seekCommand) {
      Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> onAction("next")
      Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> onAction("prev")
    }
    return Futures.immediateVoidFuture()
  }

  /** The notification was dismissed (only possible while paused): stop the service. */
  override fun handleStop(): ListenableFuture<*> {
    onAction("pause")
    now = null
    PlaybackBridge.stopService()
    return Futures.immediateVoidFuture()
  }
}
