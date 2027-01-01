package ru.t2020.chat;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ChatService")
public class ChatServicePlugin extends Plugin {

    private static final String PREFS = "chat_service";
    private static final int MAX_SIDE = 1600;

    private static PluginCall pendingPhotoCall = null;
    private static File pendingPhotoFile = null;
    private static volatile boolean downloading = false;

    private static android.media.MediaRecorder voiceRecorder = null;
    private static File voiceFile = null;
    private static long voiceStarted = 0;

    // ---------- сервис уведомлений ----------

    @PluginMethod
    public void start(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty()) { call.reject("token is required"); return; }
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
    public void setBadge(PluginCall call) {
        Integer c = call.getInt("count", 0);
        ChatForegroundService.setBadge(getContext(), c == null ? 0 : c);
        call.resolve();
    }

    @PluginMethod
    public void clearBadge(PluginCall call) {
        ChatForegroundService.clearBadge(getContext());
        call.resolve();
    }

    // ---------- обновления ----------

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
    public void checkUpdate(PluginCall call) { checkUpdateNow(call); }

    @PluginMethod
    public void downloadUpdateNow(PluginCall call) {
        String url = call.getString("apkUrl");
        if (url == null || url.isEmpty()) { call.reject("apkUrl is required"); return; }
        if (downloading) { call.reject("Загрузка уже идёт"); return; }
        downloading = true;
        Context app = getContext().getApplicationContext();
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                File f = AppUpdateManager.download(app, url, (percent, loaded, total) -> {
                    JSObject e = new JSObject();
                    e.put("percent", percent);
                    e.put("loaded", loaded);
                    e.put("total", total);
                    Activity a = getActivity();
                    if (a != null) a.runOnUiThread(() -> notifyListeners("updateProgress", e));
                    else notifyListeners("updateProgress", e);
                });
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("bytes", f.length());
                ret.put("path", f.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                String m = e.getMessage();
                call.reject(m == null ? "Ошибка загрузки" : m);
            } finally {
                downloading = false;
            }
        });
    }

    @PluginMethod
    public void downloadUpdate(PluginCall call) { downloadUpdateNow(call); }

    @PluginMethod
    public void cancelUpdateDownload(PluginCall call) {
        AppUpdateManager.cancelRequested = true;
        call.resolve();
    }

    @PluginMethod
    public void canInstallNow(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("allowed", AppUpdateManager.canInstall(getContext()));
        ret.put("hasFile", AppUpdateManager.getLastApk(getContext()) != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            AppUpdateManager.openInstallSettings(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject("Не удалось открыть настройки: " + e.getMessage());
        }
    }

    @PluginMethod
    public void installUpdate(PluginCall call) {
        Context ctx = getContext();
        File f = AppUpdateManager.getLastApk(ctx);
        if (f == null) { call.reject("Файл обновления не найден — скачайте заново"); return; }
        if (!AppUpdateManager.canInstall(ctx)) {
            try { AppUpdateManager.openInstallSettings(ctx); } catch (Exception ignored) {}
            call.reject("need_permission");
            return;
        }
        try {
            Uri uri = AppUpdateManager.uriFor(ctx, f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            Activity a = getActivity();
            if (a != null) a.startActivity(i); else ctx.startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Не удалось запустить установку: " + e.getMessage());
        }
    }

    // ---------- камера ----------

    @PluginMethod
    public void takePhoto(PluginCall call) {
        Activity act = getActivity();
        if (act == null) { call.reject("Приложение не активно — откройте его и повторите"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "camera");
            if (!dir.exists() && !dir.mkdirs()) { call.reject("Не удалось создать временную папку для снимка"); return; }
            File photo = new File(dir, "shot.jpg");
            if (photo.exists()) photo.delete();

            Uri uri = FileProvider.getUriForFile(getContext(),
                    getContext().getPackageName() + ".fileprovider", photo);

            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
            intent.setClipData(ClipData.newRawUri("photo", uri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);

            try {
                List<ResolveInfo> apps = getContext().getPackageManager()
                        .queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY);
                for (ResolveInfo ri : apps) {
                    getContext().grantUriPermission(ri.activityInfo.packageName, uri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                }
            } catch (Exception ignored) {}

            pendingPhotoCall = call;
            pendingPhotoFile = photo;
            act.startActivityForResult(intent, MainActivity.REQ_CAMERA);
        } catch (ActivityNotFoundException e) {
            pendingPhotoCall = null;
            pendingPhotoFile = null;
            call.reject("На устройстве нет приложения камеры");
        } catch (Exception e) {
            pendingPhotoCall = null;
            pendingPhotoFile = null;
            call.reject("Не удалось открыть камеру: " + e.getMessage());
        }
    }

    public static void finishPhoto(boolean ok) {
        PluginCall call = pendingPhotoCall;
        File file = pendingPhotoFile;
        pendingPhotoCall = null;
        pendingPhotoFile = null;
        if (call == null) return;

        if (!ok || file == null || !file.exists() || file.length() == 0) { call.reject("cancelled"); return; }

        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(file.getAbsolutePath(), bounds);

            int sample = 1;
            int longest = Math.max(bounds.outWidth, bounds.outHeight);
            while (longest / (sample * 2) >= MAX_SIDE) sample *= 2;

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            Bitmap bmp = BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
            if (bmp == null) { call.reject("Не удалось прочитать снимок"); return; }

            int rotation = 0;
            try {
                ExifInterface exif = new ExifInterface(file.getAbsolutePath());
                int o = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
                if (o == ExifInterface.ORIENTATION_ROTATE_90) rotation = 90;
                else if (o == ExifInterface.ORIENTATION_ROTATE_180) rotation = 180;
                else if (o == ExifInterface.ORIENTATION_ROTATE_270) rotation = 270;
            } catch (Exception ignored) {}

            if (rotation != 0) {
                Matrix m = new Matrix();
                m.postRotate(rotation);
                Bitmap rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), m, true);
                if (rotated != bmp) { bmp.recycle(); bmp = rotated; }
            }

            int w = bmp.getWidth();
            int h = bmp.getHeight();
            int big = Math.max(w, h);
            if (big > MAX_SIDE) {
                float k = (float) MAX_SIDE / big;
                Bitmap scaled = Bitmap.createScaledBitmap(bmp,
                        Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)), true);
                if (scaled != bmp) { bmp.recycle(); bmp = scaled; }
            }

            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 88, bos);
            int fw = bmp.getWidth();
            int fh = bmp.getHeight();
            bmp.recycle();

            JSObject ret = new JSObject();
            ret.put("base64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
            ret.put("mime", "image/jpeg");
            ret.put("width", fw);
            ret.put("height", fh);
            ret.put("bytes", bos.size());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Не удалось обработать снимок: " + e.getMessage());
        } finally {
            try { if (file.exists()) file.delete(); } catch (Exception ignored) {}
        }
    }

    // ---------- голосовые ----------

    private static void releaseVoice() {
        if (voiceRecorder != null) {
            try { voiceRecorder.release(); } catch (Exception ignored) {}
            voiceRecorder = null;
        }
    }

    @PluginMethod
    public void startVoice(PluginCall call) {
        Activity a = getActivity();
        if (a == null) { call.reject("Приложение не активно"); return; }
        if (getContext().checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            a.runOnUiThread(() -> a.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 1003));
            call.reject("need_permission");
            return;
        }
        if (voiceRecorder != null) { call.reject("Запись уже идёт"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "voice");
            if (!dir.exists()) dir.mkdirs();
            voiceFile = new File(dir, "voice.m4a");
            if (voiceFile.exists()) voiceFile.delete();
            android.media.MediaRecorder r = new android.media.MediaRecorder();
            r.setAudioSource(android.media.MediaRecorder.AudioSource.MIC);
            r.setOutputFormat(android.media.MediaRecorder.OutputFormat.MPEG_4);
            r.setAudioEncoder(android.media.MediaRecorder.AudioEncoder.AAC);
            r.setAudioEncodingBitRate(64000);
            r.setAudioSamplingRate(44100);
            r.setOutputFile(voiceFile.getAbsolutePath());
            r.prepare();
            r.start();
            voiceRecorder = r;
            voiceStarted = System.currentTimeMillis();
            call.resolve();
        } catch (Exception e) {
            releaseVoice();
            call.reject("Не удалось начать запись: " + e.getMessage());
        }
    }

    @PluginMethod
    public void voiceLevel(PluginCall call) {
        JSObject r = new JSObject();
        double level = 0;
        try {
            if (voiceRecorder != null) level = Math.min(1.0, voiceRecorder.getMaxAmplitude() / 20000.0);
        } catch (Exception ignored) {}
        r.put("level", level);
        call.resolve(r);
    }

    @PluginMethod
    public void stopVoice(PluginCall call) {
        if (voiceRecorder == null) { call.reject("Запись не идёт"); return; }
        long ms = System.currentTimeMillis() - voiceStarted;
        File f = voiceFile;
        try { voiceRecorder.stop(); } catch (Exception e) {
            releaseVoice();
            if (f != null && f.exists()) f.delete();
            call.reject("too_short");
            return;
        }
        releaseVoice();
        try {
            if (ms < 700 || f == null || !f.exists() || f.length() < 512) {
                if (f != null && f.exists()) f.delete();
                call.reject("too_short");
                return;
            }
            byte[] data = new byte[(int) f.length()];
            FileInputStream fis = new FileInputStream(f);
            int off = 0, n;
            while (off < data.length && (n = fis.read(data, off, data.length - off)) > 0) off += n;
            fis.close();
            f.delete();
            JSObject r = new JSObject();
            r.put("base64", Base64.encodeToString(data, Base64.NO_WRAP));
            r.put("mime", "audio/mp4");
            r.put("duration", Math.max(1, Math.round(ms / 1000f)));
            r.put("bytes", data.length);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Не удалось прочитать запись: " + e.getMessage());
        }
    }

    @PluginMethod
    public void cancelVoice(PluginCall call) {
        try { if (voiceRecorder != null) voiceRecorder.stop(); } catch (Exception ignored) {}
        releaseVoice();
        if (voiceFile != null && voiceFile.exists()) voiceFile.delete();
        voiceFile = null;
        call.resolve();
    }

    // ---------- скачивание / установка ----------

    private static String safeName(String n) {
        String s = (n == null ? "file.bin" : n).replaceAll("[\\\\/:*?\"<>|\\u0000-\\u001f]", "_");
        if (s.length() > 120) s = s.substring(s.length() - 120);
        return s.isEmpty() ? "file.bin" : s;
    }

    private static long copyCount(InputStream in, OutputStream out) throws Exception {
        byte[] buf = new byte[16384];
        int r;
        long total = 0;
        while ((r = in.read(buf)) != -1) { out.write(buf, 0, r); total += r; }
        out.flush();
        return total;
    }

    private byte[] fetchUrl(String url, long limit) throws Exception {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(120000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "ChatT2020");
            int code = c.getResponseCode();
            if (code != 200) throw new Exception("Сервер ответил " + code);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            InputStream in = c.getInputStream();
            byte[] buf = new byte[16384];
            int r;
            long total = 0;
            while ((r = in.read(buf)) != -1) {
                bos.write(buf, 0, r);
                total += r;
                if (total > limit) throw new Exception("файл слишком большой");
            }
            in.close();
            return bos.toByteArray();
        } finally { if (c != null) c.disconnect(); }
    }

    @PluginMethod
    public void saveImage(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("url is required"); return; }

        if (Build.VERSION.SDK_INT < 29 && getContext().checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            Activity a = getActivity();
            if (a != null) a.runOnUiThread(() -> a.requestPermissions(
                    new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1002));
            call.reject("Разрешите доступ к памяти и нажмите «Скачать» ещё раз");
            return;
        }

        Context app = getContext().getApplicationContext();
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                String name = url.substring(url.lastIndexOf('/') + 1);
                int q = name.indexOf('?');
                if (q >= 0) name = name.substring(0, q);
                if (!name.matches("[A-Za-z0-9._-]+")) name = "photo-" + System.currentTimeMillis() + ".jpg";
                String mime = name.endsWith(".png") ? "image/png"
                        : name.endsWith(".webp") ? "image/webp" : "image/jpeg";

                byte[] data = fetchUrl(url, 40L * 1024 * 1024);
                String saved;
                if (Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues v = new android.content.ContentValues();
                    v.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                    v.put(MediaStore.Images.Media.MIME_TYPE, mime);
                    v.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Chat T2020");
                    v.put(MediaStore.Images.Media.IS_PENDING, 1);
                    Uri item = app.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                    if (item == null) throw new Exception("галерея отклонила запись");
                    OutputStream os = app.getContentResolver().openOutputStream(item);
                    os.write(data); os.flush(); os.close();
                    v.clear();
                    v.put(MediaStore.Images.Media.IS_PENDING, 0);
                    app.getContentResolver().update(item, v, null, null);
                    saved = "Pictures/Chat T2020/" + name;
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(
                            Environment.DIRECTORY_PICTURES), "Chat T2020");
                    if (!dir.exists()) dir.mkdirs();
                    File f = new File(dir, name);
                    FileOutputStream fos = new FileOutputStream(f);
                    fos.write(data); fos.flush(); fos.close();
                    MediaScannerConnection.scanFile(app, new String[]{f.getAbsolutePath()}, new String[]{mime}, null);
                    saved = f.getAbsolutePath();
                }
                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("path", saved);
                ret.put("bytes", data.length);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Не удалось сохранить: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("url is required"); return; }
        String name = safeName(call.getString("name", "file.bin"));
        String mime = call.getString("mime", "application/octet-stream");
        if (mime == null || mime.isEmpty()) mime = "application/octet-stream";

        if (Build.VERSION.SDK_INT < 29 && getContext().checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            Activity a = getActivity();
            if (a != null) a.runOnUiThread(() -> a.requestPermissions(
                    new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1004));
            call.reject("Разрешите доступ к памяти и нажмите «Скачать» ещё раз");
            return;
        }

        Context app = getContext().getApplicationContext();
        String fName = name, fMime = mime;
        Executors.newSingleThreadExecutor().execute(() -> {
            HttpURLConnection c = null;
            InputStream in = null;
            OutputStream out = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(120000);
                c.setInstanceFollowRedirects(true);
                c.setRequestProperty("User-Agent", "ChatT2020");
                if (c.getResponseCode() != 200) throw new Exception("Сервер ответил " + c.getResponseCode());
                in = c.getInputStream();
                long total;
                String saved;
                if (Build.VERSION.SDK_INT >= 29) {
                    android.content.ContentValues v = new android.content.ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, fName);
                    v.put(MediaStore.Downloads.MIME_TYPE, fMime);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Chat T2020");
                    v.put(MediaStore.Downloads.IS_PENDING, 1);
                    Uri item = app.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (item == null) throw new Exception("хранилище отклонило запись");
                    out = app.getContentResolver().openOutputStream(item);
                    total = copyCount(in, out);
                    out.close(); out = null;
                    v.clear();
                    v.put(MediaStore.Downloads.IS_PENDING, 0);
                    app.getContentResolver().update(item, v, null, null);
                    saved = "Download/Chat T2020/" + fName;
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(
                            Environment.DIRECTORY_DOWNLOADS), "Chat T2020");
                    if (!dir.exists()) dir.mkdirs();
                    File f = new File(dir, fName);
                    out = new FileOutputStream(f);
                    total = copyCount(in, out);
                    out.close(); out = null;
                    MediaScannerConnection.scanFile(app, new String[]{f.getAbsolutePath()}, new String[]{fMime}, null);
                    saved = f.getAbsolutePath();
                }
                JSObject r = new JSObject();
                r.put("saved", true);
                r.put("path", saved);
                r.put("bytes", total);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Не удалось сохранить: " + e.getMessage());
            } finally {
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                try { if (out != null) out.close(); } catch (Exception ignored) {}
                if (c != null) c.disconnect();
            }
        });
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("url is required"); return; }
        String name = safeName(call.getString("name", "app.apk"));
        if (!name.toLowerCase().endsWith(".apk")) name = name + ".apk";
        Context ctx = getContext();
        if (!AppUpdateManager.canInstall(ctx)) {
            try { AppUpdateManager.openInstallSettings(ctx); } catch (Exception ignored) {}
            call.reject("need_permission");
            return;
        }
        Context app = ctx.getApplicationContext();
        String fName = name;
        Executors.newSingleThreadExecutor().execute(() -> {
            HttpURLConnection c = null;
            InputStream in = null;
            FileOutputStream out = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(120000);
                c.setRequestProperty("User-Agent", "ChatT2020");
                if (c.getResponseCode() != 200) throw new Exception("Сервер ответил " + c.getResponseCode());
                File outFile = new File(app.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "install-" + fName);
                in = c.getInputStream();
                out = new FileOutputStream(outFile);
                long total = copyCount(in, out);
                out.close(); out = null;
                if (total < 1024) throw new Exception("это не APK-файл");
                Uri uri = AppUpdateManager.uriFor(app, outFile);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                Activity a = getActivity();
                if (a != null) a.runOnUiThread(() -> { try { a.startActivity(i); } catch (Exception ignored) {} });
                else app.startActivity(i);
                JSObject r = new JSObject();
                r.put("started", true);
                r.put("bytes", total);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Не удалось установить: " + e.getMessage());
            } finally {
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                try { if (out != null) out.close(); } catch (Exception ignored) {}
                if (c != null) c.disconnect();
            }
        });
    }

    // ---------- диагностика и настройки ----------

    @PluginMethod
    public void getDiagnostics(PluginCall call) {
        Context ctx = getContext();
        JSObject r = new JSObject();
        try {
            android.content.pm.PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            r.put("versionCode", PackageInfoCompat.getLongVersionCode(pi));
            r.put("versionName", pi.versionName);
        } catch (Exception e) {
            r.put("versionCode", -1);
            r.put("versionName", "?");
        }
        r.put("device", Build.MANUFACTURER + " " + Build.MODEL + " / Android " + Build.VERSION.RELEASE);
        r.put("serviceRunning", ChatForegroundService.isRunning());
        r.put("socketConnected", ChatForegroundService.isConnected());
        r.put("appInForeground", ChatForegroundService.appInForeground);
        String t = prefs().getString("token", "");
        r.put("hasToken", t != null && !t.isEmpty());
        r.put("notificationsEnabled", NotificationManagerCompat.from(ctx).areNotificationsEnabled());
        if (Build.VERSION.SDK_INT >= 26) {
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            android.app.NotificationChannel msg = nm.getNotificationChannel(ChatForegroundService.MSG_CHANNEL);
            android.app.NotificationChannel fg = nm.getNotificationChannel(ChatForegroundService.FG_CHANNEL);
            r.put("msgChannel", msg == null ? "нет канала" : ("importance=" + msg.getImportance()));
            r.put("fgChannel", fg == null ? "нет канала" : ("importance=" + fg.getImportance()));
        }
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            r.put("batteryUnrestricted", pm.isIgnoringBatteryOptimizations(ctx.getPackageName()));
        } catch (Exception e) { r.put("batteryUnrestricted", "unknown"); }
        call.resolve(r);
    }

    @PluginMethod
    public void testNotification(PluginCall call) {
        try {
            ChatForegroundService.testNotification(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject("Ошибка теста: " + e.getMessage());
        }
    }

    @PluginMethod
    public void testBadge(PluginCall call) {
        Integer c = call.getInt("count", 5);
        ChatForegroundService.setBadge(getContext(), c == null ? 5 : c);
        call.resolve();
    }

    @PluginMethod
    public void startServiceNow(PluginCall call) {
        String token = prefs().getString("token", null);
        if (token == null || token.isEmpty()) {
            call.reject("Нет сохранённого токена — выйдите и войдите в аккаунт заново");
            return;
        }
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), ChatForegroundService.class));
            call.resolve();
        } catch (Exception e) {
            call.reject("Не удалось запустить сервис: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            i.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Откройте настройки уведомлений вручную");
        }
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getContext().getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
            } catch (Exception e2) {
                call.reject("Откройте настройки батареи вручную");
            }
        }
    }

    @PluginMethod
    public void openAutoStart(PluginCall call) {
        String[][] targets = {
                {"com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
                {"com.huawei.systemmanager", "com.huawei.systemmanager.appcontrol.activity.StartupAppControlActivity"},
                {"com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"},
                {"com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"},
                {"com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"},
                {"com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"},
                {"com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},
                {"com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"}
        };
        for (String[] t : targets) {
            try {
                Intent i = new Intent();
                i.setComponent(new ComponentName(t[0], t[1]));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
                return;
            } catch (Exception ignored) {}
        }
        try {
            Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Откройте настройки приложения вручную");
        }
    }

    // ---------- внутреннее ----------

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
            if (getActivity() != null) getActivity().startActivity(i);
            else { i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i); }
        } catch (Exception e) {
            Log.w("ChatServicePlugin", "battery settings unavailable", e);
        }
    }
}