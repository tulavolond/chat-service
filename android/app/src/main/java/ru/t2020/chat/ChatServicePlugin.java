package ru.t2020.chat;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ChatService")
public class ChatServicePlugin extends Plugin {

    private static final String PREFS = "chat_service";

    @PluginMethod
    public void start(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty()) {
            call.reject("token is required");
            return;
        }
        long userId = -1;
        try {
            String[] parts = token.split("\\.");
            String payload = new String(Base64.decode(parts[1], Base64.URL_SAFE), "UTF-8");
            userId = new JSONObject(payload).getLong("userId");
        } catch (Exception e) {
            Log.w("ChatServicePlugin", "cannot decode JWT", e);
        }
        prefs().edit().putString("token", token).putLong("userId", userId).apply();

        if (Build.VERSION.SDK_INT >= 33 && getActivity() != null
                && getContext().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            getActivity().requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1001);
        }
        requestBatteryExemptionOnce();

        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), ChatForegroundService.class));
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        prefs().edit().remove("token").remove("userId").apply();
        getContext().stopService(new Intent(getContext(), ChatForegroundService.class));
        call.resolve();
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        AppUpdateManager.checkAsync(getContext());
        call.resolve();
    }

    @PluginMethod
    public void checkUpdateNow(PluginCall call) {
        Context app = getContext().getApplicationContext();
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                JSONObject r = AppUpdateManager.checkSync(app);
                JSObject ret = new JSObject();
                ret.put("updateAvailable", r.getBoolean("updateAvailable"));
                ret.put("localCode", r.getLong("localCode"));
                ret.put("serverCode", r.getLong("serverCode"));
                ret.put("versionName", r.getString("versionName"));
                ret.put("apkUrl", r.getString("apkUrl"));
                ret.put("notes", r.getString("notes"));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Не удалось проверить обновление: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void downloadUpdate(PluginCall call) {
        String url = call.getString("apkUrl");
        if (url == null || url.isEmpty()) {
            call.reject("apkUrl is required");
            return;
        }
        boolean started = AppUpdateManager.downloadAndInstall(getContext(), url);
        JSObject ret = new JSObject();
        ret.put("started", started);
        call.resolve(ret);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private void requestBatteryExemptionOnce() {
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (pm.isIgnoringBatteryOptimizations(getContext().getPackageName())) return;
            if (prefs().getBoolean("batteryAsked", false)) return;
            prefs().edit().putBoolean("batteryAsked", true).apply();
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getContext().getPackageName()));
            if (getActivity() != null) {
                getActivity().startActivity(i);
            } else {
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            }
        } catch (Exception e) {
            Log.w("ChatServicePlugin", "battery settings unavailable", e);
        }
    }
}