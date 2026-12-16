export function createActorList(list, signal, label, positions = new Map()) {
    const pageSize = 32;
    const doc = list.ownerDocument;
    let state;
    let active = -1;

    function save() {
        if (!state || !list.childElementCount) return;
        const first = Array.from(list.children).find(row => row.offsetTop + row.offsetHeight > list.scrollTop);
        const position = {
            top: list.scrollTop,
            id: first?.dataset.actor,
            offset: first ? first.offsetTop - list.scrollTop : 0,
            activeId: state.actors[active]?.id
        };
        if (!state.query && state.mode !== 'auto') positions.set(state.mode, position);
        return position;
    }

    function makeRow(actor) {
        const { mode, bindings, favorites, selected, modifier, capture } = state;
        const row = doc.createElement('div');
        row.className = 'ccs4-row';
        row.dataset.actor = actor.id;
        const pick = doc.createElement('button');
        pick.type = 'button';
        pick.dataset.pick = 'actor';
        pick.id = (mode === 'edit' ? list.id : 'ccs4-option') + '-' + actor.id;
        pick.classList.add('ccs4-choice');
        if (actor.id === capture) pick.classList.add('ccs4-capturing');
        pick.innerHTML = '<img alt="" loading="lazy"><span class="ccs4-identity"><strong></strong><small></small></span>';
        pick.querySelector('img').src = actor.img || 'icons/svg/mystery-man.svg';
        pick.querySelector('strong').textContent = actor.name;
        const folder = actor.folder?.name ?? actor.folder ?? '';
        pick.querySelector('small').textContent = folder;
        pick.title = [actor.name, folder].filter(Boolean).join(' · ');
        if (mode === 'auto') {
            pick.tabIndex = -1;
            pick.setAttribute('role', 'option');
        }
        if (mode === 'edit') {
            pick.setAttribute('aria-pressed', String(selected === actor.id));
        }
        if (mode === 'edit' || (selected === actor.id && mode !== 'keys')) {
            if (mode !== 'edit') pick.classList.add('is-current');
            const check = doc.createElement('i');
            check.className = 'fa-solid fa-check';
            pick.append(check);
        }
        if (bindings?.[actor.id] || mode === 'keys') {
            const shortcut = doc.createElement('kbd');
            shortcut.textContent = actor.id === capture ? label('Capture')
                : bindings[actor.id] ? modifier + '+' + bindings[actor.id] : '—';
            pick.append(shortcut);
        }
        row.append(pick);
        if (mode === 'auto' || mode === 'edit') return row;

        const action = doc.createElement('button');
        action.type = 'button';
        action.className = 'ccs4-tool';
        if (mode === 'keys') {
            action.dataset.pick = 'clear';
            action.disabled = !bindings[actor.id];
            action.innerHTML = '<i class="fa-solid fa-xmark"></i>';
            action.title = label('Clear');
        } else {
            const favorite = favorites.has(actor.id);
            action.dataset.pick = 'favorite';
            action.setAttribute('aria-pressed', String(favorite));
            action.innerHTML = favorite ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';
            action.title = label(favorite ? 'Remove' : 'Add');
        }
        action.setAttribute('aria-label', action.title + ' · ' + actor.name);
        row.append(action);
        return row;
    }

    function extend(count) {
        const end = Math.min(count, state.actors.length);
        const fragment = doc.createDocumentFragment();
        for (let i = list.childElementCount; i < end; i++) fragment.append(makeRow(state.actors[i]));
        list.append(fragment);
    }

    function highlight(index, reveal) {
        const prev = list.children[active];
        prev?.classList.remove('is-active');
        if (state.mode === 'auto') prev?.firstElementChild?.setAttribute('aria-selected', 'false');
        active = index;
        const next = list.children[index];
        const focus = state.field;
        if (!next) {
            focus?.removeAttribute('aria-activedescendant');
            return;
        }
        next.classList.add('is-active');
        if (state.mode === 'auto') next.firstElementChild.setAttribute('aria-selected', 'true');
        focus?.setAttribute('aria-activedescendant', next.firstElementChild.id);
        if (!reveal) return;
        if (next.offsetTop < list.scrollTop) list.scrollTop = next.offsetTop;
        const edge = next.offsetTop + next.offsetHeight;
        if (edge > list.scrollTop + list.clientHeight) list.scrollTop = edge - list.clientHeight;
    }

    function set(options, savedPosition) {
        const same = options.mode === state?.mode && options.query === state.query;
        const previous = save();
        const restore = savedPosition ?? (same ? previous : !options.query && positions.get(options.mode));
        const anchor = restore?.id ? options.actors.findIndex(a => a.id === restore.id) : -1;
        const focused = list.contains(doc.activeElement) && doc.activeElement;
        const focusedId = focused?.dataset?.pick && focused.closest('[data-actor]')?.dataset.actor;
        const focusIndex = focusedId ? options.actors.findIndex(actor => actor.id === focusedId) : -1;
        const oldSize = same ? list.childElementCount : 0;
        const index = restore?.activeId ? options.actors.findIndex(a => a.id === restore.activeId) : -1;
        state?.field?.removeAttribute('aria-activedescendant');
        state = options;
        active = -1;
        list.replaceChildren();
        list.setAttribute('role', state.mode === 'auto' ? 'listbox' : 'group');
        if (!state.actors.length) {
            const empty = doc.createElement('p');
            empty.textContent = label(state.mode === 'favorites' && !state.query ? 'NoFavorites' : 'Empty');
            list.append(empty);
            if (focused) state.field?.focus({ preventScroll: true });
            return;
        }
        extend(Math.max(oldSize, pageSize + Math.max(anchor, index, focusIndex, 0)));
        list.scrollTop = anchor >= 0 ? list.children[anchor].offsetTop - restore.offset : restore?.top ?? 0;
        if (focused) {
            const row = list.children[focusIndex];
            const target = row?.querySelector('[data-pick="' + focused.dataset.pick + '"]:enabled');
            (target ?? row?.firstElementChild ?? state.field)?.focus({ preventScroll: true });
        }
        highlight(index >= 0 ? index : state.mode === 'auto' ? -1 : 0, false);
    }

    function activeId() {
        const row = list.children[active];
        if (!row || row.offsetTop + row.offsetHeight <= list.scrollTop
            || row.offsetTop >= list.scrollTop + list.clientHeight) return;
        return state.actors[active]?.id;
    }

    function move(step) {
        if (!state.actors.length) return;
        const target = activeId() ? active + step : Math.ceil(list.scrollTop / list.firstElementChild.offsetHeight);
        const next = Math.max(0, Math.min(state.actors.length - 1, target));
        if (next >= list.childElementCount) extend(next + pageSize);
        highlight(next, true);
    }

    list.addEventListener('scroll', () => {
        if (!state || list.childElementCount >= state.actors.length) return;
        if (list.scrollHeight - list.scrollTop - list.clientHeight < 100) extend(list.childElementCount + pageSize);
    }, { signal, passive: true });

    return {
        set, move, save, activeId,
        select(id) {
            if (state.selected === id) return;
            const button = actorId => list.querySelector('#' + CSS.escape(list.id + '-' + actorId));
            button(state.selected)?.setAttribute('aria-pressed', 'false');
            button(id)?.setAttribute('aria-pressed', 'true');
            state.selected = id;
        },
        reset() {
            save();
            state?.field?.removeAttribute('aria-activedescendant');
            state = undefined;
            active = -1;
            list.replaceChildren();
        }
    };
}
