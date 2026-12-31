package ru.t2020.chat;

import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;

public final class BadgeHelper {

    private static final String TAG = "BadgeHelper";

    private BadgeHelper() {}

    private static String launcherClass(Context ctx) {
        try {
            Intent i = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (i != null && i.getComponent() != null) return i.getComponent().getClassName();
        } catch (Exception ignored) {}
        return "ru.t2020.chat.MainActivity";
    }

    public static void set(Context ctx, int count) {
        int n = Math.max(0, count);
        huawei(ctx, n);
        samsung(ctx, n);
    }

    private static void huawei(Context ctx, int n) {
        try {
            Bundle b = new Bundle();
            b.putString("package", ctx.getPackageName());
            b.putString("class", launcherClass(ctx));
            b.putInt("badgenumber", n);
            ctx.getContentResolver().call(
                    Uri.parse("content://com.huawei.android.launcher.settings/badge/"),
                    "change_badge", null, b);
        } catch (Throwable t) {
            Log.d(TAG, "huawei badge unavailable: " + t.getMessage());
        }
    }

    private static void samsung(Context ctx, int n) {
        try {
            String pkg = ctx.getPackageName();
            String cls = launcherClass(ctx);
            ContentValues cv = new ContentValues();
            cv.put("package", pkg);
            cv.put("class", cls);
            cv.put("badgecount", n);
            Uri uri = Uri.parse("content://com.sec.badge/apps");
            int updated = ctx.getContentResolver().update(uri, cv, "package=? AND class=?", new String[]{pkg, cls});
            if (updated == 0) ctx.getContentResolver().insert(uri, cv);
        } catch (Throwable t) {
            Log.d(TAG, "samsung badge unavailable: " + t.getMessage());
        }
    }
}