import UIKit
import WebKit
import Capacitor

/// Custom Capacitor bridge controller registering MinPtt's native PttNativePlugin
/// for zero-server direct PTT HTTP and WebSocket connections on iOS & iPadOS.
@objc(AppBridgeViewController)
class AppBridgeViewController: CAPBridgeViewController {
    private var dynamicTypeUserScript: WKUserScript?
    private var scrollOffsetObservation: NSKeyValueObservation?
    private var keyboardObserversRegistered = false

    deinit {
        scrollOffsetObservation?.invalidate()
        scrollOffsetObservation = nil
        NotificationCenter.default.removeObserver(self)
    }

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
        (function() {
          var apply = function() {
            if (!document.documentElement) return false;
            document.documentElement.setAttribute('data-platform', 'ios');
            document.documentElement.setAttribute('data-native-keyboard', 'ios');
            document.documentElement.style.setProperty('--ios-root-font-size', '\(px)px');
            return true;
          };
          if (!apply()) {
            document.addEventListener('DOMContentLoaded', apply, { once: true });
          }
        })();
        """
    }

    private func installDynamicTypeUserScript() {
        guard let ucc = webView?.configuration.userContentController else { return }
        let newScript = WKUserScript(
            source: dynamicTypeScriptSource(),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        if let previous = dynamicTypeUserScript {
            let preserved = ucc.userScripts.filter { $0 !== previous }
            ucc.removeAllUserScripts()
            for script in preserved {
                ucc.addUserScript(script)
            }
        }
        ucc.addUserScript(newScript)
        dynamicTypeUserScript = newScript
    }

    private func applyDynamicTypeToWebView() {
        webView?.evaluateJavaScript(dynamicTypeScriptSource(), completionHandler: nil)
    }

    private func registerKeyboardObservers() {
        guard !keyboardObserversRegistered else { return }
        keyboardObserversRegistered = true
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleKeyboardWillChangeFrame(_:)),
            name: UIResponder.keyboardWillChangeFrameNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleKeyboardWillHide(_:)),
            name: UIResponder.keyboardWillHideNotification,
            object: nil
        )
    }

    @objc private func handleKeyboardWillChangeFrame(_ notification: Notification) {
        guard let endFrame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else {
            return
        }
        let converted = view.convert(endFrame, from: nil)
        let rawHeight = max(0, view.bounds.maxY - converted.minY)
        let maxHeight = max(0, view.bounds.height * 0.75)
        let kbHeight = min(rawHeight, maxHeight)
        applyKeyboardHeightToWebView(kbHeight)
    }

    @objc private func handleKeyboardWillHide(_ notification: Notification) {
        applyKeyboardHeightToWebView(0)
    }

    private func applyKeyboardHeightToWebView(_ rawHeight: CGFloat) {
        let kbHeight = rawHeight > 0.5 ? rawHeight : 0
        let formatted = kbHeight > 0 ? String(format: "%.1f", kbHeight) : "0"
        let isOpen = kbHeight > 0 ? "true" : "false"

        webView?.scrollView.setContentOffset(.zero, animated: false)

        let script = """
        (function() {
          if (!document.documentElement) return;
          document.documentElement.setAttribute('data-native-keyboard', 'ios');
          document.documentElement.style.setProperty('--keyboard-height', '\(formatted)px');
          document.documentElement.setAttribute('data-keyboard-open', '\(isOpen)');
          window.scrollTo(0, 0);
        })();
        """
        webView?.evaluateJavaScript(script, completionHandler: nil)
    }

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(PttNativePlugin())

        // Inject iOS Dynamic Type root scale & native keyboard marker at document start (zero FOUC)
        installDynamicTypeUserScript()
        applyDynamicTypeToWebView()
        #if DEBUG
        installSimulatorBootstrapUserScriptIfNeeded()
        #endif

        // Behave like a native iOS app: never pinch-zoom, auto-zoom, or shift the outer WKWebView scroll view
        if let scrollView = webView?.scrollView {
            scrollView.bouncesZoom = false
            scrollView.minimumZoomScale = 1.0
            scrollView.maximumZoomScale = 1.0
            scrollView.pinchGestureRecognizer?.isEnabled = false
            scrollView.isScrollEnabled = false
            scrollView.bounces = false
            scrollView.contentInsetAdjustmentBehavior = .never
            scrollOffsetObservation?.invalidate()
            scrollOffsetObservation = scrollView.observe(\.contentOffset, options: [.new]) { [weak scrollView] _, change in
                guard let scrollView = scrollView, let offset = change.newValue else { return }
                if abs(offset.y) > 0.5 || abs(offset.x) > 0.5 {
                    scrollView.contentOffset = .zero
                }
            }
        }

        registerKeyboardObservers()
    }

    #if DEBUG
    /// Debug-only helper allowing `scripts/capture-appstore-screenshots.mjs` to launch
    /// specific routes/themes in iOS Simulator without altering Release builds.
    private func installSimulatorBootstrapUserScriptIfNeeded() {
        let env = ProcessInfo.processInfo.environment
        let simHash = env["MINPTT_SIM_HASH"] ?? ""
        let simTheme = env["MINPTT_SIM_THEME"] ?? ""
        let simAction = env["MINPTT_SIM_ACTION"] ?? ""
        let simFavorites = env["MINPTT_SIM_FAVORITES"] ?? ""
        guard !simHash.isEmpty || !simTheme.isEmpty || !simAction.isEmpty || !simFavorites.isEmpty else {
            return
        }
        guard let ucc = webView?.configuration.userContentController else { return }

        let payload: [String: Any] = [
            "hash": simHash,
            "theme": simTheme,
            "action": simAction,
            "favorites": simFavorites
                .split(separator: ",")
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
        ]
        guard let jsonData = try? JSONSerialization.data(withJSONObject: payload, options: []),
              let jsonText = String(data: jsonData, encoding: .utf8) else {
            return
        }

        let source = """
        (function() {
          var cfg = \(jsonText);
          try {
            var key = 'minptt_state_v1';
            var raw = window.localStorage.getItem(key);
            var parsed = raw ? JSON.parse(raw) : {};
            if (!parsed || typeof parsed !== 'object') parsed = {};
            if (!parsed.settings || typeof parsed.settings !== 'object') parsed.settings = {};
            if (cfg.theme) {
              parsed.settings.theme = cfg.theme;
            }
            parsed.settings.over18Confirmed = false;
            parsed.settings.autoLoadImages = true;
            if (Array.isArray(cfg.favorites) && cfg.favorites.length > 0) {
              parsed.favorites = cfg.favorites;
            }
            window.localStorage.setItem(key, JSON.stringify(parsed));
            if (cfg.theme && document.documentElement) {
              document.documentElement.setAttribute('data-theme', cfg.theme);
            }
          } catch (e) {}

          if (cfg.hash) {
            try {
              window.location.hash = cfg.hash;
            } catch (e) {}
          }

          if (cfg.action) {
            var runAction = function() {
              var tries = 0;
              var timer = window.setInterval(function() {
                tries += 1;
                if (tries > 80) {
                  window.clearInterval(timer);
                  return;
                }
                if (cfg.action === 'tab:boards' || cfg.action === 'tab:settings' || cfg.action === 'tab:hot') {
                  var labelMap = { 'tab:boards': '看板', 'tab:settings': '設定', 'tab:hot': '熱門' };
                  var wanted = labelMap[cfg.action];
                  var navBtns = document.querySelectorAll('nav button, [role="tablist"] button, button');
                  for (var i = 0; i < navBtns.length; i++) {
                    var txt = (navBtns[i].textContent || '').trim();
                    if (txt === wanted) {
                      navBtns[i].click();
                      window.clearInterval(timer);
                      return;
                    }
                  }
                } else if (cfg.action === 'boardMode:on') {
                  var btn = document.querySelector('[data-testid="reader-board-mode-toggle"], button[aria-label*="看板模式"], button[title*="看板模式"]');
                  if (btn) {
                    var pressed = btn.getAttribute('aria-pressed') === 'true' || (btn.textContent || '').indexOf('閱讀') >= 0;
                    if (!pressed) {
                      btn.click();
                    }
                    window.clearInterval(timer);
                    return;
                  }
                } else if (cfg.action === 'scrollPushes') {
                  var articleEl = document.querySelector('article');
                  if (articleEl && articleEl.parentElement && articleEl.parentElement.scrollHeight > 900) {
                    articleEl.parentElement.scrollTop = Math.min(480, Math.round(articleEl.parentElement.scrollHeight * 0.42));
                    window.clearInterval(timer);
                    return;
                  }
                }
              }, 250);
            };
            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', runAction, { once: true });
            } else {
              runAction();
            }
          }
        })();
        """

        ucc.addUserScript(
            WKUserScript(
                source: source,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
        )
    }
    #endif

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        if previousTraitCollection?.preferredContentSizeCategory != traitCollection.preferredContentSizeCategory {
            installDynamicTypeUserScript()
            applyDynamicTypeToWebView()
        }
    }
}
