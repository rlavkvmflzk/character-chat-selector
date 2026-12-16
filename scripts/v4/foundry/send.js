import { planSpeakerCommand, planSubmission } from '../core/submission.js';
import { canClearInput, clearInput, imageCommand, parseInput } from './input.js';
import { currentSpeakerContext } from './actors.js';
import { canSanitizeHTML, escapeText, formatBody, needsFormatting } from '../text/format.js';

const ID = 'character-chat-selector';
const rolls = new Set(['roll', 'gmroll', 'blindroll', 'selfroll', 'publicroll']);
const bodyCommands = new Set(['whisper', 'gm', 'players', 'reply', 'ooc']);

function messageMode() {
    return game.release.generation >= 14 ? game.settings.get('core', 'messageMode') : 'public';
}

function classify(rule, text) {
    if (rolls.has(rule)) return 'roll';
    if (bodyCommands.has(rule) || rule === 'macro') return 'other';
    if (rule === 'ic' || rule === 'emote') return rule;
    if (rule === 'invalid') return 'other';
    if (rule !== 'none') return 'external';
    return text.startsWith('/') ? 'other' : 'text';
}

function warnImageCommand() {
    ui.notifications.warn(game.i18n.localize('CHATSELECTOR.V4.ImageCommand'));
}

function formattedCommand(chat, raw, rule, match, input, withImage) {
    // 수신자 목록과 명령 경계는 두 버전 모두 Foundry의 파싱 결과를 그대로 쓴다.
    const { rich } = input;
    const body = match?.[rule === 'whisper' ? 3 : 2];
    if (!body || !match[0].endsWith(body)) return withImage ? warnImageCommand : undefined;
    let prefix = match[0].slice(0, -body.length);
    let source;
    if (withImage) {
        if (prefix.includes('\uFFFC')) return warnImageCommand;
        if (rule === 'whisper' && match[2].startsWith('[') && !match[2].endsWith(']')) return warnImageCommand;
        source = input.body(prefix.length);
        prefix = escapeText(prefix);
    } else {
        if (!canSanitizeHTML()) return;
        source = rich ? '<p>' + body + '</p>' : body;
        if (!needsFormatting(rich ? parseInput(source, true).text : body)) return;
    }
    return () => {
        const content = formatBody(source, rich);
        const message = rich ? '<p>' + prefix + content + '</p>' : prefix + content;
        const [next, parsed] = chat.constructor.parse(message.trim());
        const unchanged = next === rule && (rule !== 'whisper' || parsed?.[2] === match[2]);
        if (content && unchanged) return chat.processMessage(message);
        if (withImage) return warnImageCommand();
        return chat.processMessage(raw);
    };
}

function remember(chat, raw) {
    const history = chat.history;
    if (!history?.queue) return;
    history.queue.unshift(raw);
    history.queue.length = Math.min(history.queue.length, chat.constructor.MAX_MESSAGE_HISTORY ?? 16);
    history.index = -1;
}

function chatBody(input, start, emote) {
    const source = input.body(start);
    const rich = input.rich || /^(?:<img\b[^>]*>\s*)+$/i.test(source);
    const body = formatBody(source, rich, { emote });
    if (body.trim()) return body;
    const reason = canSanitizeHTML() ? 'EmptyMessage' : 'MissingSanitizer';
    ui.notifications.warn(game.i18n.localize('CHATSELECTOR.V4.' + reason));
}

function sendAlias(plan, input) {
    const emote = plan.style === 'emote';
    const body = chatBody(input, plan.bodyStart, emote);
    if (!body) return;
    const messageClass = foundry.documents.ChatMessage.implementation;
    return messageClass.create({
        user: game.user.id,
        speaker: { scene: null, actor: null, token: null, alias: plan.alias },
        flags: { [ID]: { alias: true } },
        style: emote ? CONST.CHAT_MESSAGE_STYLES.EMOTE : CONST.CHAT_MESSAGE_STYLES.IC,
        content: emote ? escapeText(plan.alias) + ' ' + body : body
    });
}

function sendNative(chat, plan, input, raw, format) {
    const prefix = /^(?:\/(?:ic|me|em|emote)\s+)/i.exec(input.text)?.[0] ?? '';
    let message = raw;
    if (plan.command || format) {
        const command = plan.command ? '/' + plan.command + ' ' : prefix;
        const emote = /^\/(?:me|em)/i.test(prefix);
        const content = plan.command === 'ooc' && !format ? raw : chatBody(input, prefix.length, emote);
        if (!content) return;
        message = command + content;
        if (input.rich) message = '<p>' + message + '</p>';
    }
    return chat.processMessage(message, plan.speaker ? { speaker: plan.speaker } : {});
}

function applyCommand(plan, session, picker, input) {
    switch (plan.action) {
        case 'select':
            if (!session.apply(plan.selection)) ui.notifications.warn(game.i18n.localize('CHATSELECTOR.Warnings.NoMatch'));
            else if (input) clearInput(input);
            break;
        case 'choose':
            picker.choose(plan.candidates, { fromMacro: !input });
            break;
        case 'noMatch':
            ui.notifications.warn(game.i18n.localize('CHATSELECTOR.Warnings.NoMatch'));
            break;
        case 'hold':
            if (plan.selection) session.apply(plan.selection);
            ui.notifications.warn(game.i18n.localize('CHATSELECTOR.V4.' + plan.reason));
            break;
    }
}

export function registerChatMacros(session, picker) {
    const prototype = CONFIG.Macro.documentClass.prototype;
    const target = 'CONFIG.Macro.documentClass.prototype.execute';
    const wrapper = globalThis.libWrapper;

    async function run(plan, parsed) {
        try {
            if (plan.action !== 'alias') return applyCommand(plan, session, picker);
            const revision = session.revision;
            const created = await sendAlias(plan, parsed);
            if (created) session.apply(plan.onSuccess, revision);
            return created;
        } catch (error) {
            Hooks.onError('CharacterChatSelector.macro', error, { notify: 'error', log: 'error' });
        }
    }

    function execute(next, ...args) {
        const scope = args[0];
        if (this.type !== 'chat' || scope?.speaker || scope?.actor || scope?.token) return next(...args);
        const raw = this.command?.trim();
        if (!raw || !/^(?:!|\/|<p>)/i.test(raw) || !this.canExecute) return next(...args);
        const parsed = parseInput(raw, /^<p>/i.test(raw));
        const plan = planSpeakerCommand(parsed.text, session.selection, session.index, messageMode());
        if (!plan) return next(...args);
        const [rule] = ui.chat.constructor.parse(raw);
        return rule === 'none' || rule === 'invalid' ? run(plan, parsed) : next(...args);
    }

    if (wrapper?.register) {
        wrapper.register(ID, target, execute, 'MIXED');
        return () => wrapper.unregister(ID, target);
    }
    const original = prototype.execute;
    const own = Object.hasOwn(prototype, 'execute');
    let active = true;
    function dispatch(...args) {
        if (!active || this.type !== 'chat') return original.apply(this, args);
        return execute.call(this, original.bind(this), ...args);
    }
    prototype.execute = dispatch;
    return () => {
        active = false;
        if (prototype.execute !== dispatch) return;
        if (own) prototype.execute = original;
        else delete prototype.execute;
    };
}

export function createSendHandler(session, picker) {
    const pending = new WeakSet();
    const delegated = new WeakSet();
    async function submit(chat, input, raw, create, onSuccess) {
        const revision = session.revision;
        pending.add(input);
        try {
            const created = await create();
            if (!created) return;
            if (onSuccess) session.apply(onSuccess, revision);
            remember(chat, raw);
            if (input.value === raw) clearInput(input);
        } catch (error) {
            Hooks.onError('CharacterChatSelector.send', error, { notify: 'error', log: 'error' });
        } finally {
            pending.delete(input);
        }
    }

    function prepare(input, chat, event, options) {
        const raw = input.value ?? '';
        const parsed = parseInput(raw, input.tagName !== 'TEXTAREA');
        const { text } = parsed;
        if (!text) return;
        const hasImage = parsed.rich && text.includes('\uFFFC');
        const withImage = hasImage && imageCommand.test(text);
        const [rule, match] = chat.constructor.parse(withImage ? text : raw.trim());
        const kind = classify(rule, text);
        if (kind === 'external') return;
        if (event && picker.onKey(event, options) === false) return false;
        if (event?.key === 'Tab') return;
        if (hasImage && text.startsWith('\uFFFC') && imageCommand.test(text.replace(/^[\s\uFFFC]+/, ''))) {
            return warnImageCommand;
        }
        if (withImage && !canSanitizeHTML()) {
            return () => ui.notifications.warn(game.i18n.localize('CHATSELECTOR.V4.MissingSanitizer'));
        }
        if (bodyCommands.has(rule)) {
            const create = formattedCommand(chat, raw, rule, match, parsed, withImage);
            if (create) return () => submit(chat, input, raw, create);
            return;
        }
        if (withImage && kind !== 'ic' && kind !== 'emote' && !/^\/as\s+[^\s\uFFFC]+(?:\s|$)/i.test(text)) {
            return warnImageCommand;
        }
        const plan = planSubmission({
            source: 'composer', text, kind, mode: messageMode(), selection: session.selection, index: session.index,
            ...currentSpeakerContext(session.selection)
        });
        const format = (kind === 'text' || kind === 'ic' || kind === 'emote') && (withImage || needsFormatting(text));
        if (plan.action === 'native' && !plan.speaker && !plan.command && !format) return;
        if (plan.action === 'native') return () => submit(chat, input, raw, () => sendNative(chat, plan, parsed, raw, format));
        if (plan.action === 'alias') return () => submit(chat, input, raw, () => sendAlias(plan, parsed), plan.onSuccess);
        return () => applyCommand(plan, session, picker, input);
    }

    function handle(event, options) {
        if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
        const input = event.target.closest?.('#chat-message');
        if (!canClearInput(input)) return;
        const enter = event.key === 'Enter' && !event.shiftKey;
        if (!enter && event.key !== 'Tab') return picker.onKey(event, options);
        const action = enter && pending.has(input) ? null : prepare(input, ui.chat, event, options);
        if (action === false) return false;
        if (action === undefined) {
            if (enter && input.tagName !== 'TEXTAREA') {
                // 같은 Enter를 플러그인의 sendMessage에서 다시 판정하지 않는다.
                delegated.add(input);
                queueMicrotask(() => delegated.delete(input));
            }
            return;
        }
        options.recordPending = false;
        event.preventDefault();
        if (action) void action();
        return false;
    }

    function fromEditor(input, chat) {
        if (delegated.delete(input)) return;
        if (pending.has(input)) return Promise.resolve();
        const action = prepare(input, chat);
        if (action) return Promise.resolve(action());
    }

    return Object.assign(handle, { fromEditor });
}
