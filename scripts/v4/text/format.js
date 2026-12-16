const ID = 'character-chat-selector';
const markdownTokens = /(?:[*_`~]|^\s*(?:#{1,6}|[-+>]|\d+\.)\s|\]\()/m;
const rubyTokens = /\[([^\[\]|\n]+)\|([^\[\]|\n]+)\]/g;
const textStyles = ['color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-align',
    'text-decoration-line', 'text-decoration-color', 'text-decoration-style'];
const textStyleValue = /^(?:[a-z-]+(?: [a-z-]+)*|[1-9]00|#[0-9a-f]{3,8}|(?:rgba?|hsla?)\([\d\s.,%/+-]+\))$/i;

function allowedStyle(key, value) {
    if (key === 'font-family') return /^[\p{L}\p{N} "'_,.-]+$/u.test(value);
    if (key === 'font-size') {
        const size = /^([\d.]+)(px|pt|em|rem|%)$/.exec(value);
        if (size) return Number(size[1]) <= ({ px: 96, pt: 72, em: 6, rem: 6, '%': 600 })[size[2]];
    }
    return textStyleValue.test(value);
}

export function escapeText(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

export function canSanitizeHTML() {
    return typeof globalThis.DOMPurify?.sanitize === 'function';
}

export function safeHTML(html) {
    if (!canSanitizeHTML()) return escapeText(html);
    const clean = globalThis.DOMPurify.sanitize(html, {
        USE_PROFILES: { html: true },
        ADD_TAGS: ['ruby', 'rt', 'rp'],
        FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'style', 'template'],
        FORBID_ATTR: ['id']
    });
    if (!/\sstyle=/i.test(clean)) return clean;
    const template = document.createElement('template');
    template.innerHTML = clean;
    for (const node of template.content.querySelectorAll('[style]')) {
        const styles = textStyles.map(key => [key, node.style.getPropertyValue(key)]);
        node.removeAttribute('style');
        for (const [key, value] of styles) {
            if (allowedStyle(key, value)) node.style.setProperty(key, value);
        }
    }
    return template.innerHTML;
}

function putRuby(node) {
    const value = node.data;
    const pieces = [];
    let end = 0;
    for (const match of value.matchAll(rubyTokens)) {
        if (value[match.index - 1] === '[' || value[match.index + match[0].length] === ']') continue;
        const ruby = document.createElement('ruby');
        const rt = document.createElement('rt');
        rt.textContent = match[2];
        ruby.append(match[1], rt);
        pieces.push(value.slice(end, match.index), ruby);
        end = match.index + match[0].length;
    }
    if (end) node.replaceWith(...pieces, value.slice(end));
}

function markdown(text, inline = false) {
    const protectedText = [];
    const source = text.replace(/\[\[[^\n]*?\]\](?:\{[^}]*\})?|@[\w.]+\[[^\]]+\](?:\{[^}]*\})?/g, token => {
        protectedText.push(escapeText(token));
        return '\uE000' + protectedText.length + '\uE001';
    });
    const html = inline ? globalThis.marked.parseInline(source) : globalThis.marked.parse(source, { breaks: true }).trim();
    return html.replace(/\uE000(\d+)\uE001/g, (key, index) => protectedText[index - 1] ?? key);
}

function editableText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement.closest('code,pre,a,ruby')) nodes.push(node);
    }
    return nodes;
}

export function needsFormatting(text) {
    return (game.settings.get(ID, 'enableMarkdown') && markdownTokens.test(text))
        || (game.settings.get(ID, 'enableRuby') && /\[[^\]]+\|[^\]]+\]/.test(text));
}

export function formatBody(source, rich, { emote = false } = {}) {
    const root = document.createElement('div');
    if (rich) root.innerHTML = source;
    else root.textContent = source;
    const simple = !root.querySelector(':not(p,br)') && [...root.querySelectorAll('p')].every(p => !p.hasAttributes());
    const text = rich && simple ? root.innerHTML.replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>\s*<p>/gi, '\n\n') : source;
    const value = document.createElement('template');
    if (rich) value.innerHTML = text;
    const plain = rich ? value.content.textContent : source;
    if (!canSanitizeHTML()) return escapeText(plain).replace(/\n/g, '<br>');

    if (game.settings.get(ID, 'enableMarkdown') && markdownTokens.test(plain) && globalThis.marked?.parse) {
        if (simple) root.innerHTML = markdown(plain);
        else if (globalThis.marked.parseInline) {
            for (const node of editableText(root)) {
                if (!markdownTokens.test(node.data)) continue;
                const fragment = document.createElement('template');
                fragment.innerHTML = markdown(escapeText(node.data), true);
                node.replaceWith(fragment.content);
            }
        }
    } else if (!rich) root.innerHTML = escapeText(plain).replace(/\n/g, '<br>');
    if (game.settings.get(ID, 'enableRuby') && plain.includes('|')) editableText(root).forEach(putRuby);
    const first = root.firstChild;
    if (first?.nodeName === 'P') {
        if (!first.nextSibling && !first.hasAttributes()) return safeHTML(first.innerHTML);
        if (emote) {
            // Foundry가 본문 앞에 붙이는 이름을 첫 문단과 같은 줄에 둔다.
            if (first.nextSibling?.nodeType === 3 && !first.nextSibling.data.trim()) first.nextSibling.remove();
            if (first.hasAttribute('style')) {
                const span = document.createElement('span');
                span.style.cssText = first.style.cssText;
                span.append(...first.childNodes);
                first.replaceWith(span);
            } else first.replaceWith(...first.childNodes);
        }
    }
    return safeHTML(root.innerHTML);
}

export function updateRubyStyles() {
    const style = document.documentElement.style;
    style.setProperty('--ccs-ruby-size', game.settings.get(ID, 'rubyTextSize') + 'em');
    style.setProperty('--ccs-ruby-color', game.settings.get(ID, 'rubyTextColor'));
}
