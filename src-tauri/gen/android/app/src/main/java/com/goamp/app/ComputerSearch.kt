package com.goamp.app

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Handler
import android.os.Looper
import java.net.Inet4Address

data class Computer(val id: String, val name: String, val host: String, val port: Int)

/**
 * One search for computers that announce GOAMP's phone remote
 * (`src/lan_remote/`): a few seconds, then it stops and costs no battery.
 */
class ComputerSearch(context: Context) {
  private val nsd = context.getSystemService(Context.NSD_SERVICE) as NsdManager
  private val main = Handler(Looper.getMainLooper())
  private val found = LinkedHashMap<String, Computer>()

  // Android resolves one service at a time. All of this runs on the main thread.
  private val waiting = ArrayDeque<NsdServiceInfo>()
  private var resolving = false
  private var over = false

  fun run(done: (List<Computer>) -> Unit) {
    val listener = object : NsdManager.DiscoveryListener {
      override fun onServiceFound(info: NsdServiceInfo) {
        main.post {
          waiting.add(info)
          resolveNext()
        }
      }
      override fun onServiceLost(info: NsdServiceInfo) {}
      override fun onDiscoveryStarted(type: String) {}
      override fun onDiscoveryStopped(type: String) {}
      override fun onStartDiscoveryFailed(type: String, code: Int) {}
      override fun onStopDiscoveryFailed(type: String, code: Int) {}
    }
    main.post {
      try {
        nsd.discoverServices("_goamp-remote._tcp", NsdManager.PROTOCOL_DNS_SD, listener)
      } catch (e: Exception) {
        over = true
        done(emptyList())
        return@post
      }
      main.postDelayed({
        over = true
        // Throws when the search never started.
        try { nsd.stopServiceDiscovery(listener) } catch (_: IllegalArgumentException) {}
        done(found.values.toList())
      }, 4000)
    }
  }

  private fun resolveNext() {
    if (resolving || over) return
    val next = waiting.removeFirstOrNull() ?: return
    resolving = true
    @Suppress("DEPRECATION")
    nsd.resolveService(next, object : NsdManager.ResolveListener {
      override fun onServiceResolved(info: NsdServiceInfo) {
        main.post {
          val id = info.attributes["id"]?.toString(Charsets.UTF_8)
          val host = info.host
          if (id != null && host is Inet4Address) {
            found[id] = Computer(id, info.serviceName, host.hostAddress ?: "", info.port)
          }
          resolving = false
          resolveNext()
        }
      }
      override fun onResolveFailed(info: NsdServiceInfo, code: Int) {
        main.post {
          resolving = false
          resolveNext()
        }
      }
    })
  }
}
