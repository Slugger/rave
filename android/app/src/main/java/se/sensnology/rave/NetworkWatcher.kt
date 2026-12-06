package se.sensnology.rave

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.util.Log
import se.sensnology.rave.core.NetworkInfo

/**
 * Follows the default network (registerDefaultNetworkCallback) and reports changes that are worth
 * a new try to load Rave: another network, another kind of network under a VPN, validated now, or
 * other DNS servers. Callbacks come on [handler]'s thread. Started and stopped with the activity.
 */
class NetworkWatcher(
    context: Context,
    private val handler: Handler,
    private val onChange: (info: NetworkInfo?, reason: String) -> Unit,
) {
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    private var registered = false
    private var network: Network? = null
    private var info: NetworkInfo? = null

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = update(network, "available")

        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) = update(network, "capabilities")

        override fun onLinkPropertiesChanged(network: Network, lp: LinkProperties) = update(network, "link properties")

        override fun onLost(network: Network) {
            if (network != this@NetworkWatcher.network) return
            this@NetworkWatcher.network = null
            info = null
            Log.i(TAG, "Network: default network lost")
            onChange(null, "lost")
        }
    }

    fun start() {
        if (registered) return
        try {
            cm.registerDefaultNetworkCallback(callback, handler)
            registered = true
        } catch (e: RuntimeException) {
            // Too many callbacks or no permission: the app works, only without automatic retries.
            Log.w(TAG, "Network: cannot watch the default network: ${e.javaClass.simpleName}")
        }
    }

    fun stop() {
        if (!registered) return
        registered = false
        try {
            cm.unregisterNetworkCallback(callback)
        } catch (_: IllegalArgumentException) {
            // Not registered after all.
        }
        network = null
        info = null
    }

    /** The default network now (for binding the app's own reachability probe to it). */
    fun activeNetwork(): Network? = cm.activeNetwork

    /** The default network for the error screen and the log. */
    fun describe(): String = (info ?: read(cm.activeNetwork))?.describe() ?: "no network"

    private fun update(network: Network, event: String) {
        val now = read(network) ?: return
        val changed = network != this.network || now.isChangeFrom(info)
        val previous = info
        this.network = network
        info = now
        if (!changed) return
        Log.i(TAG, "Network ($event): ${now.describe()}" + (previous?.let { " (was ${it.describe()})" } ?: ""))
        onChange(now, event)
    }

    private fun read(network: Network?): NetworkInfo? {
        if (network == null) return null
        val caps = cm.getNetworkCapabilities(network) ?: return null
        val lp = cm.getLinkProperties(network)
        return NetworkInfo(
            wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
            cellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
            ethernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET),
            vpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
            validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
            dnsServers = lp?.dnsServers?.mapNotNull { it.hostAddress } ?: emptyList(),
        )
    }

    private companion object {
        const val TAG = "Rave"
    }
}
