package ru.t2020.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

import java.net.URI;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import io.socket.client.IO;
import io.socket.client.Socket;

public class ChatForegroundService extends Service {

    public static volatile boolean appInForeground = false;
    public static volatile boolean running = false;
    public static volatile boolean connected = false;

    private static final String TAG = "ChatFgService";
    private static final String SERVER_URL = "https://chat.t2020.ru";
    private static final String PREFS = "chat_service";
    private static final int FG_ID = 1001;
    public static final String FG_CHANNEL = "chat_service_v2";
    public static final String MSG_CHANNEL = "chat_messages_v3";

    private static final AtomicInteger unread = new AtomicInteger(0);
    private static final List<Integer> shownIds = new ArrayList<>();

    private Socket socket;
    private long myUserId = -1;
    private int notifId = 2000;
    private static long lastAuthNotify = 0;

    public static boolean isRunning() { return running; }
    public static boolean isConnected() { return connected; }

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel fg = new NotificationChannel(FG_CHANNEL, "Соединение", NotificationManager.IMPORTANCE_LOW);
            fg.setShowBadge(false);
            nm.createNotificationChannel(fg);

            NotificationChannel msg = new NotificationChannel(MSG_CHANNEL, "Сообщения", NotificationManager.IMPORTANCE_HIGH);
            msg.setShowBadge(true);
            msg.enableLights(true);
            msg.enableVibration(true);
            nm.createNotificationChannel(msg);
        }
    }

    public static void testNotification(Context ctx) {
        ensureChannels(ctx);
        BadgeHelper.set(ctx, 3);
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(ctx, MSG_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_chat)
                .setContentTitle("Тест Chat T2020")
                .setContentText("Если вы видите это — уведомления работают")
                .setStyle(new NotificationCompat.BigTextStyle().bigText("Если вы видите это — уведомления работают. Значок должен показать 3."))
                .setNumber(3)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(9999, n);
    }

    public static void setBadge(Context ctx, int count) {
        int n = Math.max(0, count);
        unread.set(n);
        BadgeHelper.set(ctx.getApplicationContext(), n);
        if (n == 0) clearShown(ctx);
    }

    public static void clearBadge(Context ctx) { setBadge(ctx, 0); }

    private static void clearShown(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            synchronized (shownIds) {
                for (Integer id : shownIds) {
                    try { nm.cancel(id); } catch (Exception ignored) {}
                }
                shownIds.clear();
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForegroundCompat();
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String token = prefs.getString("token", null);
        myUserId = prefs.getLong("userId", -1);
        if (token == null || token.isEmpty()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        connect(token);
        return START_STICKY;
    }

    private void startForegroundCompat() {
        Notification n = new NotificationCompat.Builder(this, FG_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_chat)
                .setContentTitle("Chat T2020")
                .setContentText("На связи — уведомления включены")
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(FG_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        } else {
            startForeground(FG_ID, n);
        }
    }

    private void connect(String token) {
        try {
            if (socket != null) {
                socket.off();
                socket.disconnect();
                socket.close();
                socket = null;
            }
            IO.Options opts = new IO.Options();
            Map<String, String> auth = new HashMap<>();
            auth.put("token", token);
            opts.auth = auth;
            opts.transports = new String[]{"websocket"};
            opts.forceNew = true;
            opts.reconnection = true;
            opts.reconnectionDelay = 3000;
            opts.reconnectionDelayMax = 60000;
            opts.timeout = 20000;

            socket = IO.socket(URI.create(SERVER_URL), opts);
            socket.on(Socket.EVENT_CONNECT, args -> { connected = true; Log.i(TAG, "socket connected"); });
            socket.on(Socket.EVENT_DISCONNECT, args -> { connected = false; Log.i(TAG, "socket disconnected"); });
            socket.on("message", args -> {
                if (args.length > 0 && args[0] instanceof JSONObject) handleMessage((JSONObject) args[0]);
            });
            socket.on(Socket.EVENT_CONNECT_ERROR, args -> {
                connected = false;
                String err = args.length > 0 ? String.valueOf(args[0]) : "";
                Log.w(TAG, "connect_error: " + err);
                if (err.contains("Invalid token") || err.contains("Authentication")) {
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove("token").remove("userId").apply();
                    long now = System.currentTimeMillis();
                    if (now - lastAuthNotify > 3600000L) {
                        lastAuthNotify = now;
                        showMessageNotification("Chat T2020",
                                "Сессия истекла — откройте приложение и войдите снова", unread.get());
                    }
                    stopSelf();
                }
            });
            socket.connect();
        } catch (Exception e) {
            Log.e(TAG, "connect failed", e);
        }
    }

    private void handleMessage(JSONObject m) {
        try {
            if (appInForeground) return;
            long userId = m.optLong("userId", -1);
            if (myUserId != -1 && userId == myUserId) return;
            String username = m.optString("username", "Сообщение");
            String text = m.optString("text", "");
            if (text.isEmpty()) return;
            int n = unread.incrementAndGet();
            BadgeHelper.set(getApplicationContext(), n);
            showMessageNotification(username, text, n);
        } catch (Exception e) {
            Log.e(TAG, "handleMessage", e);
        }
    }

    private void showMessageNotification(String title, String text, int number) {
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        int id = notifId++;
        Notification n = new NotificationCompat.Builder(this, MSG_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_chat)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setNumber(Math.max(1, number))
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        getSystemService(NotificationManager.class).notify(id, n);
        synchronized (shownIds) { shownIds.add(id); }
    }

    @Override
    public void onDestroy() {
        running = false;
        connected = false;
        if (socket != null) {
            socket.off();
            socket.disconnect();
            socket.close();
            socket = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}