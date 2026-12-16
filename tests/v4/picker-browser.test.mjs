import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, executablePath, skip } from './browser.mjs';
import test from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

async function pickerPage(t) {
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/') return route.fulfill({ contentType: 'text/html', body:
            '<!doctype html><body><section class="chat-sidebar" style="position:fixed;bottom:20px;right:20px;width:320px">'
            + '<div id="chat-controls"></div><textarea id="chat-message"></textarea></section></body>'
        });
        if (!/^\/(?:[a-z]+\/)?[a-z-]+\.js$/.test(path)) return route.abort();
        return route.fulfill({ contentType: 'text/javascript', body: read('../../scripts/v4' + path) });
    });
    const locale = JSON.parse(read('../../languages/ko.json'));
    const mount = async ({ settings, locale, userId, worldId }) => {
        const { createPicker } = await import('/ui/picker.js');
        const { createSession } = await import('/session.js');
        const values = Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, value.default]));
        values.enableHotkeys = true;
        const flags = {};
        const localize = key => key.split('.').reduce((obj, part) => obj[part], locale);
        window.ui = { chat: { history: {} }, notifications: { info() {} } };
        window.game = {
            world: { id: worldId },
            settings: { get: (_, key) => values[key] },
            i18n: {
                localize,
                format: (key, data) => localize(key).replace(/\{(\w+)\}/g, (_, name) => data[name])
            },
            user: {
                id: userId,
                getFlag: (_, key) => flags[key],
                setFlag: async (_, key, value) => { flags[key] = value; }
            }
        };
        const roster = Array.from({ length: 1000 }, (_, index) => ({
            id: 'a' + index, name: 'Actor ' + String(index).padStart(4, '0')
        }));
        const session = createSession(id => roster.find(actor => actor.id === id));
        session.replaceActors(roster);
        const picker = createPicker(session);
        const input = document.querySelector('#chat-message');
        const controls = document.querySelector('#chat-controls');
        for (let i = 0; i < 100; i++) picker.attach(input, controls);
        input.addEventListener('keydown', event => picker.onKey(event, {}));
        window.fixture = { session, picker, roster, flags, values, input, controls };
    };
    async function load(userId = 'gm', worldId = 'world') {
        await page.goto('http://localhost/');
        await page.addStyleTag({ content: read('../../styles/v4/picker.css') });
        await page.evaluate(mount, { settings: JSON.parse(read('./fixtures/settings-3.5.1.json')), locale, userId, worldId });
    }
    await load();
    return { page, errors, locale, load };
}

test('액터 1,000명에서 검색, 즐겨찾기, 입력란 교체, 단축키와 자동완성이 선택과 스크롤을 지킨다', {
    skip
}, async t => {
    const { page, errors, locale } = await pickerPage(t);

    const scroll = () => page.locator('.ccs4-options').evaluate(element => element.scrollTop);
    const selected = () => page.evaluate(() => fixture.session.selection.actorId);
    const search = page.locator('.ccs4-search input');
    assert.equal(await page.locator('.ccs4-picker').count(), 1);
    await page.click('.ccs4-trigger');
    assert.equal(await search.getAttribute('placeholder'), locale.CHATSELECTOR.V4.Picker.Search);
    assert.equal(await page.locator('.ccs4-row').count(), 32);
    await page.locator('.ccs4-options').evaluate(el => { el.scrollTop = 455; });
    await page.click('[data-actor="a12"] [data-pick="favorite"]');
    assert.equal(await scroll(), 455);
    await page.evaluate(() => {
        fixture.roster.unshift({ id: 'a-new', name: 'A new contact' });
        fixture.session.replaceActors(fixture.roster);
    });
    assert.equal(await scroll(), 499);
    await page.evaluate(() => {
        fixture.roster.shift();
        fixture.session.replaceActors(fixture.roster);
    });
    assert.equal(await scroll(), 455);
    await search.fill('0999');
    assert.equal(await page.locator('.ccs4-row').count(), 1);
    await search.fill('');
    assert.equal(await scroll(), 455);
    await page.evaluate(() => {
        const { controls, picker, input } = fixture;
        const replacement = controls.cloneNode(false);
        controls.replaceWith(replacement);
        picker.attach(input, replacement);
    });
    assert.equal(await scroll(), 455);
    await page.click('[data-mode="favorites"]');
    assert.equal(await page.locator('.ccs4-row').count(), 1);
    await page.click('[data-mode="keys"]');
    await search.fill('0123');
    await page.click('.ccs4-choice');
    await page.keyboard.press('7');
    assert.equal(await page.evaluate(() => fixture.flags.hotkeyBindings.a123), '7');
    await page.click('.ccs4-search .ccs4-tool');
    await page.evaluate(() => {
        fixture.input.blur();
        fixture.values.showSelector = false;
        fixture.picker.refresh();
    });
    await page.keyboard.press('Control+7');
    assert.equal(await selected(), 'a123');
    await page.fill('#chat-message', '/c Actor');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await selected(), 'a0');
    assert.equal(await page.inputValue('#chat-message'), '');
    await page.fill('#chat-message', '!');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await page.fill('#chat-message', '/c');
    const intercepted = await page.evaluate(() => fixture.picker.onKey(new KeyboardEvent('keydown', { key: 'Enter' }), {}));
    assert.equal(intercepted, undefined);
    assert.equal(await page.inputValue('#chat-message'), '/c');
    await page.evaluate(() => {
        fixture.values.showSelector = true;
        fixture.picker.refresh();
    });
    await page.fill('#chat-message', 'draft');
    await page.click('.ccs4-trigger');
    assert.equal(await page.getAttribute('.ccs4-picker-panel', 'data-mode'), 'keys');
    await page.click('.ccs4-tabs [data-mode="all"]');
    assert.equal(await scroll(), 455);
    await search.fill('0999');
    await page.keyboard.press('Enter');
    assert.equal(await selected(), 'a999');
    assert.equal(await page.inputValue('#chat-message'), 'draft');
    await page.evaluate(() => fixture.session.apply({ actorId: 'a999', alias: '경비병' }));
    assert.equal(await page.textContent('.ccs4-trigger strong'), '경비병');
    assert.match(await page.textContent('.ccs4-return'), /Actor 0999/);
    await page.click('.ccs4-return');
    assert.equal(await page.textContent('.ccs4-trigger strong'), 'Actor 0999');
    await page.click('.ccs4-picker .ccs4-tool');
    assert.equal(await selected(), null);
    await page.evaluate(() => fixture.picker.choose(fixture.session.index.slice(2, 4), { fromMacro: true }));
    assert.equal(await page.locator('.ccs4-row').count(), 2);
    await page.locator('.ccs4-choice').first().click();
    assert.equal(await selected(), 'a2');
    assert.equal(await page.inputValue('#chat-message'), 'draft');
    await page.evaluate(() => fixture.picker.destroy());
    assert.equal(await page.locator('.ccs4-picker, .ccs4-picker-panel, .ccs4-picker-preview').count(), 0);
    assert.deepEqual(errors, []);
});

test('직접 고른 화자 탭만 월드와 사용자별로 기억하고 다시 열 때 검색어는 비운다', { skip }, async t => {
    const { page, errors, load } = await pickerPage(t);
    async function open(tab) {
        await page.click('.ccs4-trigger');
        assert.equal(await page.getAttribute('.ccs4-tabs [aria-pressed="true"]', 'data-mode'), tab);
        assert.equal(await page.inputValue('.ccs4-search input'), '');
    }
    await open('all');
    await page.click('[data-actor="a12"] [data-pick="favorite"]');
    await page.click('.ccs4-tabs [data-mode="favorites"]');
    await page.fill('.ccs4-search input', '0012');
    await page.click('.ccs4-choice');
    await open('favorites');
    assert.equal(await page.locator('.ccs4-row').count(), 1);
    await page.keyboard.press('Escape');
    await page.evaluate(() => fixture.picker.openHotkeys());
    await page.keyboard.press('Escape');
    await page.evaluate(() => fixture.picker.choose(fixture.session.index.slice(2, 4), { fromMacro: true }));
    await page.locator('.ccs4-choice').first().click();
    await open('favorites');
    assert.deepEqual(await page.evaluate(() => fixture.flags), { favoriteActors: ['a12'] });
    await load('other');
    await open('all');
    await load('gm', 'other');
    await open('all');
    await load();
    await open('favorites');
    await page.click('.ccs4-tabs [data-mode="all"]');
    await load();
    await open('all');
    await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
    });
    await load();
    await open('all');
    await page.click('.ccs4-tabs [data-mode="favorites"]');
    await page.keyboard.press('Escape');
    await open('favorites');
    assert.deepEqual(errors, []);
});
