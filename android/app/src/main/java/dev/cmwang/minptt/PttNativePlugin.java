package dev.cmwang.minptt;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;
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
import java.security.KeyStore;
import java.util.Iterator;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.ResponseBody;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;
import org.json.JSONObject;

/**
 * Zero-server native plugin for MinPtt on Android:
 * - Direct CORS-free HTTPS to https://www.ptt.cc (with optional maxBytes cap for low-data thumbnails)
 * - Direct WebSocket to wss://ws.ptt.cc/bbs (with Origin: https://term.ptt.cc)
 * - Hardware-backed AndroidKeyStore AES-256-GCM credential vault
 * - Chrome Custom Tabs in-app browser & native Android share sheet
 */
@CapacitorPlugin(name = "PttNative")
public class PttNativePlugin extends Plugin {

    private static final int MAX_HTTP_BYTES = 8 * 1024 * 1024;
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "minptt_ptt_cred_v1";
    private static final String PREFS_NAME = "minptt_secure_vault";
    private static final String PREF_IV = "cred_iv";
    private static final String PREF_DATA = "cred_data";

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

    private static boolean isSafeExternalUrl(String rawUrl) {
        try {
            URI uri = URI.create(rawUrl);
            String scheme = uri.getScheme();
            return ("https".equalsIgnoreCase(scheme) || "http".equalsIgnoreCase(scheme))
                && uri.getHost() != null
                && !uri.getHost().isEmpty();
        } catch (Exception ex) {
            return false;
        }
    }

    private static byte[] readBoundedBytes(@Nullable ResponseBody body, int maxBytes, boolean truncateAtLimit)
        throws IOException {
        if (body == null) return new byte[0];
        int limit = Math.max(1024, Math.min(maxBytes, MAX_HTTP_BYTES));
        try (InputStream in = body.byteStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int read;
            while ((read = in.read(buf)) != -1) {
                if (total + read > limit) {
                    if (truncateAtLimit) {
                        int remaining = limit - total;
                        if (remaining > 0) {
                            out.write(buf, 0, remaining);
                        }
                        break;
                    }
                    throw new IOException("Response exceeds 8 MB safety limit");
                }
                out.write(buf, 0, read);
                total += read;
            }
            return out.toByteArray();
        }
    }

    private SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE_PROVIDER);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(KEY_ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) {
                return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            }
        }
        KeyGenerator keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        keyGen.init(spec);
        return keyGen.generateKey();
    }

    private SharedPreferences getVaultPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void httpGet(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !isAllowedHttpUrl(url)) {
            call.reject("Only https://www.ptt.cc URLs are permitted", "FORBIDDEN_URL");
            return;
        }

        int timeoutMs = call.getInt("timeoutMs", 12000);
        Integer requestedMaxBytes = call.getInt("maxBytes");
        boolean truncate = requestedMaxBytes != null && requestedMaxBytes > 0;
        int effectiveMaxBytes = truncate ? requestedMaxBytes : MAX_HTTP_BYTES;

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

        OkHttpClient client = timeoutMs == 12000
            ? HTTP_CLIENT
            : HTTP_CLIENT.newBuilder()
                .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .callTimeout(timeoutMs + 3000L, TimeUnit.MILLISECONDS)
                .build();

        client.newCall(reqBuilder.build()).enqueue(new Callback() {
            @Override
            public void onFailure(@NonNull Call httpCall, @NonNull IOException e) {
                call.reject(
                    "無法連線至 PTT: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()),
                    e
                );
            }

            @Override
            public void onResponse(@NonNull Call httpCall, @NonNull Response response) {
                try (Response res = response) {
                    byte[] raw = readBoundedBytes(res.body(), effectiveMaxBytes, truncate);
                    if (truncate) {
                        httpCall.cancel();
                    }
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
    public void saveCredentials(PluginCall call) {
        String username = call.getString("username");
        String password = call.getString("password");
        if (username == null || username.trim().isEmpty() || password == null || password.isEmpty()) {
            call.reject("Missing username or password");
            return;
        }
        try {
            JSONObject payload = new JSONObject();
            payload.put("username", username.trim());
            payload.put("password", password);

            SecretKey key = getOrCreateSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(payload.toString().getBytes(StandardCharsets.UTF_8));

            getVaultPrefs()
                .edit()
                .putString(PREF_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                .putString(PREF_DATA, Base64.encodeToString(encrypted, Base64.NO_WRAP))
                .apply();
            call.resolve();
        } catch (Exception ex) {
            call.reject("無法安全儲存憑證: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void loadCredentials(PluginCall call) {
        JSObject empty = new JSObject();
        empty.put("username", JSONObject.NULL);
        empty.put("password", JSONObject.NULL);

        SharedPreferences prefs = getVaultPrefs();
        String ivB64 = prefs.getString(PREF_IV, null);
        String dataB64 = prefs.getString(PREF_DATA, null);
        if (ivB64 == null || dataB64 == null) {
            call.resolve(empty);
            return;
        }

        try {
            SecretKey key = getOrCreateSecretKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            byte[] encrypted = Base64.decode(dataB64, Base64.NO_WRAP);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            String jsonStr = new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
            JSONObject payload = new JSONObject(jsonStr);

            JSObject out = new JSObject();
            out.put("username", payload.optString("username", ""));
            out.put("password", payload.optString("password", ""));
            call.resolve(out);
        } catch (Exception ex) {
            // Key invalidated or corrupted: clear cleanly so app never crashes
            prefs.edit().remove(PREF_IV).remove(PREF_DATA).apply();
            call.resolve(empty);
        }
    }

    @PluginMethod
    public void clearCredentials(PluginCall call) {
        getVaultPrefs().edit().remove(PREF_IV).remove(PREF_DATA).apply();
        call.resolve();
    }

    @PluginMethod
    public void openBrowser(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !isSafeExternalUrl(url)) {
            call.reject("Invalid external URL");
            return;
        }
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("No active activity");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                CustomTabColorSchemeParams darkParams = new CustomTabColorSchemeParams.Builder()
                    .setToolbarColor(Color.parseColor("#111722"))
                    .build();
                CustomTabsIntent customTabsIntent = new CustomTabsIntent.Builder()
                    .setDefaultColorSchemeParams(darkParams)
                    .setShowTitle(true)
                    .setUrlBarHidingEnabled(true)
                    .build();
                customTabsIntent.launchUrl(activity, Uri.parse(url));
                call.resolve();
            } catch (Exception ex) {
                try {
                    Intent fallback = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    activity.startActivity(fallback);
                    call.resolve();
                } catch (Exception inner) {
                    call.reject("無法開啟連結: " + inner.getMessage(), inner);
                }
            }
        });
    }

    @PluginMethod
    public void share(PluginCall call) {
        String title = call.getString("title", "");
        String text = call.getString("text", "");
        String url = call.getString("url", "");
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("No active activity");
            return;
        }
        StringBuilder body = new StringBuilder();
        if (text != null && !text.trim().isEmpty()) {
            body.append(text.trim());
        }
        if (url != null && !url.trim().isEmpty()) {
            if (body.length() > 0) body.append("\n");
            body.append(url.trim());
        }
        activity.runOnUiThread(() -> {
            try {
                Intent sendIntent = new Intent(Intent.ACTION_SEND);
                sendIntent.setType("text/plain");
                if (title != null && !title.trim().isEmpty()) {
                    sendIntent.putExtra(Intent.EXTRA_SUBJECT, title.trim());
                }
                sendIntent.putExtra(Intent.EXTRA_TEXT, body.toString());
                activity.startActivity(Intent.createChooser(sendIntent, "分享文章"));
                call.resolve();
            } catch (Exception ex) {
                call.reject("無法開啟分享視窗: " + ex.getMessage(), ex);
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
