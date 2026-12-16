import { canSanitizeHTML, formatBody, needsFormatting, safeHTML } from '../text/format.js';

function endpoint(root, node, offset) {
    const path = [];
    while (node !== root) {
        path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
        node = node.parentNode;
    }
    return { path, offset };
}

function restore(root, { path, offset }) {
    const node = path.reduce((parent, index) => parent?.childNodes[index], root) ?? root;
    return [node, Math.min(offset, node.length ?? node.childNodes.length)];
}

export function createEditBody(original, label) {
    let html = original;
    let sourceMode = !canSanitizeHTML();
    let fromVisual = false;
    let sourcePosition;
    let visualPosition;

    function attach(part, signal) {
        const visual = part.querySelector('.ccs4-edit-text');
        const source = part.querySelector('.ccs4-edit-source');
        const button = part.querySelector('.ccs4-edit-mode');
        const doc = part.ownerDocument;
        let dirty = false;
        let renderedHTML;

        function capture() {
            if (dirty) {
                html = sourceMode ? source.value : visual.innerHTML;
                fromVisual = !sourceMode;
                if (!sourceMode) renderedHTML = html;
                dirty = false;
            }
            if (sourceMode) {
                sourcePosition = { start: source.selectionStart, end: source.selectionEnd,
                    top: source.scrollTop, left: source.scrollLeft };
            } else {
                const selection = doc.getSelection();
                visualPosition = { ...visualPosition, top: visual.scrollTop, left: visual.scrollLeft };
                if (visual.contains(selection?.anchorNode) && visual.contains(selection.focusNode)) {
                    visualPosition.anchor = endpoint(visual, selection.anchorNode, selection.anchorOffset);
                    visualPosition.focus = endpoint(visual, selection.focusNode, selection.focusOffset);
                }
            }
        }

        function show() {
            source.hidden = !sourceMode;
            visual.hidden = sourceMode;
            button.hidden = !canSanitizeHTML();
            const title = label(sourceMode ? 'EditText' : 'EditHTML');
            button.title = title;
            button.setAttribute('aria-label', title);
            button.querySelector('span').textContent = sourceMode ? title : 'HTML';
            button.querySelector('i').className = sourceMode ? 'fa-solid fa-pen' : 'fa-solid fa-code';
            if (sourceMode) {
                if (source.value !== html) source.value = html;
            } else if (renderedHTML !== html) {
                visual.innerHTML = safeHTML(html);
                for (const node of visual.querySelectorAll('[data-action],[contenteditable]')) {
                    node.removeAttribute('data-action');
                    node.removeAttribute('contenteditable');
                }
                renderedHTML = html;
            }
        }

        function resume(focus = true) {
            const field = sourceMode ? source : visual;
            const position = sourceMode ? sourcePosition : visualPosition;
            if (focus) field.focus({ preventScroll: true });
            if (sourceMode) source.setSelectionRange(position?.start ?? 0, position?.end ?? 0);
            else if (focus && position?.anchor) {
                doc.getSelection().setBaseAndExtent(...restore(visual, position.anchor), ...restore(visual, position.focus));
            }
            field.scrollTop = position?.top ?? 0;
            field.scrollLeft = position?.left ?? 0;
        }

        for (const field of [source, visual]) {
            field.addEventListener('input', () => { dirty = true; }, { signal });
            field.addEventListener('blur', capture, { signal });
        }
        visual.addEventListener('click', event => {
            if (event.target.closest('a')) event.preventDefault();
        }, { signal });
        visual.addEventListener('paste', event => {
            event.preventDefault();
            doc.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
        }, { signal });
        visual.addEventListener('drop', event => event.preventDefault(), { signal });
        button.addEventListener('click', () => {
            capture();
            sourceMode = !sourceMode;
            show();
            resume();
        }, { signal });
        show();
        return { capture, resume };
    }

    function changedContent() {
        if (html === original) return;
        const markup = /<[^>]+>|&(?:#\w+|\w+);/;
        if (!canSanitizeHTML() && (markup.test(original) || markup.test(html))) return null;
        const content = fromVisual && needsFormatting(html) ? formatBody(html, true) : safeHTML(html);
        const template = document.createElement('template');
        template.innerHTML = content;
        if (!template.content.textContent.trim() && !template.content.querySelector('img,video,audio,hr')) return '';
        return content;
    }

    return { attach, changedContent };
}
