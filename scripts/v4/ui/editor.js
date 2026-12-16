import { indexActor, searchActors } from '../core/search.js';
import { getActor } from '../foundry/actors.js';
import { FALLBACK, resolvePortrait } from '../presentation/model.js';
import { createEditBody } from './editor-body.js';
import { createActorList } from './picker-list.js';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const ID = 'character-chat-selector';
const label = key => game.i18n.localize('CHATSELECTOR.V4.' + key);

function editable(message) {
    if (!message?.content || message.isRoll || message.rolls?.length || message.isContentVisible === false) return false;
    if (!game.user.isGM && !message.isAuthor) return false;
    if (message.flags?.[ID]?.skip || message.flags?.['smartphone-widget'] || message.flags?.['visual-novel-maker']?.liveText) return false;
    const styles = CONST.CHAT_MESSAGE_STYLES;
    const whisper = message.style === styles.OTHER && message.whisper?.length
        && (!message.type || message.type === 'base') && !message.flags?.core?.external;
    if (!whisper && ![styles.IC, styles.OOC, styles.EMOTE].includes(message.style)) return false;
    return !/<(?:button|form|input|article)\b|data-action\s*=/i.test(message.content);
}

function resolveMessage(row) {
    const element = row?.nodeType ? row : row?.[0];
    const node = element?.closest?.('[data-message-id],[data-document-id]');
    return node && game.messages.get(node.dataset.messageId || node.dataset.documentId);
}

export function registerEditor(on, session) {
    const open = new Map();
    function launch(row) {
        const message = resolveMessage(row);
        if (!editable(message)) return;
        const existing = open.get(message.id);
        if (existing) return existing.bringToFront();
        const editor = new MessageEditor(message, session);
        open.set(message.id, editor);
        editor.addEventListener('close', () => open.delete(message.id), { once: true });
        return editor.render({ force: true }).catch(error => {
            open.delete(message.id);
            throw error;
        });
    }
    on('getChatMessageContextOptions', (_chat, entries) => {
        if (entries.some(entry => (entry.label ?? entry.name) === 'CHATSELECTOR.Edit')) return;
        const icon = 'fa-solid fa-pen-to-square';
        const visible = row => editable(resolveMessage(row));
        entries.push(game.release.generation >= 14
            ? { label: 'CHATSELECTOR.Edit', icon, visible, onClick: (_event, row) => launch(row) }
            : { name: 'CHATSELECTOR.Edit', icon: '<i class="' + icon + '"></i>', condition: visible, callback: launch });
    });
}

function signature(message) {
    return JSON.stringify([message.content, message.speaker, message.style, message.whisper, message.blind]);
}

class MessageEditor extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
        classes: ['ccs4-editor'],
        position: { width: 760, height: 494 },
        window: { icon: 'fa-solid fa-pen-to-square', title: 'CHATSELECTOR.V4.EditTitle', resizable: true },
        actions: {
            cancel() { return this.close(); },
            save() { return this.#save(); }
        }
    };

    static PARTS = {
        main: { template: 'modules/character-chat-selector/templates/v4/editor.hbs' }
    };

    #messageId;
    #original;
    #session;
    #draft;
    #initial;
    #selected;
    #query = '';
    #busy = false;
    #position;
    #listPositions = new Map();
    #rows;
    #body;
    #events;

    constructor(message, session) {
        super({ id: 'ccs4-editor-' + message.id });
        this.#messageId = message.id;
        this.#original = signature(message);
        this.#draft = createEditBody(message.content, label);
        this.#session = session;
        const { actor, token, alias } = message.style === CONST.CHAT_MESSAGE_STYLES.OOC ? {} : message.speaker;
        const user = message.author ?? game.user;
        const current = session.index.find(entry => entry.id === actor);
        const custom = message.flags?.[ID]?.alias || (alias && alias !== (current?.name ?? user.name));
        this.#initial = custom || (!current && (actor || token)) ? 'original' : current?.id ?? 'default';
        this.#selected = this.#initial;
        this.addEventListener('close', () => this.#events?.abort(), { once: true });
    }

    async _prepareContext() {
        return {
            query: this.#query, listId: this.id + '-speakers',
            shortcut: /Mac/.test(navigator.platform) ? '⌘ Enter' : 'Ctrl + Enter'
        };
    }

    #speakers(message) {
        const user = message.author ?? game.user;
        const name = game.i18n.localize('CHATSELECTOR.Default');
        const base = { ...indexActor({ id: 'default', name, img: user.avatar }), folder: user.name };
        const actors = this.#session.index;
        if (this.#initial === 'default') return [base, ...actors];
        const current = actors.find(entry => entry.id === this.#initial);
        const img = resolvePortrait(message, { speakAsToken: game.settings.get(ID, 'speakAsToken') }, game).src;
        const original = current ? { ...current, img } : {
            ...indexActor({ id: this.#initial, name: message.speaker.alias || message.alias || user.name, img }),
            folder: label('KeepSpeaker')
        };
        return [base, original, ...actors.filter(entry => entry.id !== original.id)];
    }

    _preSyncPartState(id, next, previous, state) {
        super._preSyncPartState(id, next, previous, state);
        this.#body.capture();
        const active = previous.querySelector(':focus');
        this.#position = {
            list: this.#rows.save(), actor: active?.closest('[data-actor]')?.dataset.actor,
            search: active?.name === 'search' && [active.selectionStart, active.selectionEnd],
            body: active?.matches('.ccs4-edit-text, .ccs4-edit-source')
        };
    }

    _attachPartListeners(id, part, options) {
        super._attachPartListeners(id, part, options);
        this.#events?.abort();
        this.#events = new AbortController();
        const { signal } = this.#events;
        const query = part.querySelector('input');
        const list = part.querySelector('.ccs4-edit-list');
        const portrait = part.querySelector('.ccs4-edit-portrait');
        const name = part.querySelector('.ccs4-edit-speaker strong');
        const rows = this.#rows = createActorList(list, signal, key => label('Picker.' + key), this.#listPositions);
        this.#body = this.#draft.attach(part, signal);
        let index;
        let choices = [];

        const preview = () => {
            const actor = choices.find(entry => entry.id === this.#selected);
            name.textContent = actor?.id === 'default' ? actor.folder : actor?.name ?? label('actorUnavailable');
            name.title = name.textContent;
            portrait.src = actor?.img || FALLBACK;
        };
        const filter = position => rows.set({
            mode: 'edit', query: this.#query, actors: searchActors(choices, this.#query),
            field: query, selected: this.#selected
        }, position);
        const refresh = () => {
            if (index === this.#session.index) return;
            const message = game.messages.get(this.#messageId);
            if (!message) return;
            index = this.#session.index;
            choices = this.#speakers(message);
            preview();
            filter(this.#position?.list);
        };
        const select = actorId => {
            if (!actorId) return;
            this.#selected = actorId;
            rows.select(actorId);
            preview();
        };
        part.addEventListener('error', event => {
            const img = event.target;
            if (img.matches?.('.ccs4-choice img, .ccs4-edit-portrait') && img.getAttribute('src') !== FALLBACK) {
                img.src = FALLBACK;
            }
        }, { signal, capture: true });
        query.addEventListener('input', () => {
            this.#query = query.value;
            filter();
        }, { signal });
        list.addEventListener('click', event => select(event.target.closest('[data-actor]')?.dataset.actor), { signal });
        part.addEventListener('keydown', event => {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) void this.#save();
            } else if (event.target === query && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
                event.preventDefault();
                event.stopPropagation();
                if (event.key !== 'Enter') rows.move(event.key === 'ArrowDown' ? 1 : -1);
                else if (rows.activeId()) {
                    select(rows.activeId());
                    this.#body.resume();
                }
            }
        }, { signal });
        refresh();
        signal.addEventListener('abort', this.#session.subscribe(refresh), { once: true });
    }

    _onRender(context, options) {
        super._onRender(context, options);
        const pos = this.#position;
        this.#position = undefined;
        this.#body.resume(!pos || pos.body);
        if (pos?.list) this.element.querySelector('.ccs4-edit-list').scrollTop = pos.list.top;
        if (pos?.actor) this.element.querySelector('#' + this.id + '-speakers-' + CSS.escape(pos.actor))?.focus({ preventScroll: true });
        if (pos?.search) {
            const query = this.element.querySelector('input');
            query.focus({ preventScroll: true });
            query.setSelectionRange(...pos.search);
        }
    }

    async #save() {
        if (this.#busy) return;
        const message = game.messages.get(this.#messageId);
        if (!editable(message) || signature(message) !== this.#original) return ui.notifications.warn(label('Conflict'));
        this.#body.capture();
        const patch = {};
        const content = this.#draft.changedContent();
        if (content === null) return ui.notifications.warn(label('MissingSanitizer'));
        if (content === '') return ui.notifications.warn(label('EmptyMessage'));
        if (content !== undefined && content !== message.content) patch.content = content;
        if (this.#selected !== this.#initial) {
            const actor = getActor(this.#selected);
            if (!actor && this.#selected !== 'default') return ui.notifications.warn(game.i18n.localize('CHATSELECTOR.Warnings.NoMatch'));
            patch.speaker = {
                scene: null, token: null, actor: actor?.id ?? null, alias: actor?.name ?? message.author?.name ?? game.user.name
            };
            if (actor && message.style === CONST.CHAT_MESSAGE_STYLES.OOC) patch.style = CONST.CHAT_MESSAGE_STYLES.IC;
            if (message.flags?.[ID]?.alias) patch['flags.' + ID + '.alias'] = false;
        }
        if (!Object.keys(patch).length) return this.close();
        this.#busy = true;
        const body = this.element.querySelector('.ccs4-edit-body');
        body.inert = true;
        try {
            if (await message.update(patch)) await this.close();
            else ui.notifications.warn(label('SaveFailed'));
        } catch (error) {
            console.error('Character Chat Selector | Edit', error);
            ui.notifications.error(label('SaveFailed'));
        } finally {
            body.inert = false;
            this.#busy = false;
        }
    }
}
