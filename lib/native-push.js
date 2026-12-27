import { Capacitor, registerPlugin } from '@capacitor/core';

const ChatService = registerPlugin('ChatService');

export async function startNativePush(token) {
  if (!Capacitor.isNativePlatform() || !token) return;
  try {
    await ChatService.start({ token });
    ChatService.checkUpdate().catch(() => {});
  } catch (e) {
    console.warn('native push start:', e);
  }
}

export async function stopNativePush() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ChatService.stop();
  } catch (e) {
    console.warn('native push stop:', e);
  }
}