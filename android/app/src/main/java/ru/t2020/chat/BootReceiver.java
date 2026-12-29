package ru.t2020.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import androidx.core.content.ContextCompat;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        String token = context.getSharedPreferences("chat_service", Context.MODE_PRIVATE).getString("token", null);
        if (token == null) return;
        try {
            ContextCompat.startForegroundService(context, new Intent(context, ChatForegroundService.class));
        } catch (Exception e) {
            Log.w("BootReceiver", "cannot start on boot", e);
        }
    }
}