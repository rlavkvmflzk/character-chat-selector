import test from 'node:test';
import assert from 'node:assert/strict';
import { createPickerPreferences, hotkeyActor } from '../../scripts/v4/ui/picker-preferences.js';

const actors = [{ id: 'alice' }, { id: 'bob' }];
const keyboard = { key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true };

test('보조키 조합, 한글 입력기 및 편집 영역을 구분한다', () => {
    const find = changes => hotkeyActor({ ...keyboard, ...changes }, 'Control+Shift', { alice: '1' }, actors);
    assert.equal(find({}), actors[0]);
    for (const changes of [
        { altKey: true }, { metaKey: true }, { ctrlKey: false }, { shiftKey: false },
        { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true },
        { target: { isContentEditable: true } }, { target: { closest: () => ({}) } }
    ]) assert.equal(find(changes), undefined);
    assert.equal(hotkeyActor({ ctrlKey: true, key: 'ㅁ', code: 'KeyA' }, 'Control', { alice: 'A' }, actors), actors[0]);
    assert.equal(hotkeyActor(keyboard, 'Control+Shift', { gone: '1' }, actors), undefined);
});

function mergingUser() {
    const flags = { hotkeyBindings: { alice: '1', other: 'X' }, favoriteActors: ['alice'] };
    return {
        getFlag: (_, key) => flags[key],
        async setFlag(_, key, patch) {
            await Promise.resolve();
            if (Array.isArray(patch)) {
                flags[key] = patch;
                return;
            }
            for (const [id, value] of Object.entries(patch)) {
                if (id.startsWith('-=')) delete flags[key][id.slice(2)];
                else if (value instanceof ForcedDeletion) delete flags[key][id];
                else flags[key][id] = value;
            }
        }
    };
}

class ForcedDeletion {}

for (const generation of [13, 14]) {
    test('V' + generation + ' 키를 지우고 곧바로 다른 액터에게 배정해도 다른 키가 보존된다', async t => {
        if (generation === 14) {
            globalThis.foundry = { data: { operators: { ForcedDeletion } } };
            t.after(() => { delete globalThis.foundry; });
        }
        const prefs = createPickerPreferences(mergingUser());
        assert.equal(await prefs.setKey('bob', '1', actors), actors[0]);
        await Promise.all([prefs.setKey('alice', null, actors), prefs.setKey('bob', '1', actors)]);
        assert.deepEqual(prefs.bindings(), { bob: '1', other: 'X' });
        await Promise.all([prefs.toggleFavorite('alice'), prefs.toggleFavorite('bob')]);
        assert.deepEqual([...prefs.favorites()], ['bob']);
    });
}

test('삭제가 반영되지 않으면 실패로 알리고 다음 저장은 정상 처리한다', async () => {
    const user = mergingUser();
    const prefs = createPickerPreferences(user);
    const write = user.setFlag;
    user.setFlag = async () => {};
    await assert.rejects(prefs.setKey('alice', null, actors), /hotkeyBindings/);
    user.setFlag = write;
    await prefs.setKey('alice', '3', actors);
    assert.equal(prefs.bindings().alice, '3');
});
