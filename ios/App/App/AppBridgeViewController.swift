import UIKit
import Capacitor

/// Custom Capacitor bridge controller registering MinPtt's native PttNativePlugin
/// for zero-server direct PTT HTTP and WebSocket connections on iOS & iPadOS.
class AppBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(PttNativePlugin())
    }
}
