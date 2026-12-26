import Foundation
import Capacitor

/// Zero-server native transport plugin for MinPtt on iOS / iPadOS.
/// Connects directly to https://www.ptt.cc (CORS-free) and wss://ws.ptt.cc/bbs
/// (with required Origin: https://term.ptt.cc header) via native URLSession.
@objc(PttNativePlugin)
public class PttNativePlugin: CAPPlugin, CAPBridgedPlugin, URLSessionWebSocketDelegate {
    public let identifier = "PttNativePlugin"
    public let jsName = "PttNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "httpGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "wsConnect", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "wsSend", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "wsClose", returnType: CAPPluginReturnPromise)
    ]

    private let httpSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.httpShouldSetCookies = false
        cfg.httpCookieAcceptPolicy = .never
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.timeoutIntervalForRequest = 15
        cfg.timeoutIntervalForResource = 20
        return URLSession(configuration: cfg)
    }()

    private let wsQueue = DispatchQueue(label: "dev.cmwang.minptt.ws")
    private var wsSession: URLSession?
    private var wsTask: URLSessionWebSocketTask?
    private var pingTimer: DispatchSourceTimer?
    private var connectionToken: Int = 0

    private func isAllowedHttpUrl(_ url: URL) -> Bool {
        return url.scheme?.lowercased() == "https" && url.host?.lowercased() == "www.ptt.cc"
    }

    private func isAllowedWsUrl(_ url: URL) -> Bool {
        return url.scheme?.lowercased() == "wss" && url.host?.lowercased() == "ws.ptt.cc"
    }

    @objc public func httpGet(_ call: CAPPluginCall) {
        guard let urlStr = call.getString("url"),
              let url = URL(string: urlStr),
              isAllowedHttpUrl(url) else {
            call.reject("Only https://www.ptt.cc URLs are permitted", "FORBIDDEN_URL")
            return
        }

        let timeoutMs = call.getInt("timeoutMs") ?? 12000
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: Double(timeoutMs) / 1000.0)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false

        if let headers = call.getObject("headers") {
            for (k, v) in headers {
                if let str = v as? String {
                    request.setValue(str, forHTTPHeaderField: k)
                }
            }
        }

        let task = httpSession.dataTask(with: request) { data, response, error in
            if let error = error {
                call.reject("無法連線至 PTT: \(error.localizedDescription)", "HTTP_ERROR", error)
                return
            }
            guard let httpResp = response as? HTTPURLResponse else {
                call.reject("無效的 HTTP 回應", "INVALID_RESPONSE")
                return
            }
            let bodyData = data ?? Data()
            if bodyData.count > 8 * 1024 * 1024 {
                call.reject("PTT 回應超過安全大小限制", "RESPONSE_TOO_LARGE")
                return
            }
            let bodyStr = String(data: bodyData, encoding: .utf8) ?? String(decoding: bodyData, as: UTF8.self)
            call.resolve([
                "status": httpResp.statusCode,
                "body": bodyStr,
                "url": httpResp.url?.absoluteString ?? urlStr
            ])
        }
        task.resume()
    }

    @objc public func wsConnect(_ call: CAPPluginCall) {
        let urlStr = call.getString("url") ?? "wss://ws.ptt.cc/bbs"
        let origin = call.getString("origin") ?? "https://term.ptt.cc"

        guard let url = URL(string: urlStr), isAllowedWsUrl(url) else {
            call.reject("Only wss://ws.ptt.cc URLs are permitted", "FORBIDDEN_URL")
            return
        }

        wsQueue.async { [weak self] in
            guard let self = self else { return }
            self.teardownSocketLocked()
            self.connectionToken += 1
            let token = self.connectionToken

            var request = URLRequest(url: url)
            request.setValue(origin, forHTTPHeaderField: "Origin")
            request.setValue("Mozilla/5.0 (MinPtt iOS)", forHTTPHeaderField: "User-Agent")

            let cfg = URLSessionConfiguration.ephemeral
            let opQueue = OperationQueue()
            opQueue.maxConcurrentOperationCount = 1
            let session = URLSession(configuration: cfg, delegate: self, delegateQueue: opQueue)
            let task = session.webSocketTask(with: request)

            self.wsSession = session
            self.wsTask = task
            task.resume()
            self.scheduleReceiveLoop(task: task, token: token)
            call.resolve()
        }
    }

    @objc public func wsSend(_ call: CAPPluginCall) {
        guard let b64 = call.getString("dataBase64"),
              let data = Data(base64Encoded: b64) else {
            call.reject("Invalid dataBase64", "INVALID_ARGUMENT")
            return
        }

        wsQueue.async { [weak self] in
            guard let self = self, let task = self.wsTask else {
                call.reject("WebSocket is not connected", "NOT_CONNECTED")
                return
            }
            task.send(.data(data)) { error in
                if let error = error {
                    call.reject("傳送失敗: \(error.localizedDescription)", "SEND_FAILED", error)
                } else {
                    call.resolve()
                }
            }
        }
    }

    @objc public func wsClose(_ call: CAPPluginCall) {
        wsQueue.async { [weak self] in
            self?.teardownSocketLocked()
            call.resolve()
        }
    }

    private func teardownSocketLocked() {
        pingTimer?.cancel()
        pingTimer = nil
        if let task = wsTask {
            task.cancel(with: .normalClosure, reason: nil)
            wsTask = nil
        }
        if let session = wsSession {
            session.invalidateAndCancel()
            wsSession = nil
        }
    }

    private func startPingTimerLocked(task: URLSessionWebSocketTask, token: Int) {
        pingTimer?.cancel()
        let timer = DispatchSource.makeTimerSource(queue: wsQueue)
        timer.schedule(deadline: .now() + 25, repeating: 25)
        timer.setEventHandler { [weak self] in
            guard let self = self, self.connectionToken == token, self.wsTask === task else { return }
            task.sendPing { _ in }
        }
        pingTimer = timer
        timer.resume()
    }

    private func scheduleReceiveLoop(task: URLSessionWebSocketTask, token: Int) {
        task.receive { [weak self] result in
            guard let self = self else { return }
            self.wsQueue.async {
                guard self.connectionToken == token, self.wsTask === task else { return }
                switch result {
                case .success(let message):
                    let rawData: Data
                    switch message {
                    case .data(let d):
                        rawData = d
                    case .string(let s):
                        rawData = Data(s.utf8)
                    @unknown default:
                        rawData = Data()
                    }
                    if !rawData.isEmpty {
                        self.notifyListeners("wsMessage", data: [
                            "dataBase64": rawData.base64EncodedString()
                        ])
                    }
                    self.scheduleReceiveLoop(task: task, token: token)
                case .failure(let error):
                    let nsErr = error as NSError
                    // Ignore intentional cancellation errors after close
                    if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
                        return
                    }
                    self.teardownSocketLocked()
                    self.notifyListeners("wsError", data: [
                        "message": error.localizedDescription
                    ])
                }
            }
        }
    }

    public func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didOpenWithProtocol protocol: String?
    ) {
        wsQueue.async { [weak self] in
            guard let self = self, self.wsTask === webSocketTask else { return }
            self.startPingTimerLocked(task: webSocketTask, token: self.connectionToken)
            self.notifyListeners("wsOpen", data: [:])
        }
    }

    public func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        wsQueue.async { [weak self] in
            guard let self = self, self.wsTask === webSocketTask else { return }
            let reasonStr = reason.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            self.teardownSocketLocked()
            self.notifyListeners("wsClose", data: [
                "code": closeCode.rawValue,
                "reason": reasonStr
            ])
        }
    }

    deinit {
        wsQueue.sync {
            teardownSocketLocked()
        }
    }
}
