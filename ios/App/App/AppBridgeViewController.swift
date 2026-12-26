import UIKit
import Capacitor

/// Custom Capacitor bridge controller registering MinPtt's native PttNativePlugin
/// for zero-server direct PTT HTTP and WebSocket connections on iOS & iPadOS.
@objc(AppBridgeViewController)
class AppBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(PttNativePlugin())
    }
}
