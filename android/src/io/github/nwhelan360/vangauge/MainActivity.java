package io.github.nwhelan360.vangauge;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.OnNmeaMessageListener;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;

/** Shows the bundled page and feeds it raw gyroscope, accelerometer, barometer and GPS readings. */
public class MainActivity extends Activity implements SensorEventListener, LocationListener {
    // Reserved by Google for in-app pages, so it never reaches a real site.
    private static final String HOST = "appassets.androidplatform.net";
    private static final int ASK_LOCATION = 1;

    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private SensorManager sensors;
    private LocationManager location;
    private boolean started, listening;
    private Sensor gyro, accel, pressure;
    private final float[] acc = new float[3];
    private boolean haveAcc;
    private final StringBuilder batch = new StringBuilder(512);
    private long lastSend, lastBaro;
    private double baroSum;
    private int baroCount;
    private final SeaLevel sea = new SeaLevel();
    private final OnNmeaMessageListener nmea = (message, time) -> sea.nmea(message);

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        sensors = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        location = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setTextZoom(100);
        web.setWebViewClient(new Pages());
        web.addJavascriptInterface(new Bridge(), "VanNative");
        setContentView(web);
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private class Pages extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest q) {
            String path = q.getUrl().getPath();
            if (HOST.equals(q.getUrl().getHost()) && path != null) {
                String name = path.substring(1);
                try {
                    String type = name.endsWith(".html") ? "text/html" : name.endsWith(".css") ? "text/css"
                        : name.endsWith(".js") ? "text/javascript" : name.endsWith(".png") ? "image/png" : "application/json";
                    return new WebResourceResponse(type, type.startsWith("image") ? null : "utf-8", getAssets().open("web/" + name));
                } catch (IOException missing) { /* fall through to 404 */ }
            }
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, new ByteArrayInputStream(new byte[0]));
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest q) { return true; }
    }

    private class Bridge {
        @JavascriptInterface public void start() { main.post(MainActivity.this::begin); }
    }

    private void js(String code) { web.evaluateJavascript(code, null); }
    private void status(String s) { js("vanStatus('" + s + "')"); }
    private boolean precise() { return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED; }

    private void begin() {
        started = true;
        listen();
        if (!precise()) requestPermissions(new String[] {
            Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, ASK_LOCATION);
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code != ASK_LOCATION) return;
        if (precise()) { unlisten(); listen(); } else status("Precise location is off");
    }

    private void listen() {
        if (listening) return;
        listening = true;
        // Raw sensors at 100 readings a second; the page does its own fusion (core.js).
        gyro = sensors.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
        accel = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        pressure = sensors.getDefaultSensor(Sensor.TYPE_PRESSURE);
        haveAcc = false; batch.setLength(0);
        if (accel != null) sensors.registerListener(this, accel, 10000);
        if (gyro != null) sensors.registerListener(this, gyro, 10000);
        if (pressure != null) sensors.registerListener(this, pressure, SensorManager.SENSOR_DELAY_NORMAL);
        js("vanCaps({gyro:" + (gyro != null) + ",baro:" + (pressure != null) + "})");
        if (!precise()) return;
        if (!location.getAllProviders().contains(LocationManager.GPS_PROVIDER)) { status("No GPS on this device"); return; }
        try {
            location.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0, this, Looper.getMainLooper());
            location.addNmeaListener(nmea, main);
            if (!location.isProviderEnabled(LocationManager.GPS_PROVIDER)) status("Location is off on this phone");
        } catch (SecurityException e) { status("Precise location is off"); }
    }

    private void unlisten() {
        listening = false;
        sensors.unregisterListener(this);
        location.removeUpdates(this);
        location.removeNmeaListener(nmea);
    }

    @Override protected void onResume() { super.onResume(); web.onResume(); fullScreen(); if (started) listen(); }
    @Override protected void onPause() { if (listening) unlisten(); web.onPause(); super.onPause(); }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }
    @Override public void onWindowFocusChanged(boolean focus) { super.onWindowFocusChanged(focus); if (focus) fullScreen(); }

    @SuppressWarnings("deprecation")
    private void fullScreen() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override public void onSensorChanged(SensorEvent e) {
        float[] v = e.values;
        switch (e.sensor.getType()) {
            case Sensor.TYPE_ACCELEROMETER:
                acc[0] = v[0]; acc[1] = v[1]; acc[2] = v[2]; haveAcc = true;
                if (gyro == null) reading(e.timestamp, 0, 0, 0);
                break;
            case Sensor.TYPE_GYROSCOPE:
                if (haveAcc) reading(e.timestamp, v[0], v[1], v[2]);
                break;
            case Sensor.TYPE_PRESSURE:
                baroSum += v[0]; baroCount++;
                if (e.timestamp - lastBaro >= 250_000_000L) {
                    js("vanBaro(" + baroSum / baroCount + ")");
                    lastBaro = e.timestamp; baroSum = 0; baroCount = 0;
                }
                break;
        }
    }

    /** One reading is time (s), turn rate (rad/s) and acceleration (m/s²). Sent in small batches, 50 times a second. */
    private void reading(long t, float gx, float gy, float gz) {
        batch.append(t / 1e9).append(',').append(gx).append(',').append(gy).append(',').append(gz).append(',')
            .append(acc[0]).append(',').append(acc[1]).append(',').append(acc[2]).append(',');
        if (t - lastSend < 18_000_000L && batch.length() < 400) return;
        lastSend = t;
        js("vanImu([" + batch + "])");
        batch.setLength(0);
    }
    @Override public void onAccuracyChanged(Sensor s, int accuracy) {}

    @Override public void onLocationChanged(Location l) {
        Double alt = null;
        if (l.hasAltitude()) {
            Double msl = Build.VERSION.SDK_INT >= 34 && l.hasMslAltitude() ? (Double) l.getMslAltitudeMeters() : null;
            alt = sea.altitude(l.getAltitude(), msl);
        }
        js("vanFix({timestamp:" + l.getTime() + ",tm:" + l.getElapsedRealtimeNanos() / 1e9 + ",coords:{latitude:" + l.getLatitude() + ",longitude:" + l.getLongitude()
            + ",accuracy:" + (l.hasAccuracy() ? l.getAccuracy() : 999) + ",altitude:" + alt
            + ",altitudeAccuracy:" + (l.hasVerticalAccuracy() ? l.getVerticalAccuracyMeters() : null)
            + ",speed:" + (l.hasSpeed() ? l.getSpeed() : null) + ",heading:" + (l.hasBearing() ? l.getBearing() : null) + "}})");
    }
    @Override public void onProviderDisabled(String p) { status("Location is off on this phone"); }
    @Override public void onProviderEnabled(String p) { status(""); }
    @Override public void onStatusChanged(String p, int s, Bundle b) {}
}
