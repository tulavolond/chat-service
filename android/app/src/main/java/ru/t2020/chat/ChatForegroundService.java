package ru.t2020.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

import java.net.URI;
import java.util.HashMap;
import java.util.Map;

import io.socket.client.IO;
import io.socket.client.Socket;

public class ChatForegroundService extends Service {

    public static volatile boolean appInForeground = false;

    private static final String TAG = "ChatFgService";
    private static final String SERVER_URL = "https://chat.t2020.ru";
    private static final String PREFS = "chat_service";
    private static final int FG_ID = 1001;
    private static final String FG_CHANNEL = "chat_service";
    private static final String MSG_CHANNEL = "chat_messages";

    private Socket socket;
    private long myUserId = -1;
    private int notifId = 2000;
    private static long lastAuthNotify = 0;

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            NotificationChannel fg = new NotificationChannel(
                    FG_CHANNEL, "Соединение", NotificationManager.IMPORTANCE_MIN);
            fg.setShowBadge(false);
            nm.createNotificationChannel(fg);
            nm.createNotificationChannel(new NotificationChannel(
                    MSG_CHANNEL, "Сообщения", NotificationManager.IMPORTANCE_HIGH));
        }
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
                .setPriority(NotificationCompat.PRIORITY_MIN)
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
            opts.reconnectionDelay = 2000;
            opts.reconnectionDelayMax = 30000;
            opts.timeout = 20000;

            socket = IO.socket(URI.create(SERVER_URL), opts);
            socket.on(Socket.EVENT_CONNECT, args -> Log.i(TAG, "socket connected"));
            socket.on("message", args -> {
                if (args.length > 0 && args[0] instanceof JSONObject) {
                    handleMessage((JSONObject) args[0]);
                }
            });
            socket.on(Socket.EVENT_CONNECT_ERROR, args -> {
                String err = args.length > 0 ? String.valueOf(args[0]) : "";
                Log.w(TAG, "connect_error: " + err);
                if (err.contains("Invalid token") || err.contains("Authentication")) {
                    // Токен устарел: стираем его, чтобы сервис не пытался
                    // подключаться со старым токеном при каждом перезапуске.
                    getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                            .remove("token").remove("userId").apply();
                    // Уведомление показываем не чаще раза в час — без спама.
                    long now = System.currentTimeMillis();
                    if (now - lastAuthNotify > 3600000L) {
                        lastAuthNotify = now;
                        showMessageNotification("Chat T2020",
                                "Сессия истекла — откройте приложение и войдите снова");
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
            if (appInForeground) return; // приложение открыто — сообщение и так видно
            long userId = m.optLong("userId", -1);
            if (myUserId != -1 && userId == myUserId) return; // свои сообщения не пушим
            String username = m.optString("username", "Сообщение");
            String text = m.optString("text", "");
            if (text.isEmpty()) return;
            showMessageNotification(username, text);
        } catch (Exception e) {
            Log.e(TAG, "handleMessage", e);
        }
    }

    private void showMessageNotification(String title, String text) {
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, MSG_CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_chat)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        getSystemService(NotificationManager.class).notify(notifId++, n);
    }

    @Override
    public void onDestroy() {
        if (socket != null) {
            socket.off();
            socket.disconnect();
            socket.close();
            socket = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}