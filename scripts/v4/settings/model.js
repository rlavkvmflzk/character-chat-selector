export const MODULE_ID = 'character-chat-selector';
export const ROOT = 'CHATSELECTOR.V4.Settings';

const fields = {
    showSelector: { default: true },
    speakAsToken: { default: false, hint: ROOT + '.TokenHint' },
    enableHotkeys: { default: false },
    hotkeyModifier: { default: 'Control', choices: ['Control', 'Control+Shift', 'Control+Alt', 'Shift'], depends: 'enableHotkeys' },
    enableThumbnailPreview: { default: true },
    dropdownBackground: { default: '#000000B3' },
    dropdownTextColor: { default: '#f0f0f0' },
    dropdownBorderColor: { default: '#7a7971' },
    dropdownHoverColor: { default: '#FFFFFF1A' },
    showPortrait: { default: true },
    portraitSize: { default: 36, range: [20, 100, 2], unit: 'px', flag: 'portraitSize' },
    portraitBorder: { default: 'default', choices: ['default', 'none', 'square', 'circle', 'minimalist', 'cyber'], flag: 'borderStyle' },
    useUserColor: { default: true, flag: 'useUserColor' },
    portraitBorderColor: { default: '#000000', unless: 'useUserColor', flag: 'borderColor' },
    useSecondaryColor: { default: false, flag: 'useSecondary' },
    secondaryColor: { default: '#2b2a24', depends: 'useSecondaryColor', flag: 'secondaryColor' },
    useGlowEffect: { default: false, flag: 'useGlow' },
    glowColor: { default: '#ffffff80', depends: 'useGlowEffect', flag: 'glowColor' },
    glowStrength: { default: 5, range: [0, 20, 1], unit: 'px', depends: 'useGlowEffect', flag: 'glowStrength' },
    useUserBorder: { default: true },
    chatBorderColor: { default: '#000000', unless: 'useUserBorder' },
    useHpTint: { default: false, hint: 'CHATSELECTOR.Settings.UseHpTint.Hint' },
    hpTintIntensity: { default: 0.6, range: [0, 1, 0.05], unit: '%', depends: 'useHpTint' },
    enableMarkdown: { default: true, label: ROOT + '.Markdown', hint: ROOT + '.MarkdownHint' },
    enableRuby: { default: true },
    rubyTextSize: { default: 0.5, name: 'RubySize', range: [0.1, 2, 0.1], unit: 'em', depends: 'enableRuby' },
    rubyTextColor: { default: '#666666', name: 'RubyColor', depends: 'enableRuby' },
    enableNotificationSound: { default: false, label: ROOT + '.EnableSound' },
    playNotificationForSelf: { default: false, label: ROOT + '.PlayOwn', depends: 'enableNotificationSound' },
    notificationSoundPath: { default: 'sounds/notify.wav', label: ROOT + '.File', depends: 'enableNotificationSound', file: true },
    notificationVolume: { default: 0.5, label: ROOT + '.Volume', range: [0, 1, 0.05], unit: '%', depends: 'enableNotificationSound' },
    hideDnd5ePortrait: { default: false, name: 'HidePortrait', system: 'dnd5e' },
    hideWfrp4ePortrait: { default: false, label: ROOT + '.HideWarhammer', system: 'wfrp4e' },
    allowPersonalThemes: { default: true, world: true, hint: 'CHATSELECTOR.Settings.AllowPersonalThemes.Hint' },
    allowedModuleFlags: { default: 'foundryvtt-simple-calendar,theatre', world: true, hint: 'CHATSELECTOR.Settings.AllowedModuleFlags.Hint' },
    hpCurrentPath: { default: 'system.attributes.hp.value', world: true },
    hpMaxPath: { default: 'system.attributes.hp.max', world: true },
    enableChatOptimization: { default: true, inactive: true },
    maxChatMessages: { default: 50, inactive: true },
    chatBatchSize: { default: 20, inactive: true },
    factoryReset: { default: false, inactive: true }
};

export const settings = Object.entries(fields).map(([key, field]) => ({
    ...field, key,
    scope: field.world ? 'world' : 'client',
    type: field.default.constructor,
    label: field.label ?? 'CHATSELECTOR.Settings.' + (field.name ?? key[0].toUpperCase() + key.slice(1)) + '.Name'
}));

export const hexColor = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;

export function replaceRgb(previous, rgb) {
    return rgb + (hexColor.test(previous) ? previous.slice(7) : '');
}

export function available(field, game) {
    return !field.inactive && (!field.world || game.user.isGM) && (!field.system || field.system === game.system.id);
}

export function disabled(field, draft) {
    return (field.depends && !draft[field.depends]) || (field.unless && draft[field.unless]) || false;
}

export function registerPreferences(game, onChange) {
    let changes;
    const changed = key => {
        if (changes) changes.add(key);
        else onChange([key]);
    };

    for (const {key, scope, type, default: value, inactive} of settings) {
        game.settings.register(MODULE_ID, key, {
            scope, type, default: value, config: false,
            ...(!inactive && { onChange: () => changed(key) })
        });
    }

    function read() {
        return Object.fromEntries(settings.map(({key}) => [key, game.settings.get(MODULE_ID, key)]));
    }

    async function save(baseline, draft, { reset = false } = {}) {
        if (changes) throw new Error('CCS settings busy');
        changes = new Set();
        try {
            const pending = settings.filter(field => reset
                ? !field.world && !field.inactive
                : available(field, game) && draft[field.key] !== baseline[field.key]);
            const current = read();
            if (!reset && pending.some(({key}) => current[key] !== baseline[key] && current[key] !== draft[key])) {
                return { conflict: true };
            }

            for (const field of pending) {
                const { key } = field;
                const value = reset ? field.default : draft[key];
                if (current[key] === value) continue;
                await game.settings.set(MODULE_ID, key, value);
                changes.add(key);
            }

            const updated = read();
            if (reset) {
                for (const flag of ['hotkeyBindings', 'favoriteActors', 'userTheme']) {
                    if (game.user.getFlag(MODULE_ID, flag) == null) continue;
                    await game.user.unsetFlag(MODULE_ID, flag);
                    changes.add(flag);
                }
            } else if (pending.some(field => field.flag)) {
                const theme = settings.filter(field => field.flag);
                const previous = game.user.getFlag(MODULE_ID, 'userTheme');
                if (theme.some(({flag, key}) => previous?.[flag] !== updated[key])) {
                    const data = Object.fromEntries(theme.map(({flag, key}) => [flag, updated[key]]));
                    await game.user.setFlag(MODULE_ID, 'userTheme', data);
                    changes.add('userTheme');
                }
            }
            return { values: updated };
        } finally {
            const keys = [...changes];
            changes = null;
            if (keys.length) onChange(keys);
        }
    }

    return { read, save };
}
