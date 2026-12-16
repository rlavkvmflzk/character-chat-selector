import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { settings } from '../../scripts/v4/settings/model.js';

const file = path => new URL('../../' + path, import.meta.url);
const json = path => JSON.parse(readFileSync(file(path), 'utf8'));
const manifest = json('module.json');
const previous = json('tests/v4/fixtures/module-3.5.1.json');

test('새 진입점만 실행하고 기존 모듈 ID, 언어, 외부 파서 순서를 유지한다', () => {
    assert.deepEqual(manifest.esmodules, ['scripts/v4/main.js']);
    assert.equal(manifest.id, previous.id);
    assert.deepEqual(manifest.scripts, previous.scripts);
    assert.deepEqual(manifest.languages, previous.languages);
    assert.deepEqual(new Set(manifest.styles), new Set(['picker', 'presentation', 'settings', 'text']
        .map(name => 'styles/v4/' + name + '.css')));
    for (const path of [...manifest.esmodules, ...manifest.styles, 'templates/v4/settings.hbs', 'templates/v4/editor.hbs']) {
        assert.ok(existsSync(file(path)), path);
    }
});

function keys(object, prefix) {
    return Object.entries(object).flatMap(([key, value]) => typeof value === 'string'
        ? [prefix + key] : keys(value, prefix + key + '.'));
}

test('번역 네 개 모두 설정과 선택기 문구 및 서식 인수를 제공한다', () => {
    const reference = json('languages/en.json');
    const labels = settings.filter(field => !field.inactive).flatMap(field => [field.label, field.hint]).filter(Boolean);
    const common = ['Default', 'Edit', 'Save', 'Cancel', 'ConfigureHotkeys', 'Warnings.NoMatch',
        'Warnings.HotkeyInUse', 'Info.CharacterChanged'].map(key => 'CHATSELECTOR.' + key);
    const required = [...keys(reference.CHATSELECTOR.V4, 'CHATSELECTOR.V4.'), ...labels, ...common];
    for (const { path } of manifest.languages) {
        const translations = json(path);
        for (const name of required) {
            const read = root => name.split('.').reduce((value, field) => value?.[field], root);
            assert.ok(read(translations)?.trim(), path + ' ' + name);
            const args = root => (read(root).match(/\{\w+\}/g) ?? []).sort();
            assert.deepEqual(args(translations), args(reference), path + ' ' + name);
        }
    }
});
