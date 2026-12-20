package com.goamp.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** "Export to Music" names and types: MediaStore's audio collection takes only audio types. */
@RunWith(AndroidJUnit4::class)
class ExportTest {
  @Test
  fun webmAndMp4GetTheirAudioExtension() {
    assertEquals("a - b.mka", exportName("a - b.webm"))
    assertEquals("a.m4a", exportName("a.mp4"))
    assertEquals("a.mp3", exportName("a.mp3"))
    assertEquals("noext", exportName("noext"))
  }

  @Test
  fun everyExportedTypeIsAudio() {
    for (ext in listOf("mka", "opus", "ogg", "m4a", "mp3", "wav", "flac", "xyz")) {
      assertTrue("$ext -> ${audioMime(ext)}", audioMime(ext).startsWith("audio/"))
    }
    assertEquals("audio/x-matroska", audioMime("mka"))
  }
}
