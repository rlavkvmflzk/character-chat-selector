const moduleId = 'character-chat-selector';
const pickerTabs = ['all', 'favorites', 'keys'];

export function bindingKey(event) {
    const key = event.key.toUpperCase();
    if (/^[0-9A-Z]$/.test(key)) return key;
    return /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1];
}

export function hotkeyActor(event, modifier, bindings, actors) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey
        || event.target?.isContentEditable || event.target?.closest?.('input,select,textarea,[contenteditable="true"]')) {
        return;
    }
    const pressed = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter(Boolean);
    if (!pressed.length || pressed.join('+') !== modifier) return;
    const key = bindingKey(event);
    if (key) return actors.find(actor => bindings[actor.id] === key);
}

export function createPickerPreferences(user, worldId) {
    const bindings = () => user.getFlag(moduleId, 'hotkeyBindings') ?? {};
    const favorites = () => new Set(user.getFlag(moduleId, 'favoriteActors') ?? []);
    let pending = Promise.resolve();
    let tabKey = worldId && user.id && `${moduleId}.pickerTab.${worldId}.${user.id}`;
    let tab = 'all';
    if (tabKey) {
        try {
            const saved = localStorage.getItem(tabKey);
            if (pickerTabs.includes(saved)) tab = saved;
        } catch {
            tabKey = null;
        }
    }

    function rememberTab(next) {
        if (next === tab || !pickerTabs.includes(next)) return;
        tab = next;
        if (!tabKey) return;
        try {
            localStorage.setItem(tabKey, tab);
        } catch {
            tabKey = null;
        }
    }

    function enqueue(write) {
        const result = pending.then(write);
        pending = result.catch(() => {});
        return result;
    }

    function toggleFavorite(id) {
        return enqueue(async () => {
            const next = favorites();
            if (!next.delete(id)) next.add(id);
            await user.setFlag(moduleId, 'favoriteActors', [...next]);
            if (favorites().has(id) !== next.has(id)) throw new Error('favoriteActors');
        });
    }

    function setKey(id, key, actors) {
        return enqueue(async () => {
            const current = bindings();
            if ((current[id] ?? null) === key) return;
            const duplicate = key && actors.find(actor => actor.id !== id && current[actor.id] === key);
            if (duplicate) return duplicate;
            const Deletion = globalThis.foundry?.data?.operators?.ForcedDeletion;
            const patch = key ? { [id]: key } : Deletion ? { [id]: new Deletion() } : { ['-=' + id]: null };
            await user.setFlag(moduleId, 'hotkeyBindings', patch);
            if ((bindings()[id] ?? null) !== key) throw new Error('hotkeyBindings');
        });
    }

    return { bindings, favorites, toggleFavorite, setKey, get lastTab() { return tab; }, rememberTab };
}
