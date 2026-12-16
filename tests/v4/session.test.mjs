import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../../scripts/v4/session.js';
import { createSendHandler } from '../../scripts/v4/foundry/send.js';

const a = { id: 'a', name: '앨리스', isOwner: true };
const b = { id: 'b', name: '밥', isOwner: true };

test('선택 변경 전 요청의 응답은 새 선택을 되돌리지 않는다', () => {
    const actors = new Map([[a.id, a], [b.id, b]]);
    const session = createSession(id => actors.get(id));
    let updates = 0;
    const unsubscribe = session.subscribe(() => updates++);
    session.replaceActors([...actors.values()]);
    assert.equal(session.selectActor('removed'), false);
    session.selectActor('a');
    const revision = session.revision;
    session.selectActor('a');
    assert.equal(updates, 2);
    session.selectActor('b');
    assert.equal(session.apply({ actorId: 'a', alias: '경비병' }, revision), false);
    assert.deepEqual(session.selection, { actorId: 'b', alias: null });
    session.apply({ actorId: 'b', alias: '상인' });
    actors.delete('b');
    session.replaceActors([a]);
    assert.deepEqual(session.selection, { actorId: null, alias: '상인' });
    unsubscribe();
    session.endAlias();
    assert.equal(updates, 5);
});

test('평소 키 입력과 조합 중 Enter는 편집기 HTML을 읽거나 전송하지 않는다', () => {
    const input = { tagName: 'TEXTAREA', get value() { assert.fail('불필요한 HTML 변환'); } };
    const target = { closest: () => input };
    const handle = createSendHandler({}, { onKey() {} });
    for (const event of [{ key: 'a' }, { key: 'Enter', shiftKey: true }, { key: 'Enter', isComposing: true },
        { key: 'Enter', keyCode: 229 }, { key: 'Enter', defaultPrevented: true }]) {
        assert.equal(handle({ target, ...event }, {}), undefined);
    }
});
