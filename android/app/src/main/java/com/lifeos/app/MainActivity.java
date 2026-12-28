package com.lifeos.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.os.Build;
import android.provider.Settings;
import android.content.pm.PackageManager;

public class MainActivity extends Activity {
    private static final String HOME = "https://mohsennabavi82-cyber.github.io/Assistant-/LIFEOS-dark2.html";
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(7, 10, 28));
        getWindow().setNavigationBarColor(Color.rgb(7, 10, 28));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(7, 10, 28));
        webView.clearCache(true);
        webView.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        webView.getSettings().setJavaScriptEnabled(true);
        webView.getSettings().setDomStorageEnabled(true);
        webView.getSettings().setDatabaseEnabled(true);
        webView.getSettings().setAllowFileAccess(false);
        webView.getSettings().setAllowContentAccess(false);
        webView.getSettings().setSupportMultipleWindows(false);
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view,String url){
                if(!HOME.equals(url.split("[?#]",2)[0]) || !url.equals(view.getUrl()))return;
                if(port!=null)port.close();
                WebMessagePort[] pair=view.createWebMessageChannel();
                port=pair[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
                    public void onMessage(WebMessagePort sender, WebMessage message){
                        if(sender!=port)return;
                        String value=message.getData();
                        if(value==null)return;
                        if(value.startsWith("[")){
                            if(value.equals("[]"))Alerts.manager(MainActivity.this).cancelAll();
                            Alerts.schedule(MainActivity.this,value,false);
                        }else if(value.equals("test")){
                            if(enabled())Alerts.show(MainActivity.this,"LIFEOS","اعلان گوشی فعال است.","test");
                            else openSettings(false);
                        }else if(value.equals("exact"))openSettings(true);
                    }
                });
                view.postWebMessage(new WebMessage("lifeos-alerts",new WebMessagePort[]{pair[1]}),Uri.parse("https://mohsennabavi82-cyber.github.io"));
                status();
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return routeUrl(request.getUrl().toString());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return routeUrl(url);
            }
        });
        setContentView(webView);
        webView.loadUrl(HOME + "?appVersion=alerts-2");
    }

    private WebMessagePort port;
    private boolean enabled(){
        android.app.NotificationManager n=Alerts.manager(this);
        return (Build.VERSION.SDK_INT<24 || n.areNotificationsEnabled()) &&
            (Build.VERSION.SDK_INT<26 || n.getNotificationChannel(Alerts.CHANNEL).getImportance()!=0);
    }
    private void status(){
        if(port!=null)port.postMessage(new WebMessage((enabled()?"on":"off")+(Alerts.precise(this)?" exact":" delayed")));
    }
    private void openSettings(boolean exact){
        Uri pkg=Uri.parse("package:"+getPackageName());
        try {
            if(exact && Build.VERSION.SDK_INT>=31)startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,pkg));
            else if(Build.VERSION.SDK_INT>=26)startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName()));
            else startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,pkg));
        }catch(android.content.ActivityNotFoundException e){
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,pkg));
        }
    }
    @Override protected void onResume(){
        super.onResume();
        Alerts.schedule(this,Alerts.prefs(this).getString("rows","[]"),true);
        status();
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=PackageManager.PERMISSION_GRANTED && !Alerts.prefs(this).getBoolean("asked",false)){
            Alerts.prefs(this).edit().putBoolean("asked",true).apply();
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},7);
        }
    }

    private boolean routeUrl(String value) {
        Uri uri = Uri.parse(value);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        if ((scheme.equals("https") || scheme.equals("http")) && host.equals("mohsennabavi82-cyber.github.io")) {
            return false;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception ignored) {
            // Keep unsupported links inside the app rather than crashing the dashboard.
            if (webView != null && (scheme.equals("https") || scheme.equals("http"))) {
                webView.loadUrl(value);
            }
        }
        return true;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.stopLoading();
            webView.destroy();
            webView = null;
        }
        if(port!=null){port.close();port=null;}
        super.onDestroy();
    }
}

