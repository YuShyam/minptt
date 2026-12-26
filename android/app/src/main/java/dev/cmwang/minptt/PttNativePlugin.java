package dev.cmwang.minptt;

import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.concurrent.TimeUnit;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/**
 * Zero-server native transport plugin for MinPtt on Android.
 * Connects directly to https://www.ptt.cc (CORS-free) and wss://ws.ptt.cc/bbs
 * (with required Origin: https://term.ptt.cc header) via OkHttp.
 */
@CapacitorPlugin(name = "PttNative")
public class PttNativePlugin extends Plugin {

    private static final int MAX_HTTP_BYTES = 8 * 1024 * 1024;
    private static final OkHttpClient HTTP_CLIENT = new OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build();

    private static final OkHttpClient WS_CLIENT = new OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build();

    private final Object wsLock = new Object();
    @Nullable
    private WebSocket activeSocket = null;

    private static boolean isAllowedHttpUrl(String rawUrl) {
        try {
            URI uri = URI.create(rawUrl);
            return "https".equalsIgnoreCase(uri.getScheme()) && "www.ptt.cc".equalsIgnoreCase(uri.getHost());
        } catch (Exception ex) {
            return false;
        }
    }

    private static boolean isAllowedWsUrl(String rawUrl) {
        try {
            URI uri = URI.create(rawUrl);
            return "wss".equalsIgnoreCase(uri.getScheme()) && "ws.ptt.cc".equalsIgnoreCase(uri.getHost());
        } catch (Exception ex) {
            return false;
        }
    }

    private static byte[] readBoundedBytes(@Nullable ResponseBody body) throws IOException {
        if (body == null) return new byte[0];
        try (InputStream in = body.byteStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int read;
            while ((read = in.read(buf)) != -1) {
                total += read;
                if (total > MAX_HTTP_BYTES) {
                    throw new IOException("Response exceeds 8 MB safety limit");
                }
                out.write(buf, 0, read);
            }
            return out.toByteArray();
        }
    }

    @PluginMethod
    public void httpGet(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !isAllowedHttpUrl(url)) {
            call.reject("Only https://www.ptt.cc URLs are permitted", "FORBIDDEN_URL");
            return;
        }

        int timeoutMs = call.getInt("timeoutMs", 12000);
        Request.Builder reqBuilder = new Request.Builder().url(url).get();

        JSObject reqHeaders = call.getObject("headers");
        if (reqHeaders != null) {
            Iterator<String> keys = reqHeaders.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = reqHeaders.getString(k);
                if (v != null) {
                    reqBuilder.header(k, v);
                }
            }
        }

        OkHttpClient client = HTTP_CLIENT.newBuilder()
            .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .callTimeout(timeoutMs + 3000L, TimeUnit.MILLISECONDS)
            .build();

        client.newCall(reqBuilder.build()).enqueue(new Callback() {
            @Override
            public void onFailure(@NonNull Call httpCall, @NonNull IOException e) {
                call.reject("無法連線至 PTT: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()), e);
            }

            @Override
            public void onResponse(@NonNull Call httpCall, @NonNull Response response) {
                try (Response res = response) {
                    byte[] raw = readBoundedBytes(res.body());
                    JSObject out = new JSObject();
                    out.put("status", res.code());
                    out.put("body", new String(raw, StandardCharsets.UTF_8));
                    out.put("url", res.request().url().toString());
                    call.resolve(out);
                } catch (Exception ex) {
                    call.reject("讀取 PTT 回應失敗: " + ex.getMessage(), ex);
                }
            }
        });
    }

    @PluginMethod
    public void wsConnect(PluginCall call) {
        String url = call.getString("url", "wss://ws.ptt.cc/bbs");
        String origin = call.getString("origin", "https://term.ptt.cc");
        if (url == null || !isAllowedWsUrl(url)) {
            call.reject("Only wss://ws.ptt.cc URLs are permitted", "FORBIDDEN_URL");
            return;
        }

        closeSocketInternal();

        Request request = new Request.Builder()
            .url(url)
            .header("Origin", origin != null ? origin : "https://term.ptt.cc")
            .header("User-Agent", "Mozilla/5.0 (MinPtt Android)")
            .build();

        WebSocket ws = WS_CLIENT.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(@NonNull WebSocket webSocket, @NonNull Response response) {
                synchronized (wsLock) {
                    if (activeSocket != webSocket) return;
                }
                notifyListeners("wsOpen", new JSObject());
            }

            @Override
            public void onMessage(@NonNull WebSocket webSocket, @NonNull ByteString bytes) {
                synchronized (wsLock) {
                    if (activeSocket != webSocket) return;
                }
                JSObject ev = new JSObject();
                ev.put("dataBase64", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP));
                notifyListeners("wsMessage", ev);
            }

            @Override
            public void onMessage(@NonNull WebSocket webSocket, @NonNull String text) {
                synchronized (wsLock) {
                    if (activeSocket != webSocket) return;
                }
                JSObject ev = new JSObject();
                ev.put("dataBase64", Base64.encodeToString(text.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP));
                notifyListeners("wsMessage", ev);
            }

            @Override
            public void onClosing(@NonNull WebSocket webSocket, int code, @NonNull String reason) {
                webSocket.close(1000, null);
            }

            @Override
            public void onClosed(@NonNull WebSocket webSocket, int code, @NonNull String reason) {
                synchronized (wsLock) {
                    if (activeSocket != webSocket) return;
                    activeSocket = null;
                }
                JSObject ev = new JSObject();
                ev.put("code", code);
                ev.put("reason", reason);
                notifyListeners("wsClose", ev);
            }

            @Override
            public void onFailure(@NonNull WebSocket webSocket, @NonNull Throwable t, @Nullable Response response) {
                synchronized (wsLock) {
                    if (activeSocket != webSocket) return;
                    activeSocket = null;
                }
                JSObject ev = new JSObject();
                ev.put("message", t.getMessage() != null ? t.getMessage() : "WebSocket 連線異常");
                notifyListeners("wsError", ev);
            }
        });

        synchronized (wsLock) {
            activeSocket = ws;
        }
        call.resolve();
    }

    @PluginMethod
    public void wsSend(PluginCall call) {
        String dataBase64 = call.getString("dataBase64");
        if (dataBase64 == null) {
            call.reject("Missing dataBase64");
            return;
        }
        WebSocket socket;
        synchronized (wsLock) {
            socket = activeSocket;
        }
        if (socket == null) {
            call.reject("WebSocket is not connected");
            return;
        }
        byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
        socket.send(ByteString.of(bytes));
        call.resolve();
    }

    @PluginMethod
    public void wsClose(PluginCall call) {
        closeSocketInternal();
        call.resolve();
    }

    private void closeSocketInternal() {
        WebSocket old;
        synchronized (wsLock) {
            old = activeSocket;
            activeSocket = null;
        }
        if (old != null) {
            try {
                old.close(1000, "Client closed");
            } catch (Exception ignored) {
                old.cancel();
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        closeSocketInternal();
        super.handleOnDestroy();
    }
}
