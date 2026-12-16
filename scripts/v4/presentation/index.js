import { createEffects, setTint } from './effects.js';
import { MODULE_ID, FALLBACK, canDecorate, portraitTheme, resolvePortrait } from './model.js';
import { notifyChat } from './notifications.js';

const settingsKeys = [
    'showPortrait', 'speakAsToken', 'allowedModuleFlags', 'allowPersonalThemes',
    'portraitSize', 'portraitBorder', 'useUserColor', 'portraitBorderColor',
    'useSecondaryColor', 'secondaryColor', 'useGlowEffect', 'glowStrength', 'glowColor',
    'useUserBorder', 'chatBorderColor', 'hideDnd5ePortrait', 'hideWfrp4ePortrait',
    'useHpTint', 'hpTintIntensity', 'hpCurrentPath', 'hpMaxPath'
];

function readSettings() {
    return Object.fromEntries(settingsKeys.map(key => [key, game.settings.get(MODULE_ID, key)]));
}

const imageChecks = new Map();

function checkImage(src) {
    if (imageChecks.has(src)) return imageChecks.get(src);
    const check = new Promise(resolve => {
        const image = new Image();
        image.onload = () => resolve(src);
        image.onerror = () => {
            imageChecks.delete(src);
            resolve(FALLBACK);
        };
        image.src = src;
    });
    if (imageChecks.size >= 128) imageChecks.delete(imageChecks.keys().next().value);
    imageChecks.set(src, check);
    return check;
}

function fillFrame(frame, src) {
    if (/\.(webm|mp4|m4v|ogv)(?:[?#]|$)/i.test(src)) {
        const video = frame.ownerDocument.createElement('video');
        Object.assign(video, { muted: true, preload: 'metadata', playsInline: true });
        video.addEventListener('error', () => {
            video.remove();
            fillFrame(frame, FALLBACK);
        }, { once: true });
        video.src = src;
        frame.append(video);
        return;
    }
    // Foundry가 전송마다 로그 전체의 img 로딩을 기다려서 크기가 고정된 초상화는 배경으로 표시한다.
    checkImage(src).then(url => { frame.style.backgroundImage = 'url(' + JSON.stringify(url) + ')'; });
}

function buildPortrait(doc, theme, src) {
    const portrait = doc.createElement('ccs-chat-portrait');
    portrait.dataset.border = theme.border;
    portrait.style.setProperty('--ccs-size', theme.size + 'px');
    portrait.style.setProperty('--ccs-primary', theme.primary);
    portrait.style.setProperty('--ccs-secondary', theme.secondary);
    if (theme.glow) {
        portrait.classList.add('ccs-energy');
        portrait.style.setProperty('--ccs-glow', theme.glowColor);
        portrait.style.setProperty('--ccs-strength', theme.strength + 'px');
    }
    if (theme.glow || theme.border === 'cyber' || (theme.border !== 'none' && theme.primary !== theme.secondary)) {
        const ring = doc.createElement('span');
        ring.className = 'ccs-ring';
        portrait.append(ring);
    }
    const frame = doc.createElement('span');
    frame.className = 'ccs-face';
    fillFrame(frame, src);
    portrait.append(frame);
    return portrait;
}

export function previewPortrait(container, settings, user) {
    if (!settings.showPortrait) return container.replaceChildren();
    const theme = portraitTheme(settings, user);
    const portrait = buildPortrait(container.ownerDocument, theme, user?.avatar || FALLBACK);
    portrait.classList.toggle('ccs-energized', theme.glow);
    if (settings.useHpTint) setTint(portrait, 0.5, settings.hpTintIntensity);
    container.replaceChildren(portrait);
}

function bindSheet(portrait, target) {
    if (!target || !target.testUserPermission(game.user, 'LIMITED')) return;
    portrait.tabIndex = 0;
    portrait.setAttribute('role', 'button');
    portrait.setAttribute('aria-label', portrait.message.alias || target.name);
    portrait.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        portrait.click();
    });
    portrait.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        const { target: actor } = resolvePortrait(portrait.message, portrait.settings, game);
        if (actor?.testUserPermission(game.user, 'LIMITED')) actor.sheet?.render(true);
    });
}

function removeDecoration(card) {
    if (!card.hasAttribute('data-ccs-system')) return;
    card.querySelector(':scope > .message-header ccs-chat-portrait')?.remove();
    card.classList.remove('ccs-decorated', 'ccs-hide-original', 'ccs-prose');
    card.style.removeProperty('--ccs-border');
    card.style.removeProperty('--ccs-avatar-size');
    delete card.dataset.ccsSystem;
}

function isChatText(message, card) {
    if (message.isRoll || message.rolls?.length || (message.type && message.type !== 'base')
        || message.flags?.core?.external || card.classList.contains('compact')) return false;
    const body = card.querySelector(':scope > .message-content');
    return body && !body.querySelector('article, section, div, form, button, table, [data-action], .chat-card, .dice-roll');
}

function decorate(message, card, settings, effects) {
    removeDecoration(card);
    const header = card.querySelector(':scope > .message-header');
    const sender = header?.querySelector('.message-sender');
    if (!sender) return;
    const system = game.system.id;
    const hideOriginal = (system === 'dnd5e' && settings.hideDnd5ePortrait)
        || (system === 'wfrp4e' && settings.hideWfrp4ePortrait);
    if (hideOriginal) {
        card.dataset.ccsSystem = system;
        card.classList.add('ccs-hide-original');
    }
    if (!canDecorate(message, settings)) return;

    const user = message.author;
    const personal = settings.allowPersonalThemes && user?.getFlag?.(MODULE_ID, 'userTheme');
    const theme = portraitTheme(settings, user, personal);
    const { src, target } = resolvePortrait(message, settings, game);
    const portrait = buildPortrait(card.ownerDocument, theme, src);
    Object.assign(portrait, { settings, message, effects });
    bindSheet(portrait, target);
    card.classList.add('ccs-decorated');
    if (isChatText(message, card)) card.classList.add('ccs-prose');
    card.dataset.ccsSystem = system;
    card.style.setProperty('--ccs-border', theme.chatBorder);
    card.style.setProperty('--ccs-avatar-size', theme.size + 'px');
    const avatar = system === 'dnd5e' && sender.querySelector('a.avatar');
    (avatar || header).prepend(portrait);
}

function retainReadingPosition(update) {
    const previous = [];
    for (const scroller of document.querySelectorAll('.chat-scroll')) {
        if (!scroller.clientHeight) continue;
        if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 1) {
            previous.push(() => { scroller.scrollTop = scroller.scrollHeight; });
            continue;
        }
        const edge = scroller.getBoundingClientRect().top;
        const log = scroller.querySelector('.chat-log');
        for (const row of log?.children ?? []) {
            const rect = row.getBoundingClientRect();
            if (rect.bottom <= edge || !rect.height) continue;
            previous.push(() => {
                const offset = row.getBoundingClientRect().top - rect.top;
                if (offset) scroller.scrollTop += offset;
            });
            break;
        }
    }
    update();
    for (const restore of previous) restore();
}

export function createPresentation() {
    if (!customElements.get('ccs-chat-portrait')) {
        customElements.define('ccs-chat-portrait', class extends HTMLElement {
            connectedCallback() { this.effects?.connect(this); }
            disconnectedCallback() { this.effects?.disconnect(this); }
        });
    }

    const effects = createEffects();
    const hooks = [];
    const legacy = new Set();
    let settings;

    function on(name, handler) {
        hooks.push([name, Hooks.on(name, handler)]);
    }

    function render(message, html) {
        const card = html?.nodeType === 1 ? html : html?.[0];
        if (!card) return;
        settings ??= readSettings();
        decorate(message, card, settings, effects);
    }

    function refreshUser(userId) {
        retainReadingPosition(() => {
            for (const card of document.querySelectorAll('.chat-message[data-message-id]')) {
                const message = game.messages.get(card.dataset.messageId);
                if (message && (!userId || message.author?.id === userId)) render(message, card);
            }
        });
    }

    function refresh() {
        const next = readSettings();
        if (settings && settingsKeys.every(key => settings[key] === next[key])) return;
        settings = next;
        refreshUser();
    }

    const dnd = game.system.id === 'dnd5e';
    if (dnd) on('dnd5e.renderChatMessage', render);
    on('renderChatMessageHTML', (message, html) => {
        if (!dnd) return render(message, html);
        if (typeof message.system?.getHTML !== 'function'
            || !foundry.utils.isNewerVersion('5.3.0', game.system.version)) return;
        const frame = requestAnimationFrame(() => {
            legacy.delete(frame);
            if (!html.querySelector('ccs-chat-portrait')) render(message, html);
        });
        legacy.add(frame);
    });
    on('updateActor', effects.updateActor);
    on('updateToken', effects.updateToken);
    on('deleteActor', effects.updateActor);
    on('deleteToken', effects.updateToken);
    on('updateUser', (user, changes) => {
        const flags = changes.flags?.[MODULE_ID];
        const themeChanged = flags && ('userTheme' in flags || '-=userTheme' in flags);
        if ('color' in changes || 'avatar' in changes || themeChanged) refreshUser(user.id);
    });
    on('createChatMessage', notifyChat);

    function destroy() {
        for (const [name, id] of hooks) Hooks.off(name, id);
        for (const frame of legacy) cancelAnimationFrame(frame);
        retainReadingPosition(() => {
            for (const card of document.querySelectorAll('[data-ccs-system]')) removeDecoration(card);
        });
        effects.destroy();
    }

    return { refresh, destroy };
}
