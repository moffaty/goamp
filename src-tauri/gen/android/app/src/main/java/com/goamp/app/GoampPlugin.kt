package com.goamp.app

import android.app.Activity
import android.content.ContentValues
import android.graphics.Color
import android.util.Base64
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.media3.common.util.UnstableApi
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.util.concurrent.Executors

@InvokeArg
class YtDlpArgs {
  lateinit var args: List<String>
  var zipapp: String? = null
}

@InvokeArg
class MediaStateArgs {
  var title: String = ""
  var artist: String = ""
  var artwork: String? = null
  var playing: Boolean = false
  var positionMs: Long? = null
  var durationMs: Long? = null
}

@InvokeArg
class MediaWatchArgs {
  lateinit var channel: Channel
}

@InvokeArg
class BarColorsArgs {
  lateinit var top: String
  lateinit var bottom: String
  var strip: String? = null
  var scale: Int = 1
  var edge: String? = null
}

@InvokeArg
class ExportArgs {
  lateinit var path: String
}

/**
 * GOAMP's Android plugin, registered from Rust (`src/mobile.rs`): yt-dlp in
 * the embedded Python, the media session state, and exporting downloads to
 * the shared Music folder.
 */
@UnstableApi
@TauriPlugin
class GoampPlugin(private val activity: Activity) : Plugin(activity) {
  /** yt-dlp runs can take seconds and several may overlap. */
  private val workers = Executors.newCachedThreadPool()

  override fun load(webView: WebView) {
    PlaybackBridge.init(activity)
    workers.execute { YtDlp.warmUp(activity) }
  }

  @Command
  fun ytdlp(invoke: Invoke) {
    val args = invoke.parseArgs(YtDlpArgs::class.java)
    workers.execute {
      try {
        val res = YtDlp.run(activity, args.args, args.zipapp)
        invoke.resolve(JSObject().apply {
          put("code", res.code)
          put("stdout", res.stdout)
          put("stderr", res.stderr)
        })
      } catch (e: Throwable) {
        invoke.reject("yt-dlp failed to run: ${e.message ?: e}")
      }
    }
  }

  /** Colors behind the clock and behind the navigation bar. */
  @Command
  fun barColors(invoke: Invoke) {
    val a = invoke.parseArgs(BarColorsArgs::class.java)
    activity.runOnUiThread {
      try {
        val skin = a.strip?.let { Base64.decode(it, Base64.DEFAULT) }?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
        val strip = if (skin?.width == 50 && skin.height == 20) BarsDrawable.Strip(skin, a.scale.coerceIn(1, 20), Color.parseColor(a.edge ?: a.top)) else null
        (activity as? MainActivity)?.setBarColors(Color.parseColor(a.top), Color.parseColor(a.bottom), strip)
        invoke.resolve()
      } catch (e: IllegalArgumentException) {
        invoke.reject("bar colors: ${e.message}")
      }
    }
  }

  /** The yt-dlp version bundled in the APK, without loading Python. */
  @Command
  fun ytdlpBundled(invoke: Invoke) {
    invoke.resolve(JSObject().apply { put("version", BuildConfig.YTDLP_VERSION) })
  }

  @Command
  fun mediaState(invoke: Invoke) {
    val a = invoke.parseArgs(MediaStateArgs::class.java)
    PlaybackBridge.update(
      NowPlaying(a.title, a.artist, a.artwork, a.playing, a.positionMs, a.durationMs)
    )
    invoke.resolve()
  }

  /** Rust passes a channel once; media actions from Android go through it. */
  @Command
  fun mediaWatch(invoke: Invoke) {
    val channel = invoke.parseArgs(MediaWatchArgs::class.java).channel
    PlaybackBridge.actionSink = { action ->
      channel.send(JSObject().apply { put("action", action) })
    }
    invoke.resolve()
  }

  /** Computers in this network that a phone may ask to control. */
  @Command
  fun findComputers(invoke: Invoke) {
    ComputerSearch(activity).run { found ->
      val list = JSArray()
      found.forEach {
        list.put(JSObject().apply {
          put("id", it.id)
          put("name", it.name)
          put("host", it.host)
          put("port", it.port)
        })
      }
      invoke.resolve(JSObject().apply { put("found", list) })
    }
  }

  @Command
  fun deviceName(invoke: Invoke) {
    invoke.resolve(JSObject().apply { put("name", Build.MODEL) })
  }

  /** Copies a downloaded track into the shared Music/GOAMP folder. */
  @Command
  fun exportToMusic(invoke: Invoke) {
    val path = invoke.parseArgs(ExportArgs::class.java).path
    workers.execute {
      try {
        invoke.resolve(JSObject().apply { put("location", export(File(path))) })
      } catch (e: Throwable) {
        invoke.reject("Export failed: ${e.message ?: e}")
      }
    }
  }

  private fun export(src: File): String {
    require(src.isFile) { "${src.name} is not there any more" }
    val name = exportName(src.name)
    val mime = audioMime(File(name).extension)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val resolver = activity.contentResolver
      val values = ContentValues().apply {
        put(MediaStore.Audio.Media.DISPLAY_NAME, name)
        put(MediaStore.Audio.Media.MIME_TYPE, mime)
        put(MediaStore.Audio.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MUSIC}/GOAMP")
        put(MediaStore.Audio.Media.IS_PENDING, 1)
      }
      val collection = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
      val uri = resolver.insert(collection, values) ?: error("MediaStore refused the file")
      try {
        resolver.openOutputStream(uri)!!.use { out -> src.inputStream().use { it.copyTo(out) } }
        values.clear()
        values.put(MediaStore.Audio.Media.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
      } catch (e: Throwable) {
        resolver.delete(uri, null, null)
        throw e
      }
      return "Music/GOAMP/$name"
    }
    // Android 8–9: the shared folder needs WRITE_EXTERNAL_STORAGE.
    @Suppress("DEPRECATION")
    val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC), "GOAMP")
    dir.mkdirs()
    val dest = File(dir, name)
    src.copyTo(dest, overwrite = true)
    return dest.absolutePath
  }
}

/**
 * The name a download gets in Music. MediaStore's audio collection takes only
 * audio types and knows no audio/webm, and .webm and .mp4 read as video, so
 * those audio-only files get the audio extension of the same container:
 * WebM is a subset of Matroska (.mka), and .m4a is audio in MP4.
 */
internal fun exportName(name: String): String {
  val dot = name.lastIndexOf('.')
  if (dot < 0) return name
  val base = name.substring(0, dot)
  return when (name.substring(dot + 1).lowercase()) {
    "webm" -> "$base.mka"
    "mp4" -> "$base.m4a"
    else -> name
  }
}

/** The audio MIME type for a file extension, as MediaStore accepts it. */
internal fun audioMime(ext: String): String = when (ext.lowercase()) {
  "mka" -> "audio/x-matroska"
  "opus", "ogg" -> "audio/ogg"
  "m4a", "aac" -> "audio/mp4"
  "mp3" -> "audio/mpeg"
  "wav" -> "audio/x-wav"
  "flac" -> "audio/flac"
  else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
    ?.takeIf { it.startsWith("audio/") } ?: "audio/mpeg"
}
