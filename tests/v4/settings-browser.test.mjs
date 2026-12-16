import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { chromium, executablePath } from './browser.mjs';
const require = createRequire(import.meta.url);
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const app = 'C:/Program Files/Foundry Virtual Tabletop/resources/app';
let handlebars;
try {
    handlebars = require.resolve('handlebars/dist/handlebars.min.js', { paths: [process.cwd(), app] });
} catch {}

test('설정 탭 전환과 PART 교체 및 저장 후 값과 개별 스크롤 위치를 유지한다', {
    skip: chromium && executablePath && handlebars ? false : '로컬 Playwright, Chromium, Handlebars 필요'
}, async t => {
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body class="theme-dark"></body>' });
        if (!/^\/(settings|presentation)\/[a-z-]+\.js$/.test(path)) return route.abort();
        return route.fulfill({ contentType: 'text/javascript', body: read('../../scripts/v4' + path) });
    });
    await page.goto('http://localhost/');
    await page.addScriptTag({ path: handlebars });
    const foundryStyle = app + '/public/css/foundry2.css';
    if (existsSync(foundryStyle)) await page.addStyleTag({ path: foundryStyle });
    await page.addStyleTag({ content: read('../../styles/v4/settings.css') + read('../../styles/v4/presentation.css') });
    await page.addStyleTag({ content: `
        body { width:100vw; height:100vh; margin:0; }
        .application.ccs4-settings { top:10px; left:10px; display:flex; width:850px; height:435px; }
        .application.ccs4-settings .window-content { display:flex; flex-direction:column; flex:1; min-height:0; }
        .ccs4-setting { min-height:48px }
    ` });
    const locales = {};
    for (const lang of ['ko', 'en', 'ja', 'pt-BR']) locales[lang] = JSON.parse(read('../../languages/' + lang + '.json'));
    const template = read('../../templates/v4/settings.hbs');
    await page.evaluate(async ({ locales, template }) => {
        const source = Handlebars.compile(template);
        const values = {}, schema = {};
        window.received = [];
        window.untranslated = [];
        window.lang = 'ko';
        function translate(key) {
            const value = key.split('.').reduce((obj, part) => obj?.[part], locales[window.lang]);
            if (typeof value !== 'string') untranslated.push(key);
            return value ?? key;
        }
        Handlebars.registerHelper('localize', translate);
        window.game = {
            i18n: { localize: translate },
            user: {
                isGM: true, color: '#b74332', name: 'Alex',
                getFlag() {}, async setFlag() {}, async unsetFlag() {}
            },
            system: { id: 'dnd5e' },
            settings: {
                registerMenu() {},
                register(_, key, spec) { values[key] = spec.default; schema[key] = spec; },
                get(_, key) { return values[key]; },
                async set(_, key, value) { values[key] = value; schema[key].onChange(); }
            }
        };
        window.ui = { notifications: { info() {}, warn() {}, error: message => { throw new Error(message); } } };
        class FakeApplication {
            constructor() {
                this.rendered = true;
                this.element = document.createElement('article');
                this.element.className = 'application ccs4-settings';
                this.element.innerHTML = '<section class="window-content"></section>';
                document.body.append(this.element);
                this.element.addEventListener('click', event => {
                    const button = event.target.closest('[data-action]');
                    if (button) this.constructor.DEFAULT_OPTIONS.actions[button.dataset.action].call(this, event, button);
                });
            }
            _attachPartListeners() {}
            _preSyncPartState() {}
            _onRender() {}
            _onClose() {}
            close() { this._onClose({}); }
            async render() {
                const context = await this._prepareContext();
                const prior = this.element.querySelector('[data-ccs-settings]');
                if (prior) this._preSyncPartState('main', null, prior, {});
                this.element.firstElementChild.innerHTML = source(context);
                this._attachPartListeners('main', this.element.firstElementChild.firstElementChild, {});
                this._onRender(context, {});
            }
        }
        const DialogV2 = { confirm: async () => window.confirmReset === true };
        window.foundry = { applications: { api: { ApplicationV2: FakeApplication, HandlebarsApplicationMixin: Base => Base, DialogV2 } } };
        const { registerSettings, SelectorSettings } = await import('/settings/index.js');
        registerSettings(keys => received.push(keys), () => {});
        window.app = new SelectorSettings();
        for (const lang of ['en', 'ja', 'pt-BR', 'ko']) {
            window.lang = lang;
            game.system.id = lang === 'ja' ? 'wfrp4e' : 'dnd5e';
            await app.render();
        }
    }, { locales, template });
    assert.deepEqual(await page.evaluate(() => untranslated), []);
    const speaker = page.locator('[data-scroll=Speaker]');
    const portrait = page.locator('[data-scroll=Portrait]');
    const scroll = locator => locator.evaluate(el => el.scrollTop);
    await speaker.evaluate(el => { el.scrollTop = 90; });
    const top = await scroll(speaker);
    assert.ok(top > 0);
    await page.locator('[data-panel=Portrait]').click();
    await page.locator('[name=useGlowEffect]').check();
    await portrait.evaluate(el => { el.scrollTop = 235; });
    const offset = await scroll(portrait);
    assert.equal(offset, 235);
    await page.evaluate(() => app.render());
    assert.equal(await scroll(portrait), offset);
    assert.ok(await page.locator('[name=useGlowEffect]').isChecked());
    assert.equal(await page.locator('[data-sample-portrait] .ccs-energy').count(), 1);
    await page.locator('[data-panel=Speaker]').click();
    assert.equal(await scroll(speaker), top);
    await page.locator('[data-panel=Portrait]').click();
    assert.equal(await scroll(portrait), offset);
    await page.locator('[data-action=save]').click();
    await page.waitForSelector('[data-action=save]:disabled');
    assert.equal(await scroll(portrait), offset);
    assert.deepEqual(await page.evaluate(() => received), [['useGlowEffect', 'userTheme']]);
    await page.locator('[data-action=reset]').click();
    assert.ok(await page.locator('[name=useGlowEffect]').isChecked());
    await page.evaluate(() => { window.confirmReset = true; });
    await page.locator('[data-action=reset]').click();
    await page.waitForFunction(() => !document.querySelector('[name=useGlowEffect]').checked);
    assert.equal(await scroll(portrait), offset);
    assert.deepEqual(await page.evaluate(() => received), [['useGlowEffect', 'userTheme'], ['useGlowEffect']]);
    await page.locator('[data-panel=Speaker]').click();
    const samePreview = await page.evaluate(() => {
        const sample = document.querySelector('ccs-chat-portrait');
        document.querySelector('[name=showSelector]').click();
        return sample === document.querySelector('ccs-chat-portrait');
    });
    assert.equal(samePreview, true);
    await page.locator('[data-action=cancel]').click();
    await page.evaluate(() => app.render());
    assert.ok(await page.locator('[name=showSelector]').isChecked());
    assert.equal(await page.evaluate(() => received.length), 2);
    assert.deepEqual(errors, []);
});
