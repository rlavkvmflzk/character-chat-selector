import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
    MODULE_ID, FALLBACK, canDecorate, damageFraction, portraitTheme, resolvePortrait
} from '../../scripts/v4/presentation/model.js';
import { notifyChat } from '../../scripts/v4/presentation/notifications.js';

const registration = JSON.parse(readFileSync(new URL('./fixtures/settings-3.5.1.json', import.meta.url)));
const settings = Object.fromEntries(Object.entries(registration).map(([key, info]) => [key, info.default]));
const author = { color: { css: '#0088ff' }, avatar: 'user.png' };
const message = { speaker: { actor: 'a', scene: 'past', token: 't' }, author, visible: true };
const base = { img: 'a.png', prototypeToken: { actorLink: true } };
const synthetic = { img: 'b.png' };
const tokenDoc = { actorId: 'a', actor: synthetic, texture: { src: 'token.png' } };
const world = {
    actors: new Map([['a', base]]),
    scenes: new Map([['past', { tokens: new Map([['t', tokenDoc]]) }]])
};

test('숨은 내용, 모바일 채팅, 내레이션과 외부 플래그를 구분한다', () => {
    assert.equal(canDecorate(message, settings), true);
    assert.equal(canDecorate({ ...message, isContentVisible: false }, settings), false);
    for (const flags of [
        { [MODULE_ID]: { skip: true } },
        { 'smartphone-widget': { isSmartphoneMessage: true } },
        { 'visual-novel-maker': { liveText: 'center' } },
        { core: { external: true }, unknown: {} }
    ]) assert.equal(canDecorate({ ...message, flags }, settings), false);
    assert.equal(canDecorate({ ...message, flags: { core: { external: true }, theatre: {} } }, settings), true);
});

test('별칭 전용 대사에는 현재 액터의 시트와 HP를 연결하지 않는다', () => {
    assert.deepEqual(resolvePortrait({ ...message, flags: { [MODULE_ID]: { alias: true } } }, settings, world),
        { src: FALLBACK });
});

test('원래 장면의 비연결 토큰 HP를 따르고 사라진 토큰은 추측하지 않는다', () => {
    const tokenSettings = { ...settings, speakAsToken: true };
    assert.deepEqual(resolvePortrait(message, tokenSettings, world),
        { src: 'token.png', target: synthetic, hpActor: synthetic });
    assert.deepEqual(resolvePortrait(message, settings, world),
        { src: 'a.png', target: base, hpActor: synthetic });
    const lost = { ...message, speaker: { ...message.speaker, scene: 'missing' } };
    assert.deepEqual(resolvePortrait(lost, tokenSettings, world),
        { src: 'a.png', target: base, hpActor: undefined });
    const actorOnly = { ...message, speaker: { actor: 'a' } };
    assert.equal(resolvePortrait(actorOnly, settings, world).hpActor, base);
    const unlinked = { actors: new Map([['a', synthetic]]) };
    assert.equal(resolvePortrait(actorOnly, settings, unlinked).hpActor, null);
});

test('개인 테마는 누락한 항목만 기기 설정으로 보완하고 0과 false는 보존한다', () => {
    const personal = { borderStyle: 'square', useUserColor: false, borderColor: '#112233', glowStrength: 0 };
    const themed = portraitTheme(settings, author, personal);
    assert.equal(themed.primary, '#112233');
    assert.equal(themed.secondary, '#112233');
    assert.equal(themed.chatBorder, author.color.css);
    assert.equal(themed.size, settings.portraitSize);
    assert.equal(themed.strength, 0);
    assert.equal(themed.border, 'square');
    assert.equal(portraitTheme({ ...settings, allowPersonalThemes: false }, author, personal).primary, author.color.css);
});

test('HP 경로가 유효할 때만 손상 비율을 계산한다', () => {
    const tint = { useHpTint: true, hpCurrentPath: 'health.current', hpMaxPath: 'health.max' };
    const fraction = (current, max) => damageFraction({ health: { current, max } }, tint);
    assert.equal(fraction(0, 10), 1);
    assert.equal(fraction(3, 10), 0.7);
    assert.equal(fraction(12, 10), 0);
    assert.equal(fraction(-1, 10), 1);
    assert.equal(fraction(0, 0), 0);
    assert.equal(fraction(undefined, 10), 0);
});

test('가시성과 알림 설정을 확인하고 내 브라우저에서만 새 메시지 소리를 재생한다', t => {
    const calls = [];
    const soundSettings = { ...settings, enableNotificationSound: true, notificationVolume: 0 };
    globalThis.game = { user: { id: 'me' }, settings: { get: (_, key) => soundSettings[key] } };
    globalThis.foundry = { audio: { AudioHelper: { play: (...args) => calls.push(args) && Promise.resolve() } } };
    t.after(() => { delete globalThis.game; delete globalThis.foundry; });
    notifyChat(message, {}, 'me');
    notifyChat(message, { notify: false }, 'other');
    notifyChat({ ...message, isContentVisible: false }, {}, 'other');
    notifyChat({ ...message, visible: false }, {}, 'other');
    assert.equal(calls.length, 0);
    notifyChat(message, {}, 'other');
    assert.deepEqual(calls, [[{ src: settings.notificationSoundPath, volume: 0, loop: false }, false]]);
    soundSettings.playNotificationForSelf = true;
    notifyChat(message, {}, 'me');
    assert.equal(calls.length, 2);
});
