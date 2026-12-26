import UIKit
import WebKit
import Capacitor

/// Custom Capacitor bridge controller registering MinPtt's native PttNativePlugin
/// for zero-server direct PTT HTTP and WebSocket connections on iOS & iPadOS.
@objc(AppBridgeViewController)
class AppBridgeViewController: CAPBridgeViewController {
    private func preferredRootFontPx() -> CGFloat {
        // iOS default Dynamic Type .body is 17pt. Map 17pt -> 18.5px root (~1.156x)
        // to match Android WebView readability & Apple HIG body proportions while
        // respecting the user's iOS Text Size setting within safe layout bounds.
        let bodyPt = UIFont.preferredFont(forTextStyle: .body).pointSize
        return min(max(bodyPt + 1.5, 16.5), 21.0)
    }

    private func dynamicTypeScriptSource() -> String {
        let px = String(format: "%.2f", preferredRootFontPx())
        return """
        document.documentElement.setAttribute('data-platform', 'ios');
        document.documentElement.style.setProperty('--ios-root-font-size', '\(px)px');
        """
    }

    private func applyDynamicTypeToWebView() {
        webView?.evaluateJavaScript(dynamicTypeScriptSource(), completionHandler: nil)
    }

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(PttNativePlugin())

        // Inject iOS Dynamic Type root scale at document start (zero FOUC)
        let userScript = WKUserScript(
            source: dynamicTypeScriptSource(),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        webView?.configuration.userContentController.addUserScript(userScript)
        applyDynamicTypeToWebView()

        // Behave like a native iOS app: never pinch-zoom or auto-zoom the webview chrome
        if let scrollView = webView?.scrollView {
            scrollView.bouncesZoom = false
            scrollView.minimumZoomScale = 1.0
            scrollView.maximumZoomScale = 1.0
            scrollView.pinchGestureRecognizer?.isEnabled = false
        }
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory {
            applyDynamicTypeToWebView()
        }
    }
}
