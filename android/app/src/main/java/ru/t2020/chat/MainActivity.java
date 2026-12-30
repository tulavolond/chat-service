package ru.t2020.chat;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    public static final int REQ_CAMERA = 4711;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ChatServicePlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onResume() {
        super.onResume();
        ChatForegroundService.appInForeground = true;
    }

    @Override
    public void onPause() {
        super.onPause();
        ChatForegroundService.appInForeground = false;
    }

    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_CAMERA) {
            ChatServicePlugin.finishPhoto(resultCode == Activity.RESULT_OK);
        }
    }
}