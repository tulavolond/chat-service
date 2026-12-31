package ru.t2020.chat;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.util.Log;

import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;

public class AppUpdateManager {

    private static final String TAG = "AppUpdate";
    private static final String VERSION_URL = "https://chat.t2020.ru/app/version.json";

    public interface Progress {
        void onProgress(int percent, long loaded, long total);
    }

    public static volatile boolean cancelRequested = false;
    private static File lastApk = null;

    public static JSONObject checkSync(Context context) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(VERSION_URL).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(10000);
        c.setRequestProperty("Cache-Control", "no-cache");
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

    public static File apkFile(Context ctx) {
        return new File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "chat-update.apk");
    }

    public static File getLastApk(Context ctx) {
        if (lastApk != null && lastApk.exists() && lastApk.length() > 0) return lastApk;
        File f = apkFile(ctx);
        if (f.exists() && f.length() > 0) { lastApk = f; return f; }
        return null;
    }

    public static File download(Context ctx, String url, Progress p) throws Exception {
        cancelRequested = false;
        File out = apkFile(ctx);
        File dir = out.getParentFile();
        if (dir != null && !dir.exists()) dir.mkdirs();
        File tmp = new File(out.getAbsolutePath() + ".part");
        if (tmp.exists()) tmp.delete();

        HttpURLConnection c = null;
        InputStream in = null;
        FileOutputStream fos = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "ChatT2020");
            int code = c.getResponseCode();
            if (code != 200) throw new Exception("Сервер ответил " + code + " на запрос APK");

            long total = c.getContentLengthLong();
            in = c.getInputStream();
            fos = new FileOutputStream(tmp);
            byte[] buf = new byte[16384];
            long done = 0;
            int r, lastPct = -1;
            long lastTs = 0;
            while ((r = in.read(buf)) != -1) {
                if (cancelRequested) throw new Exception("cancelled");
                fos.write(buf, 0, r);
                done += r;
                int pct = total > 0 ? (int) (done * 100 / total) : 0;
                long now = System.currentTimeMillis();
                if (p != null && (pct != lastPct || now - lastTs > 250)) {
                    lastPct = pct;
                    lastTs = now;
                    p.onProgress(Math.min(99, pct), done, total);
                }
            }
            fos.flush();
            fos.close(); fos = null;
            in.close(); in = null;

            if (total > 0 && done < total) throw new Exception("Загрузка оборвалась, попробуйте ещё раз");
            if (done < 1024) throw new Exception("Файл слишком маленький — проверьте ссылку на APK");

            RandomAccessFile raf = new RandomAccessFile(tmp, "r");
            int b0 = raf.read(), b1 = raf.read();
            raf.close();
            if (b0 != 'P' || b1 != 'K') {
                tmp.delete();
                throw new Exception("По ссылке не APK-файл. Проверьте public/app/chat-t2020.apk и apkUrl в version.json");
            }

            if (out.exists()) out.delete();
            if (!tmp.renameTo(out)) throw new Exception("Не удалось сохранить файл обновления");

            lastApk = out;
            if (p != null) p.onProgress(100, done, total > 0 ? total : done);
            Log.i(TAG, "downloaded " + done + " bytes");
            return out;
        } finally {
            try { if (fos != null) fos.close(); } catch (Exception ignored) {}
            try { if (in != null) in.close(); } catch (Exception ignored) {}
            if (c != null) c.disconnect();
            if (tmp.exists()) tmp.delete();
        }
    }

    public static boolean canInstall(Context ctx) {
        return Build.VERSION.SDK_INT < 26 || ctx.getPackageManager().canRequestPackageInstalls();
    }

    public static void openInstallSettings(Context ctx) {
        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + ctx.getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i);
    }

    public static Uri uriFor(Context ctx, File f) {
        return FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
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