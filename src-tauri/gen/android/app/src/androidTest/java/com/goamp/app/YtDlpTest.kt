package com.goamp.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * yt-dlp in the embedded Python answers like the desktop executable
 * (android-build task 2.2). The search test needs the network.
 *
 * Run: `./gradlew connectedUniversalDebugAndroidTest` from `src-tauri/gen/android`
 * with an emulator or phone attached.
 */
@RunWith(AndroidJUnit4::class)
class YtDlpTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext

  @Test
  fun versionIsTheBundledOne() {
    val res = YtDlp.run(context, listOf("--version"), null)
    assertEquals(res.stderr, 0, res.code)
    assertEquals(BuildConfig.YTDLP_VERSION, res.stdout.trim())
  }

  @Test
  fun searchReturnsOneResult() {
    val res = YtDlp.run(
      context,
      listOf("ytsearch1:twenty one pilots", "--dump-json", "--flat-playlist", "--no-warnings"),
      null,
    )
    assertEquals(res.stderr, 0, res.code)
    val lines = res.stdout.lines().filter { it.isNotBlank() }
    assertEquals(1, lines.size)
    val entry = JSONObject(lines[0])
    assertTrue(entry.getString("id").isNotEmpty())
    assertTrue(entry.getString("title").isNotEmpty())
  }

  @Test
  fun badArgumentsFailWithAnExitCode() {
    val res = YtDlp.run(context, listOf("--no-such-option"), null)
    assertEquals(2, res.code)
    assertTrue(res.stderr, res.stderr.contains("no such option"))
  }

  @Test
  fun concurrentRunsKeepTheirOutputApart() {
    val results = arrayOfNulls<YtDlpResult>(4)
    val threads = (0 until 4).map { i ->
      Thread { results[i] = YtDlp.run(context, listOf("--version"), null) }
    }
    threads.forEach { it.start() }
    threads.forEach { it.join() }
    results.forEach { assertEquals(BuildConfig.YTDLP_VERSION, it!!.stdout.trim()) }
  }
}
