package ru.t2020.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class UpdateActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!AppUpdateManager.ACTION_INSTALL.equals(intent.getAction())) return;
        String url = intent.getStringExtra("apkUrl");
        if (url == null) return;
        AppUpdateManager.downloadAndInstall(context, url);
    }
}