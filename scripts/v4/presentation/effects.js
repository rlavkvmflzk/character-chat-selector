import { damageFraction, resolvePortrait } from './model.js';

export function setTint(portrait, fraction, intensity) {
    portrait.style.setProperty('--ccs-damage', (100 * fraction) + '%');
    portrait.style.setProperty('--ccs-tint', fraction > 0 ? intensity : 0);
}

export function createEffects() {
    let observer;
    let destroyed = false;
    const tracked = new Set();
    const visible = new Set();

    function refreshTint(portrait) {
        const { message, settings } = portrait;
        const { hpActor } = resolvePortrait(message, settings, game);
        setTint(portrait, damageFraction(hpActor, settings), settings.hpTintIntensity);
    }

    function setVisible(portrait, isVisible) {
        portrait.classList.toggle('ccs-energized', isVisible && portrait.classList.contains('ccs-energy'));
        if (isVisible && portrait.settings.useHpTint) {
            visible.add(portrait);
            refreshTint(portrait);
        } else visible.delete(portrait);
    }

    function connect(portrait) {
        if (destroyed) return;
        if (!portrait.settings.useHpTint && !portrait.classList.contains('ccs-energy')) return;
        observer ??= new IntersectionObserver(entries => {
            for (const { target, isIntersecting } of entries) {
                if (tracked.has(target)) setVisible(target, isIntersecting);
            }
        }, { rootMargin: '100px' });
        observer.observe(portrait);
        tracked.add(portrait);
    }

    function disconnect(portrait) {
        if (!tracked.delete(portrait)) return;
        observer?.unobserve(portrait);
        visible.delete(portrait);
        if (!tracked.size) {
            observer?.disconnect();
            observer = undefined;
        }
    }

    function updateActor(actor) {
        if (actor.isToken && actor.token) return updateToken(actor.token);
        for (const portrait of visible) {
            if (portrait.message.speaker.actor === actor.id) refreshTint(portrait);
        }
    }

    function updateToken(token) {
        for (const portrait of visible) {
            const speaker = portrait.message.speaker;
            if (speaker.scene === token.parent?.id && speaker.token === token.id) refreshTint(portrait);
        }
    }

    function destroy() {
        destroyed = true;
        observer?.disconnect();
        observer = undefined;
        tracked.clear();
        visible.clear();
    }

    return { connect, disconnect, updateActor, updateToken, destroy };
}
