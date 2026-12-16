export const MODULE_ID = 'character-chat-selector';
export const FALLBACK = 'icons/svg/mystery-man.svg';

const borders = new Set(['default', 'none', 'square', 'circle', 'minimalist', 'cyber']);

export function canDecorate(message, settings) {
    if (!settings.showPortrait || !message.visible || message.isContentVisible === false) return false;
    const { flags = {}, speaker } = message;
    if (!speaker || flags[MODULE_ID]?.skip || flags['smartphone-widget']?.isSmartphoneMessage
        || flags['visual-novel-maker']?.liveText) return false;
    if (flags.core?.external) {
        return settings.allowedModuleFlags.split(',').some(name => Object.hasOwn(flags, name.trim()));
    }
    return true;
}

export function portraitTheme(settings, user, personal) {
    const theme = settings.allowPersonalThemes ? personal : null;
    const userColor = user?.color?.css || user?.color?.toString() || '#4b4a44';
    const primary = (theme?.useUserColor ?? settings.useUserColor)
        ? userColor : theme?.borderColor ?? settings.portraitBorderColor;
    const secondary = (theme?.useSecondary ?? settings.useSecondaryColor)
        ? theme?.secondaryColor ?? settings.secondaryColor : primary;
    const border = theme?.borderStyle ?? settings.portraitBorder;
    return {
        border: borders.has(border) ? border : 'default',
        size: Math.min(100, Math.max(20, theme?.portraitSize ?? settings.portraitSize)),
        primary,
        secondary,
        glow: theme?.useGlow ?? settings.useGlowEffect,
        glowColor: theme?.glowColor ?? settings.glowColor,
        strength: Math.min(20, Math.max(0, theme?.glowStrength ?? settings.glowStrength)),
        chatBorder: settings.useUserBorder ? userColor : settings.chatBorderColor
    };
}

export function resolvePortrait(message, settings, world) {
    if (message.flags?.[MODULE_ID]?.alias) return { src: FALLBACK };
    const { actor, token, scene } = message.speaker;
    const fromScene = scene && token ? world.scenes.get(scene)?.tokens.get(token) : null;
    const linked = fromScene && (!actor || fromScene.actorId === actor) ? fromScene : null;
    const base = actor ? world.actors.get(actor) : null;
    const target = settings.speakAsToken ? linked?.actor ?? base : base ?? linked?.actor;
    const texture = settings.speakAsToken && (linked?.texture?.src || base?.prototypeToken?.texture?.src);
    const src = texture || target?.img || message.author?.avatar || FALLBACK;
    const hpActor = token ? linked?.actor : base?.prototypeToken?.actorLink ? base : null;
    return { src, target, hpActor };
}

export function damageFraction(actor, settings) {
    if (!actor || !settings.useHpTint) return 0;
    const value = path => path.split('.').reduce((data, key) => data?.[key], actor);
    const current = value(settings.hpCurrentPath);
    const max = value(settings.hpMaxPath);
    if (!Number.isFinite(current) || !Number.isFinite(max) || max <= 0) return 0;
    return Math.min(1, Math.max(0, 1 - current / max));
}
