import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, executablePath, skip } from './browser.mjs';
import test from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const settings = JSON.parse(read('./fixtures/settings-3.5.1.json'));

async function openPresentation(t) {
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    await page.route('**/*', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' });
        if (!/^\/[a-z]+\.js$/.test(path)) return route.abort();
        return route.fulfill({ contentType: 'text/javascript', body: read('../../scripts/v4/presentation' + path) });
    });
    await page.goto('http://localhost/');
    await page.addStyleTag({ content: read('../../styles/v4/presentation.css') });
    return page;
}

test('카드 재렌더와 팝아웃, 설정 변경 및 종료 후 원래 링크와 읽던 위치가 유지된다', { skip }, async t => {
    const page = await openPresentation(t);
    await page.addStyleTag({ content: `
        .chat-scroll { overflow: auto; height: 220px; width: 340px }
        .chat-message { padding: 6px }
        .message-header, .message-sender { display: flex; margin: 0 }
        .with-image { display: grid; grid-template-areas: "img name details" "img user details" }
        img { width: 36px; height: 36px }
    ` });
    await page.evaluate(async values => {
        const { createPresentation } = await import('/index.js');
        const config = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.default]));
        Object.assign(config, { useGlowEffect: true, useHpTint: true });
        const hooks = new Map();
        const calls = { sheet: 0, action: 0, original: 0 };
        const actor = {
            id: 'alice', img: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
            prototypeToken: { actorLink: true }, system: { attributes: { hp: { value: 5, max: 10 } } },
            testUserPermission: () => true, sheet: { render() { calls.sheet++; } }
        };
        const message = {
            id: '1', speaker: { actor: actor.id }, alias: 'Alice', visible: true,
            author: { id: 'user', getFlag() {} }
        };
        window.Hooks = {
            on(name, fn) { hooks.set(name, fn); return name; },
            off(name) { hooks.delete(name); }
        };
        window.game = {
            messages: new Map([[message.id, message]]), actors: new Map([[actor.id, actor]]),
            settings: { get: (_, key) => config[key] }, system: { id: 'dnd5e', version: '6.0' }
        };
        const presentation = createPresentation();
        const render = hooks.get('dnd5e.renderChatMessage');
        function makeCard() {
            const card = document.createElement('article');
            card.dataset.messageId = '1';
            card.className = 'chat-message';
            card.innerHTML = '<header class="message-header"><h4 class="message-sender"><a class="avatar"><img></a>Alice</h4></header><button>Apply</button>';
            card.querySelector('button').addEventListener('click', () => calls.action++);
            card.querySelector('a').addEventListener('click', () => calls.original++);
            hooks.get('renderChatMessageHTML')(message, card);
            render(message, card);
            render(message, card);
            return card;
        }
        function chat() {
            const box = document.createElement('div');
            box.className = 'chat-scroll';
            box.innerHTML = '<div class="chat-log"></div>';
            document.body.append(box);
            for (let i = 0; i < 40; i++) box.firstChild.append(makeCard());
            return box;
        }
        const main = chat(), popout = chat();
        main.scrollTop = 1088;
        popout.scrollTop = popout.scrollHeight;
        window.fixture = { hooks, config, presentation, calls, main, popout, actor, message };
    }, settings);
    await page.waitForSelector('.ccs-energized');
    await page.waitForFunction(() => document.querySelector('.ccs-face').style.backgroundImage.includes('data:image'));
    assert.equal(await page.locator('ccs-chat-portrait img').count(), 0);
    const initial = await page.evaluate(() => {
        const { main, popout, config, presentation, calls, actor, hooks } = window.fixture;
        const rows = [...main.firstChild.children];
        const row = rows.find(row => row.getBoundingClientRect().bottom > main.getBoundingClientRect().top);
        const portrait = row.querySelector('ccs-chat-portrait');
        portrait.click();
        row.querySelector('button').click();
        actor.system.attributes.hp.value = 2;
        hooks.get('updateActor')(actor, { system: {} });
        const damage = portrait.style.getPropertyValue('--ccs-damage');
        const amount = main.querySelectorAll('.ccs-energized').length;
        const offset = row.getBoundingClientRect().top;
        const hidden = getComputedStyle(row.querySelector('a > img')).display;
        config.portraitSize = 66;
        presentation.refresh();
        return {
            amount, hidden, damage, calls, count: main.querySelectorAll('ccs-chat-portrait').length,
            moved: row.getBoundingClientRect().top - offset,
            bottom: popout.scrollHeight - popout.scrollTop - popout.clientHeight
        };
    });
    assert.deepEqual(initial.calls, { sheet: 1, action: 1, original: 0 });
    assert.equal(initial.damage, '80%');
    assert.equal(initial.count, 40);
    assert.equal(initial.hidden, 'none');
    assert.ok(initial.amount > 0 && initial.amount < 15);
    assert.ok(Math.abs(initial.moved) <= 1, JSON.stringify(initial));
    assert.ok(initial.bottom <= 1);

    const result = await page.evaluate(() => {
        const { config, presentation, calls, main, popout, hooks } = window.fixture;
        popout.remove();
        config.showPortrait = false;
        presentation.refresh();
        const original = main.querySelector('a > img');
        original.click();
        const restored = getComputedStyle(original).display !== 'none';
        config.showPortrait = true;
        presentation.refresh();
        presentation.destroy();
        return {
            restored, calls, hooks: hooks.size,
            remaining: document.querySelectorAll('ccs-chat-portrait, [data-ccs-system]').length
        };
    });
    assert.equal(result.restored, true);
    assert.equal(result.calls.original, 1);
    assert.equal(result.hooks, 0);
    assert.equal(result.remaining, 0);

    const gridResult = await page.evaluate(async () => {
        const { createPresentation } = await import('/index.js');
        const { hooks, message, config } = window.fixture;
        game.system.id = 'pf2e';
        config.useGlowEffect = config.useHpTint = false;
        const presentation = createPresentation();
        const render = hooks.get('renderChatMessageHTML');
        const grid = document.createElement('article');
        grid.innerHTML = '<header class="message-header"><h4 class="message-sender">Alice</h4></header>';
        render(message, grid);
        const header = grid.querySelector('header');
        header.classList.add('with-image');
        const native = document.createElement('div');
        native.className = 'portrait token';
        header.prepend(native);
        document.body.append(grid);
        const layout = [getComputedStyle(header).display, getComputedStyle(native).display];
        render({ ...message, isContentVisible: false }, grid);
        const hidden = !grid.querySelector('ccs-chat-portrait');
        const restored = getComputedStyle(native).display !== 'none';
        presentation.destroy();
        return { layout, hidden, restored };
    });
    assert.deepEqual(gridResult, { layout: ['grid', 'none'], hidden: true, restored: true });
    await page.evaluate(async () => {
        const { previewPortrait } = await import('/index.js');
        const preview = document.createElement('div');
        preview.id = 'missing';
        document.body.append(preview);
        previewPortrait(preview, window.fixture.config, { avatar: '/missing.webp' });
    });
    await page.waitForFunction(() => document.querySelector('#missing .ccs-face')
        .style.backgroundImage.includes('icons/svg/mystery-man.svg'));
});

test('일반 대사만 첫 문단과 마지막 문단의 바깥 여백을 없애고 초상화 아래 간격을 맞춘다', { skip }, async t => {
    const page = await openPresentation(t);
    await page.addStyleTag({ content: `
        .message-sender { display: flex; align-items: start; margin: 0 }
        .avatar { display: grid }
        .message-header { margin-bottom: 6px }
        .message-content { overflow: hidden; padding: 2px 0; line-height: 16px }
        p { margin: 8px 0 }
    ` });
    const result = await page.evaluate(async values => {
        const { createPresentation } = await import('/index.js');
        const config = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.default]));
        const hooks = new Map();
        window.Hooks = { on: (name, fn) => hooks.set(name, fn), off: name => hooks.delete(name) };
        window.game = { system: { id: 'dnd5e' }, settings: { get: (_, key) => config[key] } };
        const presentation = createPresentation();
        const render = hooks.get('dnd5e.renderChatMessage');
        const message = { type: 'base', speaker: {}, visible: true };
        function sample(html, nameHeight, extra = {}) {
            const card = document.createElement('article');
            card.className = 'chat-message message ic';
            card.innerHTML = '<header class="message-header"><h4 class="message-sender"><a class="avatar"></a>'
                + '<span style="height:' + nameHeight + 'px">Alice</span></h4></header>'
                + '<div class="message-content">' + html + '</div>';
            const body = card.lastElementChild;
            document.body.append(card);
            render(message, card);
            render({ ...message, ...extra }, card);
            const first = body.firstElementChild;
            const gap = (first?.getBoundingClientRect().top ?? body.getBoundingClientRect().top + 2)
                - card.querySelector('ccs-chat-portrait').getBoundingClientRect().bottom;
            return { gap, height: body.offsetHeight, unchanged: body.innerHTML === html,
                margins: [...body.querySelectorAll('p')].map(p => [getComputedStyle(p).marginTop, getComputedStyle(p).marginBottom]) };
        }
        const data = {
            text: sample('안녕', 39),
            single: sample('  <p>안녕</p>  ', 37),
            multi: sample('<p>첫째</p><p><strong>둘째</strong></p>', 32),
            roll: sample('<p>결과</p>', 39, { isRoll: true }),
            item: sample('<p>아이템</p>', 39, { type: 'item' }),
            action: sample('<p>설명</p><button>적용</button>', 39),
            nested: sample('<div class="chat-card"><p>본문</p></div>', 39)
        };
        presentation.destroy();
        return data;
    }, settings);
    assert.equal(result.text.gap, 8);
    assert.equal(result.single.gap, result.text.gap);
    assert.equal(result.single.height, result.text.height);
    assert.equal(result.multi.gap, result.text.gap);
    assert.equal(result.multi.height, 44);
    assert.deepEqual(result.multi.margins, [['0px', '8px'], ['8px', '0px']]);
    for (const sample of [result.roll, result.item, result.action, result.nested]) {
        assert.deepEqual(sample.margins, [['8px', '8px']]);
    }
    for (const sample of Object.values(result)) assert.ok(sample.unchanged);
});

test('투명한 초상화 안쪽에는 채팅 배경만 보이고 사용자 색과 에너지 효과는 테두리에 남는다', { skip }, async t => {
    const page = await openPresentation(t);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addStyleTag({ content: 'body { margin: 0; background: #262830 } #samples { display: flex; gap: 12px; padding: 10px }' });
    const points = await page.evaluate(async values => {
        const { previewPortrait } = await import('/index.js');
        const config = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.default]));
        const user = { color: '#1358fa', avatar: 'data:image/svg+xml,' + encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><circle cx="18" cy="18" r="5" fill="#efad49"/></svg>') };
        const samples = document.createElement('div');
        samples.id = 'samples';
        document.body.append(samples);
        const points = [];
        for (const portraitBorder of ['default', 'square', 'circle', 'minimalist', 'cyber', 'none']) {
            for (const mode of ['solid', 'gradient', 'glow']) {
                const container = document.createElement('div');
                samples.append(container);
                previewPortrait(container, { ...config, portraitBorder, useGlowEffect: mode === 'glow',
                    useSecondaryColor: mode === 'gradient', secondaryColor: '#20d3d3' }, user);
                const { x, y } = container.firstElementChild.getBoundingClientRect();
                points.push({ x, y, portraitBorder, mode });
            }
        }
        return points;
    }, settings);
    await page.waitForFunction(() => [...document.querySelectorAll('.ccs-face')].every(face => face.style.backgroundImage));
    const image = await page.screenshot();
    const pixels = await page.evaluate(async ({ png, points }) => {
        const bitmap = new Image();
        bitmap.src = 'data:image/png;base64,' + png;
        await bitmap.decode();
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        const color = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
        return points.map(({ x, y, portraitBorder }) => ({
            center: color(x + 18, y + 18), transparent: color(x + 8, y + 18),
            // 원의 외곽 픽셀은 배경과 섞일 수 있어 2px 테두리 안쪽을 검사한다.
            border: color(x + (portraitBorder === 'circle' ? 1 : 0), y + 18)
        }));
    }, { png: image.toString('base64'), points });
    for (const [i, pixel] of pixels.entries()) {
        const { portraitBorder, mode } = points[i];
        const label = portraitBorder + ' ' + mode;
        assert.deepEqual(pixel.center, [239, 173, 73], label);
        assert.deepEqual(pixel.transparent, [38, 40, 48], label);
        if (portraitBorder === 'none' && mode !== 'glow') assert.deepEqual(pixel.border, [38, 40, 48], label);
        else if (mode === 'solid') assert.deepEqual(pixel.border, [19, 88, 250], label);
        else assert.notDeepEqual(pixel.border, [38, 40, 48], label);
    }
});
