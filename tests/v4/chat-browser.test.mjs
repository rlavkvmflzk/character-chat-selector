import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, executablePath, firefox, firefoxPath, skip } from './browser.mjs';

async function openPage(t, engine = chromium, path = executablePath) {
    const browser = await engine.launch({ executablePath: path });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.route('**/*', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
        if (!/^\/[a-z/-]+\.js$/.test(path)) return route.abort();
        const file = new URL('../../scripts/v4' + path, import.meta.url);
        return route.fulfill({ contentType: 'text/javascript', body: readFileSync(file, 'utf8') });
    });
    await page.goto('http://localhost/');
    return page;
}

test('기본 발화자는 전송할 때마다 토큰 선택을 확인하고 원문만 기록한다', { skip }, async t => {
    const page = await openPage(t);
    const result = await page.evaluate(async () => {
        const { createSendHandler } = await import('/foundry/send.js');
        const { registerChatEditor } = await import('/foundry/input.js');
        const { createSession } = await import('/session.js');
        const input = document.body.appendChild(document.createElement('div'));
        input.id = 'chat-message';
        const messages = [];
        window.canvas = { ready: true, tokens: { controlled: [] } };
        window.game = {
            user: { character: { id: 'assigned' } }, release: { generation: 14 },
            settings: { get: (_, key) => key === 'messageMode' ? 'ic' : false }
        };
        window.ui = { chat: {
            constructor: { parse: () => ['none'] }, history: { queue: [] },
            processMessage: async text => messages.push(text)
        } };
        window.foundry = { prosemirror: { Plugin: class { constructor(spec) { this.spec = spec; } } } };
        const plugins = { chatInput: { spec: { instance: { chat: ui.chat } } } };
        registerChatEditor((_, callback) => callback(null, plugins));
        plugins.ccsInput.spec.view({
            dom: input, dispatch() { input.value = ''; },
            state: { doc: { content: { size: 10 } }, tr: { delete() { return this; }, setMeta() {} } }
        });
        const session = createSession(() => null);
        const handle = createSendHandler(session, { onKey() {} });
        input.addEventListener('keydown', event => handle(event, {}));
        async function enter(value) {
            input.value = value;
            const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
            input.dispatchEvent(event);
            await Promise.resolve();
            return [event.defaultPrevented, input.value];
        }
        const first = await enter('<p>첫 <strong>대사</strong></p>');
        canvas.tokens.controlled.push({ id: 't' });
        const selected = await enter('<p>토큰 대사</p>');
        canvas.tokens.controlled.pop();
        const released = await enter('<p>다음 대사</p>');
        game.release.generation = 13;
        const legacy = await enter('일반 대사');
        return { first, selected, released, legacy, messages, history: ui.chat.history.queue };
    });
    assert.deepEqual(result.first, [true, '']);
    assert.deepEqual(result.selected, [false, '<p>토큰 대사</p>']);
    assert.deepEqual(result.released, [true, '']);
    assert.deepEqual(result.legacy, [false, '일반 대사']);
    assert.equal(result.messages.length, 2);
    assert.match(result.messages[0], /^<p>\/ooc .*첫 <strong>대사<\/strong>/);
    assert.match(result.messages[1], /^<p>\/ooc .*다음 대사/);
    assert.deepEqual(result.history, ['<p>다음 대사</p>', '<p>첫 <strong>대사</strong></p>']);
});

test('중복 전송, 생성 취소, 오류, 늦은 응답에도 입력과 발화자가 유지된다', { skip }, async t => {
    const page = await openPage(t);
    const result = await page.evaluate(async () => {
        const { parseInput } = await import('/foundry/input.js');
        const { createSendHandler } = await import('/foundry/send.js');
        const { createSession } = await import('/session.js');
        const rich = parseInput('<p> /as <strong>상인</strong> <em>안녕하세요</em></p><p>[[1d6]]</p>', true);
        const body = rich.body(rich.text.indexOf('안녕'));
        const calls = [], errors = [];
        let pending;
        const actors = new Map([['a', { id: 'a', name: '앨리스' }], ['b', { id: 'b', name: '밥' }]]);
        const session = createSession(id => actors.get(id));
        session.replaceActors([...actors.values()]);
        session.selectActor('a');
        window.Hooks = { onError: (_, error) => errors.push(error.message) };
        window.ui = { chat: { constructor: { parse: () => ['invalid'] }, history: { queue: [] } } };
        window.CONST = { CHAT_MESSAGE_STYLES: { IC: 2 } };
        window.game = { user: { isGM: true }, actors, release: { generation: 14 }, settings: { get: () => 'public' } };
        window.foundry = { documents: { ChatMessage: { implementation: {
            create(message) {
                calls.push(message);
                return new Promise((resolve, reject) => { pending = { resolve, reject }; });
            }
        } } } };
        const input = document.createElement('textarea');
        input.id = 'chat-message';
        document.body.append(input);
        const handle = createSendHandler(session, { onKey() {} });
        input.addEventListener('keydown', event => handle(event, {}));
        const enter = () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
        input.value = '/as 상인 첫 인사';
        enter();
        enter();
        session.selectActor('b');
        input.value = '/as 순찰대 다음 대사';
        pending.resolve({});
        await Promise.resolve();
        const after = [input.value, session.selection];
        enter();
        pending.resolve(undefined);
        await Promise.resolve();
        enter();
        pending.reject(new Error('전송 실패'));
        await Promise.resolve();
        const failed = [input.value, session.selection];
        enter();
        pending.resolve({});
        await Promise.resolve();
        return { after, failed, final: [input.value, session.selection], count: calls.length,
            history: ui.chat.history.queue, errors, body };
    });
    assert.equal(result.body, '<p><em>안녕하세요</em></p><p>[[1d6]]</p>');
    assert.deepEqual(result.after, ['/as 순찰대 다음 대사', { actorId: 'b', alias: null }]);
    assert.deepEqual(result.failed, result.after);
    assert.deepEqual(result.final, ['', { actorId: 'b', alias: '순찰대' }]);
    assert.equal(result.count, 4);
    assert.deepEqual(result.history, ['/as 순찰대 다음 대사', '/as 상인 첫 인사']);
    assert.deepEqual(result.errors, ['전송 실패']);
});

test('V13과 V14의 귓속말 및 OOC는 본문만 변환하고 수신자, 권한 검사와 이력은 유지한다', { skip }, async t => {
    const page = await openPage(t);
    for (const generation of [13, 14]) {
        const result = await page.evaluate(async generation => {
            const { createSendHandler } = await import('/foundry/send.js');
            const { registerChatEditor } = await import('/foundry/input.js');
            const { createSession } = await import('/session.js');
            const session = createSession(() => null);
            session.apply({ actorId: null, alias: '상인' });
            const input = document.createElement(generation === 13 ? 'textarea' : 'div');
            input.id = 'chat-message';
            const calls = [], errors = [];
            let enabled = true;
            window.game = { release: { generation }, settings: { get: () => enabled } };
            window.DOMPurify = { sanitize: html => html };
            window.marked = { parse: text => '<p>' + text.replace('**인사**', '<strong>인사</strong>') + '</p>' };
            window.Hooks = { onError: (_, error) => errors.push(error.message) };
            window.ui = { chat: {
                constructor: { parse(raw) {
                    const source = generation === 14 ? raw.replace(/^<p>|<\/p>$/gi, '') : raw;
                    const whisper = /^(\/w(?:hisper)?\s)(\[[^\]]+]|\S+)\s*([^]*)/i.exec(source);
                    if (whisper) return ['whisper', whisper];
                    const command = /^(\/(?:gm|players|reply|ooc) )([^]*)/i.exec(source);
                    return command ? [command[1].trim().slice(1), command] : ['none'];
                } },
                history: { queue: [] },
                async processMessage(message, options) {
                    calls.push([message, options?.speaker]);
                    if (message.includes('/w 금지')) throw new Error('권한 없음');
                    return true;
                }
            } };
            if (generation === 14) {
                window.foundry = { prosemirror: { Plugin: class { constructor(spec) { this.spec = spec; } } } };
                const plugins = { chatInput: { spec: { instance: { chat: ui.chat } } } };
                registerChatEditor((_, callback) => callback(null, plugins));
                plugins.ccsInput.spec.view({
                    dom: input, dispatch() { input.value = ''; },
                    state: { doc: { content: { size: 1 } }, tr: { delete() { return this; }, setMeta() {} } }
                });
            }
            const handle = createSendHandler(session, { onKey() {} });
            const enter = async text => {
                input.value = generation === 14 ? '<p>' + text + '</p>' : text;
                const result = handle({ target: input, key: 'Enter', preventDefault() {} }, {});
                await Promise.resolve();
                return result;
            };
            for (const prefix of ['/w [A_B, C]   ', '/whisper GM ', '/gm ', '/players ', '/reply ', '/ooc ']) {
                await enter(prefix + '**인사** [字|자]');
            }
            await enter('/w 금지 **인사**');
            const draft = input.value;
            const plain = await enter('/w A_B 그대로');
            enabled = false;
            const disabled = await enter('/ooc **인사**');
            return { calls, errors, draft, plain, disabled, history: ui.chat.history.queue, alias: session.selection.alias };
        }, generation);
        const raw = value => generation === 14 ? '<p>' + value + '</p>' : value;
        const prefixes = ['/w [A_B, C]   ', '/whisper GM ', '/gm ', '/players ', '/reply ', '/ooc '];
        assert.deepEqual(result.calls, [
            ...prefixes.map(prefix => [raw(prefix + '<strong>인사</strong> <ruby>字<rt>자</rt></ruby>'), undefined]),
            [raw('/w 금지 <strong>인사</strong>'), undefined]
        ]);
        assert.deepEqual(result.errors, ['권한 없음']);
        assert.equal(result.draft, raw('/w 금지 **인사**'));
        assert.deepEqual(result.history, prefixes.reverse().map(prefix => raw(prefix + '**인사** [字|자]')));
        assert.equal(result.plain, undefined);
        assert.equal(result.disabled, undefined);
        assert.equal(result.alias, '상인');
    }
});

test('HTML 창과 이미지 단독 전송에 같은 화자를 적용하고 편집기 종료 시 원래 동작을 복원한다', { skip }, async t => {
    const page = await openPage(t);
    const result = await page.evaluate(async () => {
        const { createSendHandler } = await import('/foundry/send.js');
        const { registerChatEditor } = await import('/foundry/input.js');
        const { createSession } = await import('/session.js');
        const actor = { id: 'a', name: '앨리스' };
        const session = createSession(id => id === actor.id ? actor : null);
        session.selectActor('a');
        const sent = [], native = [];
        let mode = 'public', parses = 0;
        window.game = { release: { generation: 14 }, user: { id: 'gm', isGM: true }, actors: new Map([['a', actor]]),
            settings: { get: (_, key) => key === 'messageMode' ? mode : false } };
        window.ui = { chat: {
            constructor: { parse: value => { parses++; return [value.includes('/cast ') ? 'cast' : 'none']; } },
            history: { queue: [] },
            processMessage: async (message, { speaker }) => sent.push([speaker?.actor, message])
        } };
        window.CONST = { CHAT_MESSAGE_STYLES: { IC: 2 } };
        window.DOMPurify = { sanitize: html => html };
        window.foundry = {
            prosemirror: { Plugin: class { constructor(spec) { this.spec = spec; } } },
            documents: { ChatMessage: { implementation: {
                create: async data => sent.push([data.speaker.alias, data.content])
            } } }
        };
        const handle = createSendHandler(session, { onKey() {} });
        const input = document.createElement('div');
        input.id = 'chat-message';
        const view = {
            dom: input, dispatch() { input.value = ''; },
            state: { doc: { content: { size: 1 } }, tr: { delete() { return this; }, setMeta() {} } }
        };
        const original = async () => native.push(input.value);
        const instance = { chat: ui.chat, sendMessage: original };
        const plugins = { chatInput: { spec: { instance } } };
        registerChatEditor((_, callback) => callback(null, plugins), handle.fromEditor);
        const binding = plugins.ccsInput.spec.view(view);
        async function enter(field) {
            if (handle({ target: field, key: 'Enter', preventDefault() {} }, {}) !== false) await instance.sendMessage(view);
            await Promise.resolve();
        }
        input.value = '<p><strong>대사</strong></p>';
        await instance.sendMessage(view);
        input.value = '<p><img src="a.png"></p>';
        await enter(input);
        input.value = '<p>/as 경비병 <img src="b.png"></p>';
        await instance.sendMessage(view);
        mode = 'gm';
        input.value = '<p><img src="private.png"></p>';
        await instance.sendMessage(view);
        parses = 0;
        input.value = '<p>/cast 주문</p>';
        await enter(input);
        const delegatedParses = parses;
        binding.destroy();
        const textarea = document.createElement('textarea');
        textarea.id = 'chat-message';
        game.release.generation = 13;
        session.selectActor('a');
        textarea.value = '<img src="c.png">';
        await enter(textarea);
        return { sent, native, delegatedParses, restored: instance.sendMessage === original };
    });
    assert.deepEqual(result.sent, [
        ['a', '<p>/ic <strong>대사</strong></p>'], ['a', '<p>/ic <img src="a.png"></p>'],
        ['경비병', '<img src="b.png">'], ['a', '/ic <img src="c.png">']
    ]);
    assert.deepEqual(result.native, ['<p><img src="private.png"></p>', '<p>/cast 주문</p>']);
    assert.equal(result.delegatedParses, 1);
    assert.equal(result.restored, true);
});

test('V14 HTML 창의 이미지 명령은 저장 후 Enter와 직접 전송 모두 수신자와 임시 이름을 보존한다', { skip }, async t => {
    const page = await openPage(t);
    const result = await page.evaluate(async () => {
        const { createSendHandler } = await import('/foundry/send.js');
        const { registerChatEditor } = await import('/foundry/input.js');
        const { createSession } = await import('/session.js');
        const session = createSession(() => null);
        const sent = [], warnings = [], native = [];
        const input = document.createElement('div');
        input.id = 'chat-message';
        const view = {
            dom: input, dispatch() { input.value = ''; },
            state: { doc: { content: { size: 1 } }, tr: { delete() { return this; }, setMeta() {} } }
        };
        window.game = {
            release: { generation: 14 }, user: { id: 'gm' }, i18n: { localize: key => key },
            settings: { get: (_, key) => key === 'messageMode' ? 'public' : false }
        };
        window.CONST = { CHAT_MESSAGE_STYLES: { IC: 2 } };
        window.DOMPurify = { sanitize: html => html };
        window.foundry = {
            prosemirror: { Plugin: class { constructor(spec) { this.spec = spec; } } },
            documents: { ChatMessage: { implementation: {
                create: async data => sent.push([data.speaker.alias, data.content])
            } } }
        };
        let changeRecipient = false;
        window.ui = { notifications: { warn: key => warnings.push(key) }, chat: {
            constructor: { parse(raw) {
                const source = raw.replace(/^<p>|<\/p>$/gi, '');
                const match = /^(\/w(?:hisper)?\s)(\[[^\]]+]|\S+)\s*([^]*)/i.exec(source);
                if (match && changeRecipient && raw.includes('<img')) match[2] = 'other';
                if (match) return ['whisper', match];
                const command = /^(\/(?:gm|players|reply|ooc) )([^]*)/i.exec(source);
                return command ? [command[1].trim().slice(1), command] : ['none'];
            } }, history: { queue: [] }, processMessage: async (raw, options) => sent.push([options, raw])
        } };
        const handle = createSendHandler(session, { onKey() {} });
        function setMessage(view, value) {
            input.value = value.replace(/<p>([^<]*?)\s*(<img [^>]+>)<\/p>/g, '$2<p>$1</p>')
                .replace(/\s+<\/p>/g, '</p>');
        }
        const instance = { chat: ui.chat, setMessage, sendMessage: () => native.push(input.value) };
        const plugins = { chatInput: { spec: { instance } } };
        registerChatEditor((_, cb) => cb(null, plugins), handle.fromEditor);
        const binding = plugins.ccsInput.spec.view(view);
        const image = '<img src="art.png">';
        async function send(raw, enter = false) {
            instance.setMessage(view, raw);
            if (!enter || handle({ target: input, key: 'Enter', preventDefault() {} }, {}) !== false) {
                await instance.sendMessage(view);
            }
            await Promise.resolve();
            return input.value;
        }
        await send('<p>/as Rose ' + image + '</p>');
        await send('<p>/as 달빛</p>' + image, true);
        await send('<p>/w Player ' + image + '</p>');
        await send('<p>/whisper [A, B]</p>' + image, true);
        for (const prefix of ['/gm', '/reply', '/players', '/ooc']) await send('<p>' + prefix + ' ' + image + '</p>');
        const drafts = [];
        for (const raw of ['<p>/w</p>' + image, image + '<p>/w Player</p>', '<p>/as</p>' + image]) {
            drafts.push(await send(raw, true));
        }
        changeRecipient = true;
        drafts.push(await send('<p>/w Player</p>' + image));
        window.DOMPurify = undefined;
        drafts.push(await send('<p>/gm</p>' + image));
        binding.destroy();
        return { sent, native, drafts, warnings, alias: session.selection.alias, history: ui.chat.history.queue.length,
            restored: instance.setMessage === setMessage };
    });
    const image = '<img src="art.png">';
    assert.deepEqual(result.sent, [
        ['Rose', image], ['달빛', image],
        ...['/w Player', '/whisper [A, B]', '/gm', '/reply', '/players', '/ooc'].map(prefix =>
            [undefined, '<p>' + prefix + ' ' + image + '</p>'])
    ]);
    assert.deepEqual(result.native, []);
    assert.equal(result.alias, '달빛');
    assert.equal(result.history, 8);
    assert.equal(result.warnings.length, 5);
    assert.ok(result.drafts.every(draft => draft.includes(image)));
    assert.equal(result.restored, true);
});

test('채팅 매크로의 CCS 명령만 실행하고 일반 매크로와 명시한 화자는 Foundry에 맡긴다', { skip }, async t => {
    const page = await openPage(t);
    const result = await page.evaluate(async () => {
        const { registerChatMacros } = await import('/foundry/send.js');
        const { createSession } = await import('/session.js');
        const actors = [{ id: 'a', name: '앨리스' }, { id: 'b', name: '밥' }, { id: 'c', name: '밥 경' }];
        const session = createSession(id => actors.find(actor => actor.id === id));
        session.replaceActors(actors);
        const native = [], sent = [], selections = [], warnings = [], choices = [];
        let mode = 'ic';
        class Macro {
            type = 'chat';
            canExecute = true;
            execute(scope) { native.push([this.command, scope?.speaker?.actor]); return 'native'; }
        }
        window.CONFIG = { Macro: { documentClass: Macro } };
        window.CONST = { CHAT_MESSAGE_STYLES: { IC: 2 } };
        window.game = { user: { id: 'gm' }, i18n: { localize: key => key }, release: { generation: 14 },
            settings: { get: (_, key) => key === 'messageMode' ? mode : false } };
        window.ui = { notifications: { warn: key => warnings.push(key) },
            chat: { constructor: { parse: text => [text === '!예약' ? 'external' : text.startsWith('/') ? 'invalid' : 'none'] } } };
        window.foundry = { documents: { ChatMessage: { implementation: {
            create: async data => { sent.push([data.speaker.alias, data.content]); return data; }
        } } } };
        const original = Macro.prototype.execute;
        const stop = registerChatMacros(session, { choose: (actors, options) => choices.push([actors.length, options.fromMacro]) });
        const macro = new Macro();
        async function run(command, scope) {
            macro.command = command;
            const result = await macro.execute(scope);
            if (result !== 'native') selections.push([session.selection.actorId, session.selection.alias]);
        }
        for (const text of ['/c 앨리스', '!밥', '/as 경비병', '/as', '<p>/as 상인 인사</p>', '!']) await run(text);
        await run('/c 밥 ');
        await run('/c ㅂ');
        await run('!없음');
        mode = 'gm';
        await run('/as 상인 비공개');
        for (const text of ['일반', '/r 1d6', '/cast', '/aside', '/c밥', '!예약']) await run(text);
        await run('!밥', { speaker: { actor: 'a' } });
        macro.canExecute = false;
        await run('/c');
        macro.canExecute = true;
        macro.type = 'script';
        await run('!앨리스');
        stop();
        return { native, sent, selections, warnings, choices, restored: original === Macro.prototype.execute };
    });
    assert.equal(result.restored, true);
    assert.deepEqual(result.sent, [['상인', '인사']]);
    assert.deepEqual(result.selections, [['a', null], ['b', null], ['b', '경비병'], ['b', null], ['b', '상인'],
        [null, null], ['b', null], ['b', null], ['b', null], ['b', null]]);
    assert.deepEqual(result.choices, [[2, true]]);
    assert.deepEqual(result.warnings, ['CHATSELECTOR.Warnings.NoMatch', 'CHATSELECTOR.V4.messageMode']);
    assert.deepEqual(result.native.map(([command]) => command),
        ['일반', '/r 1d6', '/cast', '/aside', '/c밥', '!예약', '!밥', '/c', '!앨리스']);
    assert.equal(result.native[6][1], 'a');
});

test('여러 문단의 감정 표현은 화자와 첫 문장을 같은 줄에 한 번만 표시한다', { skip }, async t => {
    const page = await openPage(t);
    const result = await page.evaluate(async () => {
        const { createSendHandler } = await import('/foundry/send.js');
        const { createSession } = await import('/session.js');
        const actor = { id: 'a', name: '앨리스' };
        const session = createSession(id => id === 'a' ? actor : null);
        session.selectActor('a');
        const messages = [];
        window.game = { user: { isGM: true }, actors: new Map([['a', actor]]),
            release: { generation: 13 }, settings: { get: () => true } };
        window.ui = { chat: { constructor: { parse: () => ['emote'] },
            processMessage: async (raw, { speaker }) => messages.push(speaker.alias + ' ' + raw.slice(4).replaceAll('\n', '<br>'))
        } };
        window.CONST = { CHAT_MESSAGE_STYLES: { EMOTE: 3 } };
        window.foundry = { documents: { ChatMessage: { implementation: { create: async data => messages.push(data.content) } } } };
        window.DOMPurify = { sanitize: html => html };
        window.marked = { parse: () => '<p><strong>웃는다</strong></p>\n<p>떠난다</p>' };
        const handle = createSendHandler(session, { onKey() {} });
        const input = document.createElement('textarea');
        input.id = 'chat-message';
        for (const alias of [null, '상인']) {
            session.apply({ actorId: 'a', alias });
            input.value = '/me **웃는다**\n\n떠난다';
            handle({ target: input, key: 'Enter', preventDefault() {} }, {});
            await Promise.resolve();
        }
        const { formatBody } = await import('/text/format.js');
        messages.push(formatBody('<p style="color: red">인사</p>', true, { emote: true }));
        return messages;
    });
    assert.deepEqual(result.slice(0, 2), ['앨리스', '상인'].map(name => name + ' <strong>웃는다</strong><p>떠난다</p>'));
    assert.equal(result[2], '<span style="color: red;">인사</span>');
});

for (const [name, engine, path] of [['Chromium', chromium, executablePath], ['Firefox', firefox, firefoxPath]]) {
    test(name + '에서 같은 프레임에 대상 표시가 10px 줄었다 돌아와도 하단만 보정한다', {
        skip: engine && path ? false : '로컬 Playwright 및 ' + name + ' 필요'
    }, async t => {
        const page = await openPage(t, engine, path);
        const result = await page.evaluate(async () => {
            const { registerReading } = await import('/presentation/reading.js');
            const hooks = {};
            const stop = registerReading((key, fn) => { hooks[key] = fn; });
            const element = document.body.appendChild(document.createElement('div'));
            element.innerHTML = '<style>section[visible]{height:10px}</style>'
                + '<div class="chat-scroll" style="height:300px;overflow:auto"><div class="chat-log">'
                + '<div style="height:3000px"></div><section visible></section><div style="height:200px"></div></div></div>';
            const scroll = element.querySelector('.chat-scroll');
            const targets = element.querySelector('section');
            const gap = () => scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
            const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
            hooks.renderChatLog({ element });
            scroll.scrollTop = scroll.scrollHeight;
            await frame();
            await frame();
            const start = scroll.scrollTop;
            targets.removeAttribute('visible');
            const clamped = start - scroll.scrollTop;
            targets.setAttribute('visible', '');
            const lost = gap();
            await frame();
            await frame();
            await frame();
            const end = gap();
            scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
            scroll.scrollTop -= 10;
            const reading = scroll.scrollTop;
            await frame();
            targets.removeAttribute('visible');
            void scroll.scrollHeight;
            targets.setAttribute('visible', '');
            await frame();
            await frame();
            await frame();
            const moved = scroll.scrollTop - reading;
            stop();
            return { clamped, lost, end, moved };
        });
        assert.deepEqual(result, { clamped: 10, lost: 10, end: 0, moved: 0 });
    });

    test(name + '에서 화면 밖 카드 높이와 창 너비 변경을 반영하고 스타일과 관찰을 정리한다', {
        skip: engine && path ? false : '로컬 Playwright 및 ' + name + ' 필요'
    }, async t => {
        const page = await openPage(t, engine, path);
        const result = await page.evaluate(async () => {
            const { registerReading } = await import('/presentation/reading.js');
            const hooks = {};
            const stop = registerReading((key, fn) => { hooks[key] = fn; });
            const element = document.body.appendChild(document.createElement('div'));
            element.innerHTML = '<div class="chat-scroll" style="height:480px;width:500px;overflow:auto">'
                + '<ol class="chat-log" style="margin:0;padding:0;list-style:none"></ol></div>';
            const s = element.firstChild, log = s.firstChild;
            const frames = async () => {
                for (let i = 0; i < 7; i++) await new Promise(requestAnimationFrame);
            };
            const card = () => {
                const row = document.createElement('li');
                row.className = 'chat-message';
                row.innerHTML = '<div style="height:100px"></div>';
                return row;
            };
            const rows = Array.from({ length: 275 }, card);
            const long = rows[7];
            long.firstChild.style.cssText = 'font:16px/20px monospace;word-break:break-all';
            long.firstChild.textContent = 'word '.repeat(44);
            rows[8].style.contentVisibility = 'visible';
            log.append(...rows);
            const app = { element };
            s.scrollTop = s.scrollHeight;
            hooks.renderChatLog(app);
            hooks.renderChatLog(app);
            await frames();
            const initial = long.offsetHeight;
            const cached = rows[11].style.contentVisibility;
            const last = rows.at(-1).style.contentVisibility;
            const old = rows[10];
            old.replaceWith(card());
            rows[11].firstChild.style.height = '500px';
            await frames();
            const grown = rows[11].offsetHeight;
            s.style.width = '280px';
            await frames();
            const narrow = long.offsetHeight;
            const gap = s.scrollHeight - s.scrollTop - s.clientHeight;
            const top = () => rows[140].getBoundingClientRect().top - s.getBoundingClientRect().top;
            s.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
            s.scrollTop += top();
            await frames();
            const seek = top();
            s.style.width = '500px';
            await frames();
            const widened = top();
            rows[12].style.setProperty('content-visibility', 'hidden', 'important');
            rows[13].style.containIntrinsicBlockSize = '555px';
            hooks.closeChatLog(app);
            await frames();
            stop();
            return { initial, narrow, cached, last, grown, gap, seek, widened, removed: old.style.contentVisibility,
                preexisting: rows[8].style.contentVisibility, owned: rows[11].style.contentVisibility,
                later: rows[12].style.contentVisibility, other: rows[13].style.containIntrinsicBlockSize };
        });
        assert.ok(result.narrow > result.initial);
        const { initial, narrow, ...checks } = result;
        assert.deepEqual(checks, { cached: 'auto', last: '', grown: 500, gap: 0, seek: 0, widened: 0,
            removed: '', preexisting: 'visible', owned: '', later: 'hidden', other: '555px' });
    });

    test(name + '에서 하단 근처와 이미지 로딩 중에 올린 위치를 지키고 직접 맨 아래로 가면 다시 따라간다', {
        skip: engine && path ? false : '로컬 Playwright 및 ' + name + ' 필요'
    }, async t => {
        const page = await openPage(t, engine, path);
        const result = await page.evaluate(async () => {
            const { registerReading } = await import('/presentation/reading.js');
            const hooks = {};
            const stop = registerReading((key, fn) => { hooks[key] = fn; });
            const element = document.body.appendChild(document.createElement('div'));
            element.innerHTML = '<div class="chat-scroll" style="height:400px;overflow:auto"><div class="chat-log">'
                + '<div style="height:7000px"></div></div></div><button data-action="jumpToBottom"></button>';
            const scroll = element.firstElementChild;
            const log = scroll.firstElementChild;
            const bottom = () => scroll.scrollHeight - scroll.clientHeight;
            const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const jump = () => { scroll.scrollTop = bottom(); };
            element.lastElementChild.addEventListener('click', () => app.scrollBottom());
            window.game = { messages: new Map() };
            const append = () => {
                const row = document.createElement('div');
                row.dataset.messageId = String(game.messages.size + 1);
                game.messages.set(row.dataset.messageId, { isAuthor: false });
                row.style.height = '140px';
                log.append(row);
                return row;
            };
            const up = async pixels => {
                scroll.dispatchEvent(new WheelEvent('wheel', { deltaY: -pixels }));
                scroll.scrollTop -= pixels;
                await frame();
                return scroll.scrollTop;
            };
            jump();
            const app = { element, isAtBottom: true, scrollBottom: async () => jump() };
            hooks.renderChatLog(app);
            await frame();
            const near = await up(45);
            append();
            await app.scrollBottom();
            await frame();
            const moved = [scroll.scrollTop - near];
            for (const type of ['load', 'error']) {
                element.lastElementChild.click();
                await frame();
                const img = append().appendChild(document.createElement('img'));
                const pending = new Promise(resolve => { img[type === 'load' ? 'onload' : 'onerror'] = resolve; });
                await frame();
                app.isAtBottom = false;
                const reading = await up(630);
                img.dispatchEvent(new Event(type));
                await pending;
                await app.scrollBottom();
                await frame();
                moved.push(scroll.scrollTop - reading);
                app.isAtBottom = true;
            }
            element.lastElementChild.click();
            await frame();
            append();
            await frame();
            stop();
            return { moved, gap: bottom() - scroll.scrollTop };
        });
        assert.deepEqual(result, { moved: [0, 0, 0], gap: 0 });
    });

    test(name + '에서 카드가 줄었다 커져도 하단을 따라가고 직접 올린 위치는 유지한다', {
        skip: engine && path ? false : '로컬 Playwright 및 ' + name + ' 필요'
    }, async t => {
        const page = await openPage(t, engine, path);
        const result = await page.evaluate(async () => {
            const { registerReading } = await import('/presentation/reading.js');
            const hooks = {};
            window.game = { messages: new Map() };
            const stop = registerReading((key, fn) => { hooks[key] = fn; });
            const element = document.body.appendChild(document.createElement('div'));
            element.innerHTML = '<div class="chat-scroll" style="height:400px;overflow:auto"><div class="chat-log"></div></div>';
            const scroller = element.firstElementChild;
            const log = scroller.firstElementChild;
            const append = height => {
                const row = log.appendChild(document.createElement('div'));
                row.dataset.messageId = String(log.children.length);
                row.style.height = height + 'px';
                game.messages.set(row.dataset.messageId, { timestamp: log.children.length, isAuthor: false });
                return row;
            };
            for (let i = 0; i < 50; i++) append(60);
            const card = append(340);
            append(60);
            const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const gap = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
            scroller.scrollTop = scroller.scrollHeight;
            hooks.renderChatLog({ element });
            await frame();
            const start = scroller.scrollTop;
            card.style.height = '120px';
            const clamped = scroller.scrollTop;
            card.style.height = '500px';
            await frame();
            const afterCard = gap();
            append(95);
            await frame();
            const afterMessage = gap();
            const replacement = card.cloneNode();
            replacement.style.height = '100px';
            card.replaceWith(replacement);
            const clampedAgain = scroller.scrollTop;
            replacement.style.height = '500px';
            await frame();
            const afterReplacement = gap();
            const details = replacement.appendChild(document.createElement('section'));
            details.style.height = '500px';
            replacement.style.height = 'auto';
            await frame();
            details.hidden = true;
            const collapsed = scroller.scrollTop;
            details.hidden = false;
            await frame();
            const afterToggle = gap();
            const reading = [];
            for (const event of [
                new WheelEvent('wheel', { deltaY: -100 }),
                new KeyboardEvent('keydown', { key: 'PageUp' }),
                new Event('touchmove'), new PointerEvent('pointerdown')
            ]) {
                scroller.dispatchEvent(event);
                const target = scroller.scrollTop - 100;
                scroller.scrollTop = target;
                append(50);
                await frame();
                append(40);
                await frame();
                window.dispatchEvent(new PointerEvent('pointerup'));
                reading.push(scroller.scrollTop - target);
                scroller.scrollTop = scroller.scrollHeight;
                await frame();
            }
            append(44);
            await frame();
            stop();
            return { start, clamped, clampedAgain, collapsed, afterCard, afterMessage, afterReplacement, afterToggle,
                reading, end: gap() };
        });
        assert.ok(result.clamped < result.start && result.clampedAgain < result.start && result.collapsed < result.start);
        assert.equal(result.afterCard, 0);
        assert.equal(result.afterMessage, 0);
        assert.equal(result.afterReplacement, 0);
        assert.equal(result.afterToggle, 0);
        assert.deepEqual(result.reading, [0, 0, 0, 0]);
        assert.equal(result.end, 0);
    });

    test(name + '에서 올려 둔 동안의 자동 내림만 막고 입력 없이 밀린 위치와 내려오는 도중의 새 글은 따라간다', {
        skip: engine && path ? false : '로컬 Playwright 및 ' + name + ' 필요'
    }, async t => {
        const page = await openPage(t, engine, path);
        const result = await page.evaluate(async () => {
            const { registerReading } = await import('/presentation/reading.js');
            const hooks = {};
            window.game = { messages: new Map() };
            const element = document.body.appendChild(document.createElement('div'));
            element.innerHTML = '<div class="chat-scroll" style="height:400px;overflow:auto"><div class="chat-log"></div></div>'
                + '<button data-action="jumpToBottom" hidden></button>';
            const [scroller, button] = element.children;
            const log = scroller.firstElementChild;
            const append = (height = 70) => {
                const row = log.appendChild(document.createElement('div'));
                row.style.height = height + 'px';
                return row;
            };
            for (let i = 0; i < 120; i++) append();
            class Chat {
                element = element;
                async scrollBottom() { scroller.scrollTop = scroller.scrollHeight; }
            }
            const app = new Chat();
            const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
            const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const gap = () => Math.round(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop);
            const wheel = deltaY => scroller.dispatchEvent(new WheelEvent('wheel', { deltaY }));
            const stop = registerReading((key, fn) => { hooks[key] = fn; });
            hooks.renderChatLog(app);
            await frame();

            wheel(-15);
            scroller.scrollTop -= 15;
            await frame();
            for (let i = 0; i < 4; i++) {
                await app.scrollBottom();
                await frame();
            }
            const held = gap();
            append();
            await frame();
            const shown = !button.hidden;
            element.lastElementChild.addEventListener('click', () => app.scrollBottom(), { once: true });
            button.click();
            await frame();
            const jumped = gap();

            wheel(-40);
            append();
            await app.scrollBottom();
            const waiting = gap();
            await wait(350);
            const resumed = gap();

            const rows = Array.from(log.children);
            for (let i = 0; i < 4; i++) rows.at(-40 - i).style.height = '89px';
            await frame();
            const drift = [];
            for (let i = 0; i < 4; i++) {
                rows.at(-40 - i).style.height = '70px';
                rows.at(-2 - i).style.height = '89px';
                await frame();
                drift.push(gap());
            }

            wheel(-300);
            scroller.scrollTop -= 300;
            await frame();
            wheel(300);
            scroller.scrollTop += 150;
            await frame();
            append(120);
            await frame();
            scroller.scrollTop += 150;
            await frame();
            const returned = gap();
            stop();
            return { held, shown, jumped, waiting, resumed, drift, returned, restored: !Object.hasOwn(app, 'scrollBottom') };
        });
        assert.deepEqual(result, {
            held: 15, shown: true, jumped: 0, waiting: 70, resumed: 0, drift: [0, 0, 0, 0], returned: 0, restored: true
        });
    });
}

test('본창의 읽던 위치와 팝아웃 하단 추적을 분리하고 옛 메시지는 원래 순서로만 표시한다', { skip }, async t => {
    const page = await openPage(t);
    const result = await page.evaluate(async () => {
        const { registerReading } = await import('/presentation/reading.js');
        const hooks = {};
        const messages = new Map();
        for (let i = 1; i <= 40; i++) messages.set(String(i), { timestamp: i, isAuthor: true });
        messages.contents = [...messages.values()];
        window.game = { messages };
        const stop = registerReading((name, handler) => { hooks[name] = handler; });
        function row(id) {
            const element = document.createElement('div');
            element.dataset.messageId = String(id);
            element.style.height = '40px';
            return element;
        }
        function mount() {
            const element = document.createElement('div');
            element.innerHTML = '<div class="chat-scroll" style="height:150px;overflow:auto"><div class="chat-log"></div></div>';
            document.body.append(element);
            const scroller = element.firstElementChild;
            const log = scroller.firstElementChild;
            for (let i = 10; i < 35; i++) log.append(row(i));
            scroller.scrollTop = scroller.scrollHeight;
            const app = { element, scrollBottom: async () => { scroller.scrollTop = scroller.scrollHeight; } };
            hooks.renderChatLog(app);
            hooks.renderChatLog(app);
            return { scroller, log, app };
        }
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const main = mount(), pop = mount();
        await frame();
        main.scroller.scrollTop = 243;
        await frame();
        main.log.append(row(35));
        pop.log.append(row(35));
        await main.app.scrollBottom();
        await frame();
        main.log.append(row(6));
        await frame();
        const tail = main.log.lastElementChild.dataset.messageId;
        main.log.prepend(...[6, 7, 8, 9].map(row));
        pop.log.lastElementChild.style.height = '200px';
        await frame();
        const top = main.scroller.scrollTop;
        const gap = pop.scroller.scrollHeight - pop.scroller.scrollTop - pop.scroller.clientHeight;
        hooks.closeChatLog(pop.app);
        pop.log.append(row(4));
        await frame();
        stop();
        return { top, gap, tail, ids: Array.from(main.log.children, item => Number(item.dataset.messageId)),
            detached: pop.log.lastElementChild.dataset.messageId };
    });
    assert.equal(result.tail, '35');
    assert.equal(result.top, 243 + 4 * 40);
    assert.equal(result.gap, 0);
    assert.deepEqual(result.ids, Array.from({ length: 30 }, (_, i) => i + 6));
    assert.equal(result.detached, '4');
});

async function openMessageEditor(page, generation, html, fields = {}) {
    const template = readFileSync(new URL('../../templates/v4/editor.hbs', import.meta.url), 'utf8');
    await page.addStyleTag({ content: readFileSync(new URL('../../styles/v4/text.css', import.meta.url), 'utf8') });
    await page.evaluate(async ({ generation, html, template, fields }) => {
        const user = { name: 'GM', isGM: true };
        const entries = [];
        const actors = new Map(Array.from({ length: 100 }, (_, i) => [
            'actor' + i, { id: 'actor' + i, name: i < 2 ? '레일론' : '사람 ' + i, folder: { name: '폴더 ' + i } }
        ]));
        const message = {
            id: 'message', author: user, content: html, style: 2,
            speaker: { actor: 'actor1', alias: '레일론', token: 'token', scene: 'scene' },
            ...fields,
            update: async patch => { window.changes.push(patch); return true; }
        };
        window.changes = [];
        window.warnings = [];
        window.ui = { notifications: { warn: key => warnings.push(key) } };
        window.game = {
            user, release: { generation }, actors, scenes: new Map(), messages: new Map([[message.id, message]]),
            i18n: { localize: key => key }, settings: { get: () => false }
        };
        window.CONST = { CHAT_MESSAGE_STYLES: { OTHER: 0, OOC: 1, IC: 2, EMOTE: 3 } };
        window.DOMPurify = { sanitize: html => html };
        class Application extends EventTarget {
            constructor({ id }) {
                super();
                this.id = id;
                this.element = document.body.appendChild(document.createElement('div'));
                this.element.className = 'ccs4-editor application';
                this.element.style.cssText = 'width:760px;height:490px';
                this.element.addEventListener('click', event => {
                    const button = event.target.closest('[data-action]');
                    if (button) this.constructor.DEFAULT_OPTIONS.actions[button.dataset.action].call(this);
                });
                window.editor = this;
            }
            _preSyncPartState() {}
            _attachPartListeners() {}
            _onRender() {}
            async render() {
                const context = await this._prepareContext();
                const container = document.createElement('div');
                container.innerHTML = template.replace(/{{(.*?)}}/g, (_, key) => context[key] ?? '');
                const part = container.firstElementChild;
                const previous = this.element.firstElementChild;
                if (previous) this._preSyncPartState('main', part, previous, {});
                this.element.replaceChildren(part);
                this._attachPartListeners('main', part, {});
                this._onRender(context, {});
            }
            close() {
                this.dispatchEvent(new Event('close'));
                this.element.remove();
            }
        }
        window.foundry = { applications: { api: {
            ApplicationV2: Application, HandlebarsApplicationMixin: base => base
        } } };
        const { createSession } = await import('/session.js');
        const { registerEditor } = await import('/ui/editor.js');
        const session = window.session = createSession(id => actors.get(id));
        session.replaceActors([...actors.values()]);
        registerEditor((_, callback) => callback(null, entries), session);
        const row = document.createElement('li');
        row.dataset.messageId = message.id;
        const entry = entries[0];
        window.canEdit = () => generation === 13 ? entry.condition([row]) : entry.visible(row);
        if (!canEdit()) return;
        if (generation === 13) await entry.callback([row]);
        else await entry.onClick(null, row);
    }, { generation, html, template, fields });
}

test('V14 일반 귓속말은 작성자와 GM만 편집하고 본문만 저장한다', { skip }, async t => {
    const page = await openPage(t);
    await openMessageEditor(page, 14, '귓속말', { style: 0, type: 'base', whisper: ['u1', 'u2'], speaker: {} });
    const visible = await page.evaluate(() => {
        const message = game.messages.get('message');
        const gm = canEdit();
        game.user.isGM = false;
        const recipient = canEdit();
        message.isAuthor = true;
        const author = canEdit();
        const excluded = [{ whisper: [] }, { type: 'attack' }, { flags: { core: { external: true } } },
            { isContentVisible: false }, { rolls: [{}] }, { content: '<button>카드</button>' }];
        const cards = excluded.map(patch => {
            game.messages.set(message.id, { ...message, ...patch });
            return canEdit();
        });
        game.messages.set(message.id, message);
        return { gm, recipient, author, cards };
    });
    assert.deepEqual(visible, { gm: true, recipient: false, author: true, cards: Array(6).fill(false) });
    await page.locator('.ccs4-edit-text').fill('수정한 귓속말');
    await page.locator('[data-action=save]').click();
    assert.deepEqual(await page.evaluate(() => changes), [{ content: '수정한 귓속말' }]);
});

test('OOC는 본문 수정 시 유지하고 직접 캐릭터를 고를 때만 IC로 바꾼다', { skip }, async t => {
    const page = await openPage(t);
    const fields = { style: 1, speaker: {} };
    await openMessageEditor(page, 14, '사용자', fields);
    await page.locator('.ccs4-edit-text').fill('수정');
    await page.locator('[data-action=save]').click();
    assert.deepEqual(await page.evaluate(() => changes), [{ content: '수정' }]);
    await openMessageEditor(page, 14, '사용자', { style: 1, speaker: { actor: 'actor2', alias: '사람 2' } });
    assert.equal(await page.locator('[data-actor=default] button').getAttribute('aria-pressed'), 'true');
    await page.locator('[data-actor=actor2] button').click();
    await page.locator('[data-action=save]').click();
    assert.deepEqual(await page.evaluate(() => changes), [
        { style: 2, speaker: { actor: 'actor2', token: null, scene: null, alias: '사람 2' } }
    ]);
});

test('일반 편집과 HTML 편집에서 글자 서식을 보존하고 위치와 외부 배경은 제거한다', { skip }, async t => {
    const page = await openPage(t);
    const html = '<p style="text-align: center; position: fixed"><span style="color: #ffaa00;'
        + 'font-weight: bold; font-family: Arial; font-size: 12pt; text-decoration: underline;'
        + 'background-image: url(x); font-style: var(--unknown)">원문</span></p>';
    for (const source of [false, true]) {
        await openMessageEditor(page, 13, html, { style: 0, whisper: ['gm'] });
        if (source) {
            await page.locator('.ccs4-edit-mode').click();
            await page.locator('.ccs4-edit-source').fill(html.replace('원문', '수정'));
        } else {
            await page.locator('.ccs4-edit-text span').evaluate(node => {
                node.textContent = '수정';
                node.dispatchEvent(new Event('input', { bubbles: true }));
            });
        }
        await page.locator('[data-action=save]').click();
        const [patch] = await page.evaluate(() => changes);
        assert.match(patch.content, /text-align: center/);
        assert.match(patch.content, /color: rgb\(255, 170, 0\)/);
        assert.match(patch.content, /font-weight: bold/);
        assert.match(patch.content, /font-family: Arial/);
        assert.match(patch.content, /font-size: 12pt/);
        assert.match(patch.content, /underline/);
        assert.match(patch.content, /수정/);
        assert.doesNotMatch(patch.content, /position|background-image|var\(/);
    }
});

test('HTML 필터가 없으면 서식을 잃을 수 있는 저장을 보류하고 초안을 남긴다', { skip }, async t => {
    const page = await openPage(t);
    await openMessageEditor(page, 14, '<p>원문</p>');
    await page.locator('.ccs4-edit-mode').click();
    await page.evaluate(() => { delete window.DOMPurify; });
    await page.locator('.ccs4-edit-source').fill('<p>수정</p>');
    await page.locator('[data-action=save]').click();
    assert.deepEqual(await page.evaluate(() => [changes, warnings]), [[], ['CHATSELECTOR.V4.MissingSanitizer']]);
    assert.equal(await page.locator('.ccs4-edit-source').inputValue(), '<p>수정</p>');
});

for (const [name, generation, engine, path] of [['Chromium', 14, chromium, executablePath], ['Firefox', 13, firefox, firefoxPath]]) {
    test(name + '에서 V' + generation + ' 편집기의 원문, 선택, 커서와 두 스크롤을 보존한다', {
        skip: engine && path ? false : '로컬 Playwright 및 ' + name + ' 필요'
    }, async t => {
        const page = await openPage(t, engine, path);
        const html = '<p>어떰?</p>\n' + '<p><strong>원문</strong> 줄</p>'.repeat(60);
        await openMessageEditor(page, generation, html);
        const text = page.locator('.ccs4-edit-text');
        const source = page.locator('.ccs4-edit-source');
        const toggle = page.locator('.ccs4-edit-mode');
        const list = page.locator('.ccs4-edit-list');
        const search = page.locator('input[name=search]');
        assert.equal(await text.locator('p').first().textContent(), '어떰?');
        assert.equal(await list.locator('[aria-pressed=true] small').innerText(), '폴더 1');
        assert.equal(await list.locator('button').count(), 32);
        await list.evaluate(el => { el.scrollTop = 530; });
        await text.evaluate(el => {
            const node = el.querySelectorAll('strong')[8].firstChild;
            document.getSelection().setBaseAndExtent(node, 0, node, 2);
            el.scrollTop = 220;
        });
        await toggle.click();
        assert.equal(await source.inputValue(), html);
        const sourcePos = await source.evaluate(el => {
            el.setSelectionRange(210, 217);
            el.scrollTop = 105;
            return [el.selectionStart, el.selectionEnd, el.scrollTop];
        });
        await toggle.click();
        await page.evaluate(() => editor.render());
        assert.deepEqual(await text.evaluate(el => [el.scrollTop, document.getSelection().toString()]), [220, '원문']);
        await toggle.click();
        assert.deepEqual(await source.evaluate(el => [el.selectionStart, el.selectionEnd, el.scrollTop]), sourcePos);
        await search.fill('ㄹㅇㄹ');
        assert.equal(await list.locator('button').count(), 2);
        await page.evaluate(() => editor.render());
        assert.equal(await search.evaluate(el => el === document.activeElement), true);
        await search.press('ArrowDown');
        await search.press('Enter');
        assert.equal(await list.locator('[aria-pressed=true] small').innerText(), '폴더 0');
        await search.fill('');
        assert.equal(await list.evaluate(el => el.scrollTop), 530);
        await source.press('Control+Enter');
        assert.deepEqual(await page.evaluate(() => changes), [
            { speaker: { actor: 'actor0', token: null, scene: null, alias: '레일론' } }
        ]);
        assert.equal(await page.evaluate(() => session.selection.actorId), null);
    });
}

test('메시지 편집은 두 화면의 수정을 공유하고 원래 발화자 복귀, 빈 본문과 충돌을 처리한다', { skip }, async t => {
    const page = await openPage(t);
    await openMessageEditor(page, 14, '<p>원문</p>');
    const text = page.locator('.ccs4-edit-text');
    const source = page.locator('.ccs4-edit-source');
    const toggle = page.locator('.ccs4-edit-mode');
    const save = page.locator('[data-action=save]');
    await page.locator('[data-actor=default] button').click();
    await page.locator('[data-actor=actor1] button').click();
    await text.fill('수정 중');
    await toggle.click();
    assert.match(await source.inputValue(), /수정 중/);
    await source.fill('<p><br></p>');
    await save.click();
    assert.deepEqual(await page.evaluate(() => warnings), ['CHATSELECTOR.V4.EmptyMessage']);
    await source.fill('<p><strong>수정 완료</strong></p>');
    await toggle.click();
    assert.equal(await text.locator('strong').innerText(), '수정 완료');
    await page.evaluate(() => { game.messages.get('message').content = '다른 수정'; });
    await save.click();
    assert.equal(await page.evaluate(() => warnings.at(-1)), 'CHATSELECTOR.V4.Conflict');
    assert.deepEqual(await page.evaluate(() => changes), []);
    await page.evaluate(() => { game.messages.get('message').content = '<p>원문</p>'; });
    await save.click();
    assert.deepEqual(await page.evaluate(() => changes), [{ content: '<p><strong>수정 완료</strong></p>' }]);
});
