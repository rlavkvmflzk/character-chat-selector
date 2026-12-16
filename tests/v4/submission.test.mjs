import test from 'node:test';
import assert from 'node:assert/strict';
import { indexActor, searchActors } from '../../scripts/v4/core/search.js';
import { reconcileSelection, selectActor } from '../../scripts/v4/core/selection.js';
import { planSubmission } from '../../scripts/v4/core/submission.js';

const alice = indexActor({ id: 'a', name: '앨리스' });
const index = [
    alice, indexActor({ id: 'b', name: '앨리스 경' }),
    indexActor({ id: 'c', name: '김하늘' }), indexActor({ id: 'd', name: '[GM] Ren' })
];
const base = Object.freeze(selectActor(alice.id));
const temporary = Object.freeze({ ...base, alias: '밥' });

function plan(text, options = {}) {
    return planSubmission({
        source: 'composer', mode: 'public', kind: 'text', text, selection: base, index,
        actor: alice, sceneId: 'here', ...options
    });
}

test('임시 NPC로 보낸 뒤 /as를 해제하면 원래 액터로 돌아온다', () => {
    const text = '/as 밥 안녕\n반가워';
    const first = plan(text);
    assert.equal(first.action, 'alias');
    assert.equal(first.alias, '밥');
    assert.equal(text.slice(first.bodyStart), '안녕\n반가워');
    assert.deepEqual(first.onSuccess, temporary);
    assert.equal(plan('다음 대사', { selection: first.onSuccess }).alias, '밥');
    assert.deepEqual(plan('/as  ', { selection: temporary }), { action: 'select', selection: base });
    assert.equal(plan('다시', { selection: base }).speaker.actor, 'a');
});

test('임시 NPC 전환과 해제만으로 메시지를 만들지 않는다', () => {
    assert.deepEqual(plan('/as 밥'), { action: 'select', selection: temporary });
    assert.deepEqual(plan('/as 민', { selection: temporary }).selection, { ...base, alias: '민' });
    assert.deepEqual(plan('/c 김하늘', { selection: temporary }).selection, selectActor('c'));
    for (const text of ['/c', '!', '/c DEFAULT', '/c reset', '/c 기본']) {
        assert.deepEqual(plan(text, { selection: temporary }).selection, selectActor(''));
    }
});

test('임시 NPC의 감정 표현은 이름을 본문과 분리하고 굴림은 실제 액터를 쓴다', () => {
    for (const command of ['/me', '/em', '/emote']) {
        const text = command + ' 웃는다';
        const result = plan(text, { selection: temporary, kind: 'emote' });
        assert.equal(result.style, 'emote');
        assert.equal(result.alias, '밥');
        assert.equal(text.slice(result.bodyStart), '웃는다');
    }
    assert.equal(plan('/r 1d6', { selection: temporary, kind: 'roll' }).speaker.actor, 'a');
    assert.deepEqual(plan('/r 1d6', { selection: { actorId: null, alias: '밥' }, kind: 'roll' }), { action: 'native' });
});

test('삭제와 권한 상실은 선택을 해제하고 다음 전송을 기본 처리로 돌린다', () => {
    const clean = reconcileSelection(base, undefined);
    assert.deepEqual(clean, selectActor(null));
    assert.deepEqual(plan('안녕', { selection: clean, actor: null }), { action: 'native' });
    assert.deepEqual(reconcileSelection(temporary, null), { actorId: null, alias: '밥' });
    assert.deepEqual(plan('안녕', { actor: null }), {
        action: 'hold', reason: 'actorUnavailable', selection: clean
    });
    assert.equal(plan('안녕', { actor: index[1] }).action, 'hold');
});

test('현재 장면의 같은 액터 중 조작 토큰을 우선하고 토큰 이름 설정은 별칭에만 적용한다', () => {
    const tokens = [
        { sceneId: 'there', id: 'wrongScene', actorId: 'a', controlled: true },
        { sceneId: 'here', id: 'wrongActor', actorId: 'b', controlled: true },
        { sceneId: 'here', id: 'one', actorId: 'a', name: '첫째' },
        { sceneId: 'here', id: 'two', actorId: 'a', name: '둘째', controlled: true }
    ];
    const snapshot = plan('안녕', { tokens });
    assert.deepEqual(snapshot.speaker, { alias: '앨리스', actor: 'a', scene: 'here', token: 'two' });
    assert.equal(snapshot.command, 'ic');
    assert.equal(plan('안녕', { tokens, speakAsToken: true }).speaker.alias, '둘째');
    assert.equal(plan('안녕', { tokens: tokens.slice(0, 3) }).speaker.token, 'one');
    assert.deepEqual(plan('안녕', { tokens, sceneId: null }).speaker, {
        actor: 'a', alias: '앨리스', scene: null, token: null
    });
    assert.equal(plan('/ic 안녕', { kind: 'ic' }).command, null);
});

test('외부 메시지 및 명시적 발화자는 CCS 명령처럼 보여도 통과시킨다', () => {
    for (const options of [
        { source: 'sheet' }, { source: 'macro' }, { source: undefined },
        { explicitSpeaker: { alias: '상점' } }, { flags: { 'smartphone-widget': {} } },
        { flags: { 'character-chat-selector': { skip: true } } },
        { flags: { 'visual-novel-maker': { liveText: 'narration' } } },
        { kind: 'external' }
    ]) {
        assert.deepEqual(plan('/c 김하늘', options), { action: 'native' });
        assert.deepEqual(plan('대사', options), { action: 'native' });
    }
});

test('기본 명령, 다른 모듈의 명령과 접두사가 겹치는 명령을 가로채지 않는다', () => {
    for (const text of ['/cast', '/asleep', '/candy', '/desc 글', '/scr 글', '/w [A, B] 글', '/gm 글', '/ooc 글', '/reply 글', '/macro x']) {
        assert.deepEqual(plan(text, { kind: 'other', selection: temporary }), { action: 'native' });
    }
    assert.deepEqual(plan('!외부명령', { kind: 'external' }), { action: 'native' });
    assert.deepEqual(plan('!없는이름'), { action: 'noMatch' });
    assert.deepEqual(plan('/c 없는이름'), { action: 'noMatch' });
});

test('비공개 또는 알 수 없는 모드에서 일반 채팅을 공개 IC로 바꾸지 않는다', () => {
    for (const mode of ['gm', 'blind', 'self', 'custom', undefined]) {
        assert.deepEqual(plan('대사', { mode }), { action: 'native' });
        assert.deepEqual(plan('/as 밥 대사', { mode }), { action: 'hold', reason: 'messageMode' });
        assert.deepEqual(plan('/me 웃는다', { mode, kind: 'emote', selection: temporary }), {
            action: 'hold', reason: 'messageMode'
        });
    }
});

test('기본 모드와 이미 IC인 입력에 명령을 덧붙이지 않는다', () => {
    assert.deepEqual(plan('안녕', { selection: selectActor('') }), { action: 'native' });
    assert.deepEqual(plan('  '), { action: 'native' });
    assert.equal(plan('안녕', { mode: 'ic' }).command, null);
    assert.equal(plan('/ic 안녕', { kind: 'ic', selection: temporary }).bodyStart, 4);
});

test('기본 선택에서 조작 토큰이 없으면 공개 캐릭터 모드의 일반 대사만 사용자로 보낸다', () => {
    const options = { selection: selectActor(null), actor: null, mode: 'ic', hasControlledToken: false };
    assert.deepEqual(plan('안녕', options), { action: 'native', command: 'ooc' });
    assert.deepEqual(plan('안녕', { ...options, hasControlledToken: true }), { action: 'native' });
    for (const mode of ['public', 'gm', 'blind', 'self', 'custom', undefined]) {
        assert.deepEqual(plan('안녕', { ...options, mode }), { action: 'native' });
    }
    for (const [kind, text] of [
        ['ic', '/ic 안녕'], ['emote', '/me 웃는다'], ['roll', '/r 1d6'],
        ['other', '/w GM 안녕'], ['text', '/gm 안녕'], ['external', '안녕']
    ]) {
        assert.deepEqual(plan(text, { ...options, kind }), { action: 'native' });
    }
    assert.equal(plan('안녕', { ...options, selection: { actorId: null, alias: '밥' } }).alias, '밥');
    assert.equal(plan('안녕', { ...options, selection: base, actor: alice }).speaker.actor, 'a');
});

test('대규모 목록에서 이전 화면에 없던 액터도 정확한 이름으로 고를 수 있다', () => {
    const roster = Array.from({ length: 1000 }, (_, i) => indexActor({ id: String(i), name: 'Actor ' + i }));
    const selected = plan('/c Actor 999', { index: roster });
    assert.deepEqual(selected.selection, selectActor('999'));
    assert.equal(plan('/c Actor', { index: roster }).candidates.length, 1000);
});

test('이름, 초성, 기호 검색에서 한 명만 확정하고 동명이인은 선택을 기다린다', () => {
    assert.deepEqual(plan('/c 앨리스').selection, base);
    assert.deepEqual(plan('!ㄱㅎㄴ').selection, selectActor('c'));
    assert.deepEqual(plan('/c [gm]   ren').selection, selectActor('d'));
    assert.equal(plan('/c 앨').action, 'choose');
    const duplicate = indexActor({ id: 'e', name: alice.name });
    const result = plan('/c 앨리스', { index: [...index, duplicate] });
    assert.deepEqual(result.candidates.map(a => a.id), ['a', 'e']);
    assert.deepEqual(searchActors(index, '[').map(a => a.id), ['d']);
    assert.equal(plan('/c 김하늘', { index: [] }).action, 'noMatch');
});
