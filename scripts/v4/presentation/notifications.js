import { MODULE_ID } from './model.js';

export function notifyChat(message, options, userId) {
    if (!message.visible || message.isContentVisible === false || options?.notify === false) return;
    const get = key => game.settings.get(MODULE_ID, key);
    if (!get('enableNotificationSound')) return;
    if ((message.isAuthor ?? (game.user.id === userId)) && !get('playNotificationForSelf')) return;
    const src = get('notificationSoundPath');
    if (!src) return;
    const volume = get('notificationVolume');
    const sound = foundry.audio.AudioHelper.play({ src, volume, loop: false }, false);
    sound?.catch?.(error => console.warn('Character Chat Selector | Notification sound', error));
}
