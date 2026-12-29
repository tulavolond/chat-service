package ru.t2020.chat;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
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
}