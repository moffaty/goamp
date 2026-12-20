package com.goamp.app

import android.content.Context
import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform

/** What one yt-dlp run printed, as the desktop executable would. */
data class YtDlpResult(val code: Int, val stdout: String, val stderr: String)

/**
 * yt-dlp running in the embedded Python (Chaquopy), through
 * `src/main/python/goamp_ytdlp.py`. Calls block; run them off the main thread.
 */
object YtDlp {
  @Volatile private var module: PyObject? = null

  private fun module(context: Context): PyObject {
    module?.let { return it }
    synchronized(this) {
      module?.let { return it }
      if (!Python.isStarted()) {
        Python.start(AndroidPlatform(context.applicationContext))
      }
      return Python.getInstance().getModule("goamp_ytdlp").also { module = it }
    }
  }

  /** Runs yt-dlp with `args`; `zipapp` is an updated copy in app storage, or null. */
  fun run(context: Context, args: List<String>, zipapp: String?): YtDlpResult {
    val res = module(context).callAttr("run", args.toTypedArray(), zipapp).asList()
    return YtDlpResult(res[0].toInt(), res[1].toString(), res[2].toString())
  }

  /** The version `run` uses with this `zipapp`. */
  fun version(context: Context, zipapp: String?): String =
    module(context).callAttr("version", zipapp).toString()

  /** Starts Python and imports yt-dlp, so the first search does not wait for it. */
  fun warmUp(context: Context) {
    try {
      version(context, null)
    } catch (e: Throwable) {
      android.util.Log.w("GOAMP", "yt-dlp warm-up failed", e)
    }
  }
}
