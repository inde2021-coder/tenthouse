/**
 * DEVELOPER NOTE (हिंदी): Android wrapper की मुख्य Activity।
 * यह production web app को WebView में चलाती है और native lifecycle/navigation,
 * progress/error UI, WebChrome permissions तथा Google Credential Manager bridge संभालती है।
 * WebView JavaScript bridge केवल trusted app origin के लिए रखें; SSL errors bypass न करें;
 * tokens/credentials Logcat में न लिखें। Native बदलाव के बाद Android build और real device test करें।
 */
package com.radhekrishn.tenthouse;

import android.Manifest;
import android.app.Activity;
import android.os.Bundle;
import android.os.Message;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceError;
import android.webkit.WebResourceResponse;
import android.webkit.SslErrorHandler;
import android.net.http.SslError;
import android.content.pm.PackageManager;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Color;
import android.view.Gravity;
import android.view.View;
import android.view.KeyEvent;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Button;
import android.webkit.JavascriptInterface;
import org.json.JSONObject;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.exceptions.GetCredentialException;
import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

public class MainActivity extends Activity {
    private static final String APP_URL = "https://tenthouse2026.vercel.app/";
    private static final String GOOGLE_WEB_CLIENT_ID = "757846487046-a2a8nmdja42dmp2kvnb7882257r5ve28.apps.googleusercontent.com";
    private CredentialManager credentialManager;
    private WebView webView;
    private WebView authPopup;
    private FrameLayout root;
    private LinearLayout errorPanel;
    private ProgressBar progress;
    private TextView errorText;
    private PermissionRequest pendingPermission;
    private boolean mainFrameFailed = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(9, 13, 22));
        getWindow().setNavigationBarColor(Color.rgb(9, 13, 22));

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(9, 13, 22));
        webView = new WebView(this);
        root.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        FrameLayout.LayoutParams progressParams = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, dp(4), Gravity.TOP);
        root.addView(progress, progressParams);

        buildErrorPanel();
        setContentView(root);

        credentialManager = CredentialManager.create(this);
        webView.addJavascriptInterface(new NativeAuthBridge(), "TenthouseNativeAuth");

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        // Firebase Auth popup sign-in uses window.open(). Android WebView blocks
        // that flow unless multiple-window support and a popup WebView are provided.
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setTextZoom(100); // Keep Android text metrics aligned with the Web CSS viewport.
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                mainFrameFailed = false;
                errorPanel.setVisibility(View.GONE);
                progress.setVisibility(View.VISIBLE);
                progress.setProgress(5);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setProgress(100);
                progress.setVisibility(View.GONE);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleWebViewNavigation(request.getUrl(), request.isForMainFrame());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleWebViewNavigation(Uri.parse(url), true);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    mainFrameFailed = true;
                    showLoadError("वेबसाइट लोड नहीं हो सकी। " + error.getDescription());
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 400) {
                    mainFrameFailed = true;
                    showLoadError("सर्वर ने त्रुटि दी (HTTP " + response.getStatusCode() + ")।");
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                showLoadError("सुरक्षित कनेक्शन (SSL) नहीं बन पाया। कृपया नेटवर्क जाँचें।");
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                // Render Firebase/Google OAuth in a real child WebView so window.opener
                // messaging used by signInWithPopup() remains available.
                if (authPopup != null) {
                    try { root.removeView(authPopup); authPopup.destroy(); } catch (Exception ignored) { }
                    authPopup = null;
                }
                WebView popup = new WebView(MainActivity.this);
                authPopup = popup;
                WebSettings popupSettings = popup.getSettings();
                popupSettings.setJavaScriptEnabled(true);
                popupSettings.setDomStorageEnabled(true);
                popupSettings.setDatabaseEnabled(true);
                popupSettings.setSupportZoom(false);
                popupSettings.setJavaScriptCanOpenWindowsAutomatically(true);
                popupSettings.setSupportMultipleWindows(true);
                CookieManager.getInstance().setAcceptCookie(true);
                CookieManager.getInstance().setAcceptThirdPartyCookies(popup, true);
                popup.setBackgroundColor(Color.WHITE);
                popup.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView child, WebResourceRequest request) {
                        // OAuth and Firebase handler URLs must stay inside this popup.
                        // Block non-web schemes rather than handing auth data to another app.
                        return request.getUrl() == null || !"https".equalsIgnoreCase(request.getUrl().getScheme());
                    }
                });
                popup.setWebChromeClient(new WebChromeClient() {
                    @Override
                    public void onCloseWindow(WebView window) {
                        if (window == authPopup) {
                            root.removeView(window);
                            window.stopLoading();
                            window.destroy();
                            authPopup = null;
                        }
                    }
                });
                root.addView(popup, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popup);
                resultMsg.sendToTarget();
                return true;
            }

            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progress.setProgress(newProgress);
                if (newProgress >= 100) progress.setVisibility(View.GONE);
                else progress.setVisibility(View.VISIBLE);
            }

            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                android.util.Log.e("TenthouseWeb", message.message() + " -- line " + message.lineNumber());
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean needsCamera = false;
                    boolean needsAudio = false;
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) needsCamera = true;
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) needsAudio = true;
                    }
                    boolean cameraOk = !needsCamera || checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
                    boolean audioOk = !needsAudio || checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
                    if (cameraOk && audioOk) request.grant(request.getResources());
                    else {
                        pendingPermission = request;
                        java.util.ArrayList<String> permissions = new java.util.ArrayList<>();
                        if (needsCamera && !cameraOk) permissions.add(Manifest.permission.CAMERA);
                        if (needsAudio && !audioOk) permissions.add(Manifest.permission.RECORD_AUDIO);
                        requestPermissions(permissions.toArray(new String[0]), 71);
                    }
                });
            }
        });

        if (savedInstanceState != null && webView.restoreState(savedInstanceState) != null) {
            // Restored WebView state; progress callbacks will report the result.
        } else {
            loadApp();
        }
    }

    private final class NativeAuthBridge {
        @JavascriptInterface
        public void signIn() {
            runOnUiThread(() -> startNativeGoogleSignIn());
        }
    }

    private void startNativeGoogleSignIn() {
        try {
            GetGoogleIdOption googleIdOption = new GetGoogleIdOption.Builder()
                .setFilterByAuthorizedAccounts(false)
                .setServerClientId(GOOGLE_WEB_CLIENT_ID)
                .build();
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(googleIdOption)
                .build();
            credentialManager.getCredentialAsync(
                this, request, null, command -> new Handler(Looper.getMainLooper()).post(command),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        Credential credential = response.getCredential();
                        if (credential instanceof CustomCredential
                                && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                            try {
                                GoogleIdTokenCredential googleCredential =
                                    GoogleIdTokenCredential.createFrom(credential.getData());
                                deliverNativeGoogleToken(googleCredential.getIdToken());
                            } catch (Exception error) {
                                deliverNativeGoogleError("Google ID token पढ़ा नहीं जा सका। कृपया दोबारा प्रयास करें।");
                            }
                        } else {
                            deliverNativeGoogleError("Google ने मान्य ID token नहीं दिया।");
                        }
                    }

                    @Override
                    public void onError(GetCredentialException error) {
                        android.util.Log.w("TenthouseAuth", "Credential Manager sign-in failed", error);
                        deliverNativeGoogleError("Google अकाउंट चयन विफल: " + error.getMessage());
                    }
                }
            );
        } catch (Exception error) {
            android.util.Log.e("TenthouseAuth", "Unable to start native Google sign-in", error);
            deliverNativeGoogleError("Google Login शुरू नहीं हो पाया: " + error.getMessage());
        }
    }

    private void deliverNativeGoogleToken(String idToken) {
        if (idToken == null || idToken.isEmpty()) {
            deliverNativeGoogleError("Google से खाली ID token मिला।");
            return;
        }
        String script = "window.__rkNativeGoogleAuthSuccess && window.__rkNativeGoogleAuthSuccess("
            + JSONObject.quote(idToken) + ");";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(script, null);
        });
    }

    private void deliverNativeGoogleError(String message) {
        String script = "window.__rkNativeGoogleAuthFailure && window.__rkNativeGoogleAuthFailure("
            + JSONObject.quote(message == null ? "Google Login विफल" : message) + ");";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(script, null);
        });
    }

    private void buildErrorPanel() {
        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setPadding(dp(28), dp(28), dp(28), dp(28));
        errorPanel.setBackgroundColor(Color.rgb(9, 13, 22));

        TextView title = new TextView(this);
        title.setText("Tenthouse ERP");
        title.setTextColor(Color.WHITE);
        title.setTextSize(24);
        title.setGravity(Gravity.CENTER);
        errorPanel.addView(title);

        errorText = new TextView(this);
        errorText.setText("इंटरनेट से कनेक्ट होकर ऐप दोबारा लोड करें।");
        errorText.setTextColor(Color.LTGRAY);
        errorText.setTextSize(15);
        errorText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        textParams.setMargins(0, dp(18), 0, dp(22));
        errorPanel.addView(errorText, textParams);

        Button retry = new Button(this);
        retry.setText("दोबारा प्रयास करें");
        retry.setOnClickListener(v -> loadApp());
        errorPanel.addView(retry);

        Button browser = new Button(this);
        browser.setText("Chrome में खोलें");
        browser.setOnClickListener(v -> {
            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(APP_URL))); }
            catch (Exception ignored) { }
        });
        errorPanel.addView(browser);

        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
        root.addView(errorPanel, params);
        errorPanel.setVisibility(View.GONE);
    }

    private void showLoadError(String message) {
        runOnUiThread(() -> {
            progress.setVisibility(View.GONE);
            errorText.setText(message + "\n\nकृपया इंटरनेट कनेक्शन जाँचें या Chrome में वेबसाइट खोलकर देखें।");
            errorPanel.setVisibility(View.VISIBLE);
        });
    }

    /**
     * Keep the JavaScript auth bridge on the first-party ERP origin only.
     * Firebase's auth iframe is explicitly allowed; other embedded frames are blocked.
     * Top-level external HTTPS links open outside the privileged WebView.
     */
    private boolean handleWebViewNavigation(Uri uri, boolean isMainFrame) {
        if (uri == null) return true;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(java.util.Locale.ROOT);
        if ("https".equalsIgnoreCase(scheme) && "tenthouse2026.vercel.app".equals(host)) return false;
        if (!isMainFrame && "https".equalsIgnoreCase(scheme) && "rktentonline.firebaseapp.com".equals(host)) return false;
        if (!isMainFrame) return true;
        if ("https".equalsIgnoreCase(scheme)) {
            try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
            catch (Exception ignored) { }
        }
        return true;
    }

    private void loadApp() {
        mainFrameFailed = false;
        errorPanel.setVisibility(View.GONE);
        progress.setVisibility(View.VISIBLE);
        webView.loadUrl(APP_URL);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 71 && pendingPermission != null) {
            boolean granted = grantResults.length > 0;
            for (int result : grantResults) granted = granted && result == PackageManager.PERMISSION_GRANTED;
            if (granted) pendingPermission.grant(pendingPermission.getResources());
            else pendingPermission.deny();
            pendingPermission = null;
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (authPopup != null) { authPopup.stopLoading(); authPopup.destroy(); authPopup = null; }
        if (webView != null) { webView.destroy(); webView = null; }
        super.onDestroy();
    }
}
