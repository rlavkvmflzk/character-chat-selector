import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODULE_ID, registerPreferences, replaceRgb } from '../../scripts/v4/settings/model.js';

const previous = JSON.parse(readFileSync(new URL('./fixtures/settings-3.5.1.json', import.meta.url)));

function environment({ isGM = true } = {}) {
    const values = Object.fromEntries(Object.entries(previous).map(([key, field]) => [key, field.default]));
    const definitions = {};
    const writes = [], updates = [], flags = {};
    const game = {
        settings: {
            register(id, key, options) {
                assert.equal(id, MODULE_ID);
                assert.equal(options.config, false);
                definitions[key] = options;
            },
            get: (_, key) => values[key],
            async set(_, key, value) {
                writes.push(key);
                values[key] = value;
                definitions[key].onChange?.(value);
            }
        },
        system: { id: 'dnd5e' },
        user: {
            isGM,
            getFlag: (_, key) => flags[key],
            async setFlag(_, key, value) { writes.push(key); flags[key] = value; },
            async unsetFlag(_, key) { writes.push(key); delete flags[key]; }
        }
    };
    const store = registerPreferences(game, keys => updates.push(keys));
    return { game, store, values, definitions, writes, updates, flags };
}

test('3.5.1의 설정 41개를 그대로 등록하고 열기와 변경 없는 저장에서는 쓰지 않는다', async () => {
    const { definitions, writes, updates, store } = environment();
    const registration = Object.fromEntries(Object.entries(definitions)
        .map(([key, value]) => [key, { type: value.type.name, scope: value.scope, default: value.default }]));
    assert.deepEqual(registration, previous);
    const initial = store.read();
    await store.save(initial, { ...initial });
    assert.deepEqual(writes, []);
    assert.deepEqual(updates, []);
    definitions.allowPersonalThemes.onChange(false);
    assert.deepEqual(updates, [['allowPersonalThemes']]);
});

test('색상 알파와 0, false를 유지하며 테마와 변경 알림은 저장당 한 번만 갱신한다', async () => {
    const { store, values, writes, updates, flags } = environment();
    const initial = store.read();
    const draft = {
        ...initial, showSelector: false, useGlowEffect: true, glowStrength: 0, portraitBorder: 'circle',
        glowColor: replaceRgb(initial.glowColor, '#abcdef'), notificationVolume: 0
    };
    await store.save(initial, draft);
    assert.deepEqual(values, draft);
    assert.equal(updates.length, 1);
    assert.equal(writes.filter(key => key === 'userTheme').length, 1);
    assert.equal(writes.length, 7);
    assert.deepEqual(flags.userTheme, {
        portraitSize: 36, borderStyle: 'circle', useUserColor: true, borderColor: '#000000',
        useSecondary: false, secondaryColor: '#2b2a24', useGlow: true, glowColor: '#abcdef80', glowStrength: 0
    });
    assert.equal(replaceRgb('#123456', '#000000'), '#000000');
});

test('플레이어와 다른 시스템의 숨김 옵션, 비활성 최적화 값은 저장하지 않는다', async () => {
    const { store, writes, flags } = environment({ isGM: false });
    const initial = store.read();
    await store.save(initial, {
        ...initial, hpMaxPath: 'wrong', allowPersonalThemes: false, enableHotkeys: true,
        hideWfrp4ePortrait: true, enableChatOptimization: false, factoryReset: true
    });
    assert.deepEqual(writes, ['enableHotkeys']);
    assert.deepEqual(flags, {});
});

test('개인 초기화 시 GM 월드 옵션과 보관 중인 이전 설정, 다른 사용자 자료는 그대로 둔다', async () => {
    const { store, writes, values, flags } = environment();
    Object.assign(values, { showSelector: false, hpMaxPath: 'hp.max', allowPersonalThemes: false, maxChatMessages: 88 });
    Object.assign(flags, { userTheme: {}, hotkeyBindings: { a: '2' }, favoriteActors: ['b'], other: 123 });
    await store.save(store.read(), {}, { reset: true });
    assert.deepEqual(writes.sort(), ['favoriteActors', 'hotkeyBindings', 'showSelector', 'userTheme']);
    assert.deepEqual(flags, { other: 123 });
    assert.equal(values.hpMaxPath, 'hp.max');
    assert.equal(values.allowPersonalThemes, false);
    assert.equal(values.maxChatMessages, 88);
});

test('다른 GM이 편집 중에 바꾼 항목을 덮어쓰지 않는다', async () => {
    const { store, writes, values } = environment();
    const initial = store.read();
    values.hpMaxPath = 'hp.max';
    const result = await store.save(initial, { ...initial, hpMaxPath: 'hp.total', showSelector: false });
    assert.equal(result.conflict, true);
    assert.deepEqual(writes, []);
});

test('테마 저장 실패 후 다시 저장하면 성공한 설정은 다시 쓰지 않는다', async () => {
    const { game, store, writes, flags } = environment();
    const initial = store.read();
    const draft = { ...initial, portraitSize: 40 };
    const setFlag = game.user.setFlag;
    game.user.setFlag = async () => { throw new Error('offline'); };
    await assert.rejects(store.save(initial, draft), /offline/);
    game.user.setFlag = setFlag;
    await store.save(initial, draft);
    assert.deepEqual(writes, ['portraitSize', 'userTheme']);
    assert.equal(flags.userTheme.portraitSize, 40);
});
