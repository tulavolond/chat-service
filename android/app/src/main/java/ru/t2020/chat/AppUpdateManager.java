package ru.t2020.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.util.Log;
import android.widget.Toast;

import androidx.core.app.NotificationCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executors;

public class AppUpdateManager {

    private static final String TAG = "AppUpdate";
    private static final String VERSION_URL = "https://chat.t2020.ru/app/version.json";
    private static final String CHANNEL = "chat_updates_v2";
    private static final int NOTIF_AVAILABLE = 3001;
    private static final int NOTIF_PROGRESS = 3002;
    public static final String ACTION_INSTALL = "ru.t2020.chat.INSTALL_UPDATE";

    private static volatile boolean downloading = false;

    public static void checkAsync(Context context) {
        Context app = context.getApplicationContext();
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                JSONObject r = checkSync(app);
                if (r.getBoolean("updateAvailable")) {
                    notifyAvailable(app, r.getString("versionName"), r.getString("apkUrl"), r.getString("notes"));
                }
            } catch (Exception e) {
                Log.w(TAG, "check failed", e);
            }
        });
    }

    public static JSONObject checkSync(Context context) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(VERSION_URL).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(10000);
        JSONObject o;
        try {
            o = new JSONObject(readAll(c.getInputStream()));
        } finally {
            c.disconnect();
        }
        long serverCode = o.getLong("versionCode");
        PackageInfo pi = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
        long localCode = PackageInfoCompat.getLongVersionCode(pi);

        JSONObject res = new JSONObject();
        res.put("updateAvailable", serverCode > localCode);
        res.put("localCode", localCode);
        res.put("serverCode", serverCode);
        res.put("versionName", o.optString("versionName", ""));
        res.put("apkUrl", o.optString("apkUrl", ""));
        res.put("notes", o.optString("notes", ""));
        return res;
    }

    private static void notifyAvailable(Context context, String name, String apkUrl, String notes) {
        createChannel(context);
        Intent tap = new Intent(context, UpdateActionReceiver.class);
        tap.setAction(ACTION_INSTALL);
        tap.putExtra("apkUrl", apkUrl);
        PendingIntent pending = PendingIntent.getBroadcast(context, 100, tap,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_chat)
                .setContentTitle("Доступно обновление " + name)
                .setContentText(notes.isEmpty() ? "Нажмите, чтобы установить" : notes)
                .setAutoCancel(true)
                .setContentIntent(pending)
                .build();
        nm(context).notify(NOTIF_AVAILABLE, n);
    }

    public static boolean downloadAndInstall(Context context, String apkUrl) {
        if (downloading) return false;
        Context app = context.getApplicationContext();

        if (Build.VERSION.SDK_INT >= 26 && !app.getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(app, "Разрешите установку из этого источника и нажмите ещё раз", Toast.LENGTH_LONG).show();
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + app.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            app.startActivity(i);
            return false;
        }

        downloading = true;
        Executors.newSingleThreadExecutor().execute(() -> {
            File apk = new File(app.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "chat-update.apk");
            createChannel(app);
            NotificationCompat.Builder b = new NotificationCompat.Builder(app, CHANNEL)
                    .setSmallIcon(R.drawable.ic_stat_chat)
                    .setContentTitle("Скачивание обновления…")
                    .setProgress(100, 0, false)
                    .setOngoing(true);
            nm(app).notify(NOTIF_PROGRESS, b.build());

            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(apkUrl).openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                int total = c.getContentLength();
                InputStream in = c.getInputStream();
                FileOutputStream out = new FileOutputStream(apk);
                byte[] buf = new byte[8192];
                int read, done = 0, lastPct = -1;
                while ((read = in.read(buf)) != -1) {
                    out.write(buf, 0, read);
                    done += read;
                    if (total > 0) {
                        int pct = done * 100 / total;
                        if (pct != lastPct) {
                            lastPct = pct;
                            b.setProgress(100, pct, false);
                            nm(app).notify(NOTIF_PROGRESS, b.build());
                        }
                    }
                }
                out.flush();
                out.close();
                in.close();
                nm(app).cancel(NOTIF_PROGRESS);
                showInstallReady(app, apk);
            } catch (Exception e) {
                Log.e(TAG, "download failed", e);
                nm(app).cancel(NOTIF_PROGRESS);
                Notification n = new NotificationCompat.Builder(app, CHANNEL)
                        .setSmallIcon(R.drawable.ic_stat_chat)
                        .setContentTitle("Не удалось скачать обновление")
                        .setContentText("Попробуйте позже")
                        .setAutoCancel(true)
                        .build();
                nm(app).notify(NOTIF_PROGRESS, n);
            } finally {
                if (c != null) c.disconnect();
                downloading = false;
            }
        });
        return true;
    }

    private static void showInstallReady(Context context, File apk) {
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", apk);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        PendingIntent pending = PendingIntent.getActivity(context, 101, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_chat)
                .setContentTitle("Обновление скачано")
                .setContentText("Нажмите, чтобы установить")
                .setAutoCancel(true)
                .setContentIntent(pending)
                .build();
        nm(context).notify(NOTIF_PROGRESS, n);
    }

    private static NotificationManager nm(Context c) {
        return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private static void createChannel(Context c) {
        if (Build.VERSION.SDK_INT >= 26) {
            nm(c).createNotificationChannel(new NotificationChannel(CHANNEL, "Обновления", NotificationManager.IMPORTANCE_DEFAULT));
        }
    }

    private static String readAll(InputStream in) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int r;
        while ((r = in.read(buf)) != -1) bos.write(buf, 0, r);
        in.close();
        return bos.toString("UTF-8");
    }
}