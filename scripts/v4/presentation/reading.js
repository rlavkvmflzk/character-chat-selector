import { watchChatRows } from './rows.js';

const BOTTOM_ZONE = 24;
const HOLD_MS = 250;
const RETURN_MS = 1000;
const UP_KEYS = ['ArrowUp', 'PageUp', 'Home'];
const DOWN_KEYS = ['ArrowDown', 'PageDown', 'End', ' '];

function trackLog(app, scroller, log, startReading) {
    const controller = new AbortController();
    const options = { signal: controller.signal, passive: true };
    const cards = watchChatRows(log, scroller);
    let reading = startReading;
    let top = scroller.scrollTop;
    let holdTimer = 0;
    let changeFrame = 0;
    let bar = null;
    let goal = null;

    const distance = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    const paused = () => reading || holdTimer !== 0 || bar !== null;

    // 따라가는 동안 스크롤 앵커링이 위치를 올리면 사용자가 올린 것과 구별할 수 없다.
    function setReading(value) {
        reading = value;
        scroller.style.overflowAnchor = value ? '' : 'none';
    }

    function endHold() {
        clearTimeout(holdTimer);
        holdTimer = 0;
    }

    function pin() {
        if (paused()) return;
        if (distance() > 1) scroller.scrollTop = scroller.scrollHeight;
        top = scroller.scrollTop;
    }

    // 올리는 입력 직후에 위치를 바꾸면 부드러운 스크롤이 끊기므로 실제로 움직이는지 잠시 기다린다.
    function hold() {
        if (reading) return;
        clearTimeout(holdTimer);
        holdTimer = setTimeout(() => {
            holdTimer = 0;
            if (scroller.clientHeight) pin();
        }, HOLD_MS);
    }

    // 내리는 동안 새 메시지가 붙으면 입력할 때 보이던 하단까지만 내려간다.
    function setGoal() {
        if (reading) goal = { top: scroller.scrollTop + distance(), until: performance.now() + RETURN_MS };
    }

    function headDown() {
        if (reading && distance() <= BOTTOM_ZONE) follow();
        else setGoal();
    }

    function reachedBottom(current, gap) {
        if (gap <= BOTTOM_ZONE) return true;
        return goal !== null && performance.now() < goal.until && current >= goal.top - BOTTOM_ZONE;
    }

    function follow() {
        endHold();
        setReading(false);
        pin();
    }

    // Foundry는 전체 길이의 1% 안이면 하단으로 보고 이 버튼을 숨긴다.
    function showJump() {
        if (!reading || distance() <= BOTTOM_ZONE) return;
        const button = app.element.querySelector('[data-action="jumpToBottom"]');
        if (button) button.hidden = false;
    }

    function scrolled() {
        if (!scroller.clientHeight) return;
        const current = scroller.scrollTop;
        const gap = distance();
        if (gap <= 1) {
            if (reading) setReading(false);
            // 한 장면에 1px 미만씩 올리는 스크롤도 쌓이면 알아보도록 하단을 기준으로 둔다.
            top = current + gap;
            return;
        }
        if (reading) {
            const down = current > top + 1;
            const returned = down && reachedBottom(current, gap);
            if (current < top - 1) goal = null;
            if (bar && current !== top) bar.returned = returned;
            top = current;
            if (returned && !bar) follow();
        } else if (current < top - 1) {
            // 카드가 한 번에 줄었다 커지면 입력이 없어도 scrollTop이 낮아진다.
            if (changeFrame && !holdTimer && !bar) return pin();
            endHold();
            goal = null;
            setReading(true);
            top = current;
        }
        showJump();
    }

    function resized(entries) {
        for (const entry of entries) {
            if (entry.target === log) cards?.resize(entry.contentRect.width);
        }
        if (!scroller.clientHeight) return;
        if (reading && distance() <= 1) setReading(false);
        if (reading) top = scroller.scrollTop;
        else pin();
        showJump();
    }

    function logChanged(changes) {
        cards?.changed(changes);
        cancelAnimationFrame(changeFrame);
        // 카드가 한 프레임 안에 줄었다 복원되면 scrollTop만 줄고 크기 변경 알림은 없다.
        changeFrame = requestAnimationFrame(() => {
            changeFrame = requestAnimationFrame(() => {
                changeFrame = 0;
                if (!paused() && scroller.clientHeight) pin();
            });
        });
        for (const change of changes) {
            if (change.target !== log || !change.previousSibling || change.nextSibling || change.removedNodes.length) continue;
            for (const row of change.addedNodes) {
                const id = row.dataset?.messageId;
                if (!id || row.parentNode !== log) continue;
                const message = game.messages.get(id);
                if (!message) continue;
                const first = game.messages.get(log.firstElementChild?.dataset.messageId);
                // 화면 밖의 옛 메시지를 수정하면 Foundry가 기준 행을 못 찾아 끝에 붙이기도 한다.
                if (first && message.timestamp < first.timestamp) {
                    const messages = game.messages.contents;
                    const index = messages.indexOf(message);
                    if (index >= 0 && index < messages.indexOf(first)) row.remove();
                }
            }
        }
    }

    function grabBar(event) {
        if (event.button !== 0 || event.target !== scroller) return;
        bar?.released.abort();
        const released = new AbortController();
        const grabbed = bar = { released, top: scroller.scrollTop, reading, returned: false };
        const release = () => {
            released.abort();
            if (bar !== grabbed) return;
            bar = null;
            const near = distance() <= BOTTOM_ZONE && (!grabbed.reading || scroller.scrollTop > grabbed.top + 1);
            if (reading && (near || grabbed.returned)) setReading(false);
            hold();
        };
        const view = scroller.ownerDocument.defaultView;
        const listen = { signal: AbortSignal.any([released.signal, controller.signal]), capture: true, passive: true };
        for (const type of ['pointerup', 'pointercancel', 'mouseup', 'blur']) view.addEventListener(type, release, listen);
        view.addEventListener('pointermove', move => { if (!(move.buttons & 1)) release(); }, listen);
    }

    // 다른 모듈과 시스템도 이 메서드로 내리므로, 내려간 뒤 되돌리지 않고 여기서 막는다.
    const scrollBottom = app.scrollBottom;
    const inherited = !Object.hasOwn(app, 'scrollBottom');
    async function guardedScrollBottom({ popout = false, waitImages = false, ...rest } = {}) {
        if (popout) this.popout?.scrollBottom({ waitImages, ...rest });
        if (paused()) return;
        if (waitImages) await this.constructor.waitForImages(scroller);
        if (!controller.signal.aborted && !paused()) await scrollBottom.call(this, rest);
    }
    app.scrollBottom = guardedScrollBottom;

    setReading(reading);
    const rows = new MutationObserver(logChanged);
    rows.observe(log, { childList: true, subtree: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'visible'] });
    const size = new ResizeObserver(resized);
    size.observe(log);
    size.observe(scroller);
    scroller.addEventListener('scroll', scrolled, options);
    scroller.addEventListener('wheel', event => {
        if (event.ctrlKey || !event.deltaY) return;
        if (event.deltaY < 0) hold();
        else headDown();
    }, options);
    scroller.addEventListener('touchmove', () => {
        hold();
        setGoal();
    }, options);
    scroller.addEventListener('keydown', event => {
        if (UP_KEYS.includes(event.key) || (event.key === ' ' && event.shiftKey)) hold();
        else if (DOWN_KEYS.includes(event.key)) headDown();
    }, options);
    scroller.addEventListener('pointerdown', grabBar, options);
    app.element.addEventListener('click', event => {
        if (event.target.closest('[data-action="jumpToBottom"]')) follow();
    }, { ...options, capture: true });

    return {
        isReading: () => reading,
        stop() {
            controller.abort();
            endHold();
            cancelAnimationFrame(changeFrame);
            rows.disconnect();
            size.disconnect();
            cards?.stop();
            scroller.style.overflowAnchor = '';
            if (app.scrollBottom !== guardedScrollBottom) return;
            if (inherited) delete app.scrollBottom;
            else app.scrollBottom = scrollBottom;
        }
    };
}

export function registerReading(on) {
    const logs = new Map();
    function detach(app) {
        const entry = logs.get(app);
        entry?.tracker.stop();
        logs.delete(app);
        return entry?.tracker.isReading() ?? false;
    }
    function attach(app) {
        const scroller = app?.element?.querySelector('.chat-scroll');
        const log = scroller?.querySelector('.chat-log');
        const previous = logs.get(app);
        if (previous?.scroller === scroller && previous?.log === log) return;
        const reading = detach(app);
        if (log) logs.set(app, { scroller, log, tracker: trackLog(app, scroller, log, reading) });
    }
    on('renderChatLog', attach);
    on('closeChatLog', detach);
    on('ready', () => {
        attach(ui.chat);
        if (ui.chat?.popout?.rendered) attach(ui.chat.popout);
    });
    return () => {
        for (const app of logs.keys()) detach(app);
    };
}
