import test from 'node:test';
import assert from 'node:assert/strict';
import { createInputBinding } from '../../scripts/v4/ui/input-binding.js';

test('같은 입력란 이동, 입력란 교체, 창 닫기 뒤에 이벤트와 정리 함수가 중복되지 않는다', () => {
    const windowTarget = new EventTarget();
    const controls = new EventTarget();
    let attached = 0, disposed = 0, calls = 0;
    const binding = createInputBinding((input, bar, signal) => {
        attached++;
        for (const target of [input, bar, windowTarget]) {
            target.addEventListener('change', () => calls++, { signal });
        }
        return () => disposed++;
    });
    const first = new EventTarget();
    for (let i = 0; i < 100; i++) binding.attach(first, controls);
    assert.equal(attached, 1);
    const last = new EventTarget();
    binding.attach(last, controls);
    assert.equal(disposed, 1);
    for (const target of [first, last, controls, windowTarget]) target.dispatchEvent(new Event('change'));
    assert.equal(calls, 3);
    binding.detach();
    binding.detach();
    assert.equal(disposed, 2);
    for (const target of [last, controls, windowTarget]) target.dispatchEvent(new Event('change'));
    assert.equal(calls, 3);
});

test('연결 도중 실패해도 리스너가 남지 않고 다음 연결이 가능하다', () => {
    const input = new EventTarget();
    let calls = 0;
    const binding = createInputBinding((target, bar, signal) => {
        target.addEventListener('input', () => calls++, { signal });
        if (bar.broken) throw new Error('broken');
    });
    assert.throws(() => binding.attach(input, { broken: true }), /broken/);
    binding.attach(input, {});
    input.dispatchEvent(new Event('input'));
    assert.equal(calls, 1);
    binding.attach(null, null);
    input.dispatchEvent(new Event('input'));
    assert.equal(calls, 1);
});
