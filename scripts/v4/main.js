import { createSession } from './session.js';
import { getActor, bindActors } from './foundry/actors.js';
import { registerChatEditor } from './foundry/input.js';
import { createSendHandler, registerChatMacros } from './foundry/send.js';
import { createPicker } from './ui/picker.js';
import { registerEditor } from './ui/editor.js';
import { createPresentation } from './presentation/index.js';
import { registerReading } from './presentation/reading.js';
import { registerSettings } from './settings/index.js';
import { updateRubyStyles } from './text/format.js';

const ID = 'character-chat-selector';

Hooks.once('init', () => {
    const subscriptions = [];
    const controller = new AbortController();
    const session = createSession(getActor);
    let picker, presentation, stopMacros, send;

    function on(name, handler) {
        subscriptions.push([name, Hooks.on(name, handler)]);
    }

    function refresh() {
        picker?.refresh();
        presentation?.refresh();
        updateRubyStyles();
    }

    registerSettings(refresh, () => picker?.openHotkeys());
    registerChatEditor(on, (input, chat) => send?.fromEditor(input, chat));
    const stopReading = registerReading(on);
    registerEditor(on, session);
    presentation = createPresentation();

    on('renderChatInput', (_app, elements) => {
        picker?.attach(elements['#chat-message'], elements['#chat-controls']);
    });

    Hooks.once('ready', () => {
        bindActors(session, on);
        picker = createPicker(session);
        picker.attach(document.getElementById('chat-message'), document.getElementById('chat-controls'));
        send = createSendHandler(session, picker);
        on('chatInput', send);
        document.addEventListener('characterHotkeySwitch', event => {
            const id = event.detail?.actorId;
            if (typeof id === 'string') session.selectActor(id);
        }, { signal: controller.signal });
        refresh();

        game.modules.get(ID).api = Object.freeze({
            get selection() { return { ...session.selection }; },
            selectActor: session.selectActor,
            endAlias: session.endAlias,
            openHotkeys: picker.openHotkeys
        });
        stopMacros = registerChatMacros(session, picker);
    });

    window.addEventListener('pagehide', event => {
        if (event.persisted) return;
        controller.abort();
        send = undefined;
        stopMacros?.();
        for (const [name, id] of subscriptions) Hooks.off(name, id);
        picker?.destroy();
        stopReading();
        presentation?.destroy();
    }, { once: true });
});
