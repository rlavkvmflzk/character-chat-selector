const views = new WeakMap();
export const imageCommand = /^\/(?:w(?:hisper)?|gm|players|reply|ooc|ic|me|em(?:ote)?|as)(?=\s|$)/i;

function separateCommandImages(raw) {
    if (!/<img\b/i.test(raw)) return raw;
    const root = document.createElement('template');
    root.innerHTML = raw;
    const images = root.content.querySelectorAll('p > img');
    if (!images.length) return raw;
    const prefix = document.createRange();
    prefix.selectNodeContents(root.content);
    prefix.setEndBefore(images[0]);
    if (!imageCommand.test(prefix.toString().trimStart())) return raw;

    // V14는 문단 안의 이미지를 파싱할 때 명령보다 앞으로 옮긴다.
    for (const image of images) {
        const paragraph = image.parentNode;
        const before = paragraph.cloneNode(false);
        while (paragraph.firstChild !== image) before.append(paragraph.firstChild);
        if (before.hasChildNodes()) paragraph.before(before);
        paragraph.before(image);
        if (!paragraph.hasChildNodes()) paragraph.remove();
    }
    return root.innerHTML;
}

function wrapMethod(plugin, key, wrap) {
    const original = plugin[key];
    if (typeof original !== 'function') return;
    const own = Object.hasOwn(plugin, key);
    const wrapped = wrap(original);
    plugin[key] = wrapped;
    return () => {
        if (plugin[key] !== wrapped) return;
        if (own) plugin[key] = original;
        else delete plugin[key];
    };
}

export function registerChatEditor(on, sendFromEditor) {
    on('createProseMirrorEditor', (_uuid, plugins) => {
        const plugin = plugins.chatInput?.spec.instance;
        if (!plugin?.chat) return;
        plugins.ccsInput = new foundry.prosemirror.Plugin({
            view(view) {
                const input = view.dom.closest('#chat-message');
                if (!input) return;
                views.set(input, view);
                const restoreSet = wrapMethod(plugin, 'setMessage', original => function(current, raw, ...args) {
                    if (current === view && views.get(input) === view) raw = separateCommandImages(raw);
                    return original.call(this, current, raw, ...args);
                });
                // V14 HTML 창의 전송 버튼은 chatInput 훅을 거치지 않는다.
                const restoreSend = sendFromEditor && wrapMethod(plugin, 'sendMessage', original => function(current, ...args) {
                    if (current === view && views.get(input) === view) {
                        const result = sendFromEditor(input, plugin.chat);
                        if (result !== undefined) return Promise.resolve(result);
                    }
                    return original.call(this, current, ...args);
                });
                return { destroy() {
                    if (views.get(input) === view) views.delete(input);
                    restoreSend?.();
                    restoreSet?.();
                } };
            }
        });
    });
}

export function canClearInput(input) {
    return input?.tagName === 'TEXTAREA' || views.has(input);
}

export function clearInput(input) {
    const view = views.get(input);
    if (view) {
        const { state } = view;
        view.dispatch(state.tr.delete(0, state.doc.content.size).setMeta('addToHistory', false));
    } else if (input?.tagName === 'TEXTAREA') {
        input.value = '';
    } else return false;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (ui.chat?.history) ui.chat.history.pending = '';
    return true;
}

export function readInput(input) {
    return parseInput(input.value ?? '', input.tagName !== 'TEXTAREA').text;
}

export function parseInput(raw, rich) {
    if (!rich) {
        const text = raw.trim();
        return { text, body: start => text.slice(start), rich };
    }
    const root = document.createElement('template');
    root.innerHTML = raw;
    let plain = '';
    const spans = [];
    function visit(node) {
        if (node.nodeType === 3) {
            spans.push({ node, start: plain.length });
            plain += node.data;
        } else if (node.nodeName === 'IMG' && node.getAttribute('src')?.trim()) {
            if (plain && !/\s$/.test(plain)) plain += ' ';
            spans.push({ node, start: plain.length });
            plain += '\uFFFC';
        } else if (node.nodeName === 'BR') plain += '\n';
        else {
            if (plain && /^(P|DIV|LI|H[1-6]|BLOCKQUOTE)$/.test(node.nodeName)) plain += '\n';
            for (const child of node.childNodes) visit(child);
        }
    }
    visit(root.content);

    function body(start = 0) {
        if (!start) return raw;
        const offset = plain.length - plain.trimStart().length + start;
        const span = spans.find(item => item.start + (item.node.length ?? 1) > offset);
        if (!span) return '';
        const range = document.createRange();
        range.selectNodeContents(root.content);
        if (span.node.nodeType === 3) range.setStart(span.node, Math.max(0, offset - span.start));
        else range.setStartBefore(span.node);
        const fragment = document.createElement('div');
        fragment.append(range.cloneContents());
        return fragment.innerHTML;
    }
    return { text: plain.trim(), body, rich };
}
