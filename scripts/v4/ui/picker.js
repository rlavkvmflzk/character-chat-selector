import { readInput, clearInput } from '../foundry/input.js';
import { searchActors } from '../core/search.js';
import { createInputBinding } from './input-binding.js';
import { createActorList } from './picker-list.js';
import { bindingKey, createPickerPreferences, hotkeyActor } from './picker-preferences.js';

const setting = key => game.settings.get('character-chat-selector', key);
const label = (key, data) => game.i18n.format('CHATSELECTOR.V4.Picker.' + key, data ?? {});
const modifier = () => setting('hotkeyModifier').replace('Control', 'Ctrl');
const composing = event => event.isComposing || event.keyCode === 229;

function commandQuery(text) {
    const match = /^(?:\/c(?=\s|$)|!)\s*(.*)$/iu.exec(text.trim());
    if (!match || /^(default|reset|기본)$/iu.test(match[1])) return null;
    return match[1];
}

export function createPicker(session) {
    let view;
    const preferences = createPickerPreferences(game.user, game.world?.id);
    const controller = new AbortController();
    const refresh = () => view?.refresh();
    const unsubscribe = session.subscribe(refresh);
    const binding = createInputBinding((input, controls, signal) => {
        view = mountPicker(input, controls, signal, session, preferences);
        return () => {
            view.remove();
            view = undefined;
        };
    });

    document.addEventListener('keydown', event => {
        if (event.repeat || (!event.ctrlKey && !event.altKey && !event.shiftKey)) return;
        if (!game.user || !setting('enableHotkeys')) return;
        if (event.target.closest?.('.ccs4-picker-panel')) return;
        const actor = hotkeyActor(event, setting('hotkeyModifier'), preferences.bindings(), session.index);
        if (!actor) return;
        event.preventDefault();
        event.stopPropagation();
        if (session.selectActor(actor.id) && !setting('showSelector')) {
            ui.notifications.info(game.i18n.format('CHATSELECTOR.Info.CharacterChanged', { name: actor.name }));
        }
    }, { capture: true, signal: controller.signal });

    return {
        attach(input, controls) {
            const saved = view?.saveIfReplaced(input, controls);
            binding.attach(input, controls);
            if (saved) view?.restore(saved);
            else view?.position();
        },
        detach: binding.detach,
        onKey: (event, options) => view?.onKey(event, options),
        choose: (candidates, { fromMacro = false } = {}) => view?.open(fromMacro ? 'all' : 'auto', candidates),
        openHotkeys: () => view?.open('keys'),
        refresh,
        destroy() {
            controller.abort();
            binding.detach();
            unsubscribe();
        }
    };
}

function mountPicker(input, controls, signal, session, preferences) {
    const doc = input.ownerDocument;
    const win = doc.defaultView;
    const bar = doc.createElement('div');
    bar.className = 'ccs4-picker';
    bar.innerHTML = '<button type="button" class="ccs4-trigger" aria-haspopup="dialog" aria-expanded="false">'
        + '<img alt=""><strong></strong><small></small><i class="fa-solid fa-chevron-up"></i></button>'
        + '<button type="button" class="ccs4-return"><i class="fa-solid fa-rotate-left"></i><span></span></button>'
        + '<button type="button" class="ccs4-tool"><i class="fa-solid fa-xmark"></i></button>';
    const [trigger, resume, reset] = bar.children;
    trigger.setAttribute('aria-controls', 'ccs4-picker-panel');
    reset.title = label('Reset');
    reset.setAttribute('aria-label', reset.title);
    trigger.querySelector('strong').setAttribute('aria-live', 'polite');
    controls.querySelector(':scope > .ccs4-picker')?.remove();
    controls.append(bar);

    const panel = doc.createElement('section');
    panel.id = 'ccs4-picker-panel';
    panel.className = 'ccs4-picker-panel';
    panel.hidden = true;
    panel.setAttribute('aria-label', label('Speaker'));
    panel.innerHTML = '<div class="ccs4-search"><i class="fa-solid fa-magnifying-glass"></i>'
        + '<input type="search" autocomplete="off" aria-controls="ccs4-options">'
        + '<button type="button" class="ccs4-tool"><i class="fa-solid fa-xmark"></i></button></div>'
        + '<div class="ccs4-tabs"><button type="button" data-mode="all"></button>'
        + '<button type="button" data-mode="favorites"></button>'
        + '<button type="button" data-mode="keys"></button></div>'
        + '<p class="ccs4-hint"></p><div id="ccs4-options" class="ccs4-options"></div>';
    const search = panel.querySelector('input');
    search.placeholder = label('Search');
    search.setAttribute('aria-label', search.placeholder);
    const closeButton = panel.querySelector('.ccs4-tool');
    closeButton.title = label('Close');
    closeButton.setAttribute('aria-label', closeButton.title);
    const tabs = panel.querySelector('.ccs4-tabs');
    for (const tab of tabs.children) {
        const key = tab.dataset.mode;
        tab.textContent = label(key === 'keys' ? 'Hotkeys' : key === 'all' ? 'All' : 'Favorites');
    }
    const hint = panel.querySelector('.ccs4-hint');
    const list = panel.querySelector('.ccs4-options');
    const rows = createActorList(list, signal, label);
    const preview = doc.createElement('img');
    preview.className = 'ccs4-picker-preview';
    preview.hidden = true;
    preview.alt = '';
    doc.body.append(panel, preview);

    let mode, command, candidateIds, capture;
    let hovered;

    function position() {
        if (!mode) return;
        const anchor = mode === 'auto' || bar.hidden ? input : bar;
        const rect = anchor.getBoundingClientRect();
        const below = win.innerHeight - rect.bottom;
        const above = rect.top >= Math.min(320, below);
        const width = Math.min(Math.max(306, rect.width), win.innerWidth - 16);
        panel.style.width = width + 'px';
        panel.style.left = Math.max(8, Math.min(rect.right - width, win.innerWidth - width - 8)) + 'px';
        panel.style.maxHeight = Math.max(100, Math.min(430, (above ? rect.top : below) - 14)) + 'px';
        panel.style.top = above ? 'auto' : rect.bottom + 6 + 'px';
        panel.style.bottom = above ? win.innerHeight - rect.top + 6 + 'px' : 'auto';
    }

    function hidePreview() {
        hovered = null;
        preview.hidden = true;
    }

    function renderList(savedPosition) {
        hidePreview();
        const favorites = preferences.favorites();
        const auto = mode === 'auto';
        const field = auto ? input.querySelector?.('[contenteditable="true"]') ?? input : search;
        const query = auto ? commandQuery(command) ?? '' : search.value;
        let actors = session.index;
        if (mode === 'favorites') actors = actors.filter(a => favorites.has(a.id));
        if (candidateIds) actors = actors.filter(a => candidateIds.has(a.id));
        if (!auto || !candidateIds) actors = searchActors(actors, query);
        if (capture && !actors.some(a => a.id === capture)) capture = null;
        hint.hidden = mode !== 'keys';
        if (!hint.hidden) {
            hint.textContent = label('Instructions', { modifier: modifier() })
                + (setting('enableHotkeys') ? '' : ' ' + label('Disabled'));
        }
        rows.set({
            mode, actors, query, field, capture, favorites, modifier: modifier(),
            selected: session.selection.actorId, bindings: preferences.bindings()
        }, savedPosition);
    }

    function refresh() {
        const { actorId, alias } = session.selection;
        const actor = session.index.find(a => a.id === actorId);
        const name = actor?.name ?? game.i18n.localize('CHATSELECTOR.Default');
        const img = trigger.querySelector('img');
        const src = (alias ? null : actor?.img ?? game.user.avatar) || 'icons/svg/mystery-man.svg';
        if (img.getAttribute('src') !== src) img.src = src;
        trigger.querySelector('strong').textContent = alias || name;
        trigger.querySelector('small').textContent = alias ? label('Alias') : '';
        trigger.title = [label('Speaker'), alias || name].join(' · ');
        trigger.setAttribute('aria-label', trigger.title);
        reset.disabled = !alias && !actorId;
        resume.hidden = !alias;
        resume.title = label('Return', { name });
        resume.querySelector('span').textContent = resume.title;
        bar.hidden = !setting('showSelector');
        for (const target of [bar, panel]) {
            target.style.setProperty('--ccs4-bg', setting('dropdownBackground'));
            target.style.setProperty('--ccs4-fg', setting('dropdownTextColor'));
            target.style.setProperty('--ccs4-line', setting('dropdownBorderColor'));
            target.style.setProperty('--ccs4-hover', setting('dropdownHoverColor'));
        }
        if (mode) {
            renderList();
            position();
        }
    }

    function open(next, candidates, saved) {
        if (!mode || mode === 'auto' || candidates) search.value = saved?.search ?? '';
        mode = next;
        capture = saved?.capture ?? null;
        const auto = mode === 'auto';
        candidateIds = saved?.candidateIds ?? (candidates && new Set(candidates.map(actor => actor.id)));
        command = auto ? readInput(input) : null;
        panel.dataset.mode = mode;
        panel.setAttribute('role', auto ? 'presentation' : 'dialog');
        for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.mode === mode));
        trigger.setAttribute('aria-expanded', String(!auto));
        panel.hidden = false;
        position();
        renderList(saved?.position);
        if (!auto) (panel.querySelector('.ccs4-capturing') ?? search).focus({ preventScroll: true });
    }

    function close(focus = false) {
        mode = null;
        capture = null;
        candidateIds = null;
        rows.reset();
        hidePreview();
        panel.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        if (focus) input.focus({ preventScroll: true });
    }

    function pick(id) {
        if (!id) return;
        if (mode === 'keys') {
            capture = id;
            renderList();
            list.querySelector('.ccs4-capturing')?.focus({ preventScroll: true });
            return;
        }
        const auto = mode === 'auto';
        if (auto && readInput(input) !== command) return close();
        close(true);
        if (session.selectActor(id) && auto) clearInput(input);
    }

    function onKey(event, options) {
        if (mode !== 'auto' || composing(event) || event.defaultPrevented) return;
        if (!['Escape', 'ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key)) return;
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
        if (readInput(input) !== command) return close();
        switch (event.key) {
            case 'Escape': close(); break;
            case 'ArrowDown': rows.move(1); break;
            case 'ArrowUp': rows.move(-1); break;
            case 'Tab':
            case 'Enter':
                if (event.key === 'Tab' && !rows.activeId()) rows.move(1);
                if (!rows.activeId()) return;
                pick(rows.activeId());
                break;
        }
        event.preventDefault();
        options.recordPending = false;
        return false;
    }

    function onInput(event) {
        if (composing(event)) return;
        queueMicrotask(() => {
            if (signal.aborted) return;
            const text = input.querySelector?.('[contenteditable="true"]')?.textContent ?? input.value ?? '';
            if (commandQuery(text) !== null && commandQuery(readInput(input)) !== null) open('auto');
            else if (mode === 'auto') close();
        });
    }

    async function save(promise) {
        try {
            const duplicate = await promise;
            if (duplicate) ui.notifications.warn(game.i18n.format('CHATSELECTOR.Warnings.HotkeyInUse', {
                key: preferences.bindings()[duplicate.id], name: duplicate.name
            }));
        } catch {
            ui.notifications.error(label('Failed'));
        }
        if (!signal.aborted) refresh();
    }

    function onPanelKey(event) {
        if (composing(event)) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (capture) {
                capture = null;
                renderList();
            } else close(true);
            return;
        }
        if (capture) {
            if (event.key === 'Tab') {
                capture = null;
                renderList();
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            const key = bindingKey(event);
            if (!key && !['Delete', 'Backspace'].includes(event.key)) return;
            save(preferences.setKey(capture, key ?? null, session.index));
            capture = null;
            renderList();
            return;
        }
        if (event.target !== search) return;
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') rows.move(event.key === 'ArrowDown' ? 1 : -1);
        else if (event.key === 'Enter') pick(rows.activeId());
        else return;
        event.preventDefault();
    }

    function onPanelClick(event) {
        const button = event.target.closest('button');
        if (!button) return;
        if (button === closeButton) return close(true);
        if (button.dataset.mode) {
            preferences.rememberTab(button.dataset.mode);
            return open(button.dataset.mode);
        }
        const id = button.closest('[data-actor]')?.dataset.actor;
        if (!id) return;
        switch (button.dataset.pick) {
            case 'favorite': save(preferences.toggleFavorite(id)); break;
            case 'clear':
                capture = null;
                save(preferences.setKey(id, null, session.index));
                break;
            case 'actor': pick(id); break;
        }
    }

    function showPreview(event) {
        const target = event.target.closest('.ccs4-choice');
        if (!target || !setting('enableThumbnailPreview')) return hidePreview();
        if (target === hovered) return;
        hovered = target;
        const bounds = panel.getBoundingClientRect();
        const left = bounds.left > 166 ? bounds.left - 158 : bounds.right + 8;
        if (left + 150 > win.innerWidth) return;
        preview.src = target.querySelector('img').src;
        preview.style.left = left + 'px';
        preview.style.top = Math.min(win.innerHeight - 158, Math.max(8, target.getBoundingClientRect().top - 54)) + 'px';
        preview.hidden = false;
    }

    trigger.addEventListener('click', () => mode && mode !== 'auto' ? close(true) : open(preferences.lastTab), { signal });
    resume.addEventListener('click', () => { session.endAlias(); close(true); }, { signal });
    reset.addEventListener('click', () => { session.selectActor(null); close(true); }, { signal });
    input.addEventListener('input', onInput, { signal });
    input.addEventListener('compositionend', onInput, { signal });
    search.addEventListener('input', () => { capture = null; renderList(); }, { signal });
    search.addEventListener('focus', () => {
        if (capture) {
            capture = null;
            renderList();
        }
    }, { signal });
    panel.addEventListener('keydown', onPanelKey, { signal });
    panel.addEventListener('click', onPanelClick, { signal });
    list.addEventListener('pointerover', showPreview, { signal });
    list.addEventListener('pointerleave', hidePreview, { signal });
    list.addEventListener('scroll', hidePreview, { passive: true, signal });
    const fallback = 'icons/svg/mystery-man.svg';
    for (const container of [bar, list, preview]) {
        container.addEventListener('error', ({ target }) => {
            if (target.tagName === 'IMG' && target.getAttribute('src') !== fallback) target.src = fallback;
        }, { capture: true, signal });
    }
    doc.addEventListener('pointerdown', event => {
        if (!mode || panel.contains(event.target) || bar.contains(event.target)) return;
        if (mode === 'auto' && input.contains(event.target)) return;
        close();
    }, { signal, capture: true });
    win.addEventListener('resize', position, { signal });
    const observer = new win.ResizeObserver(position);
    observer.observe(input);
    observer.observe(controls);
    refresh();

    return {
        refresh, position, open, onKey,
        saveIfReplaced(nextInput, nextControls) {
            if (!mode || (input === nextInput && controls === nextControls)) return;
            return { mode, command, candidateIds, capture, search: search.value, position: rows.save() };
        },
        restore(saved) {
            if (saved.mode === 'auto' && saved.command !== readInput(input)) return;
            open(saved.mode, null, saved);
        },
        remove() {
            observer.disconnect();
            close();
            bar.remove();
            panel.remove();
            preview.remove();
        }
    };
}
