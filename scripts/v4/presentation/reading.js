function trackLog(app, scroller, log) {
    const controller = new AbortController();
    const options = { signal: controller.signal, passive: true };
    let bottom = scroller.scrollHeight - scroller.clientHeight;
    let top = scroller.scrollTop;
    let following = bottom - top <= 1;
    let returnFrame = 0;
    let inputFrame = 0;
    let layoutFrame = 0;

    function cancelReturn() {
        cancelAnimationFrame(returnFrame);
        returnFrame = 0;
    }

    function guardPosition() {
        if (following || returnFrame) return;
        returnFrame = requestAnimationFrame(() => { returnFrame = 0; });
    }

    function imageSettled(event) {
        // Foundry는 마지막 이미지가 로드되거나 실패한 직후에도 하단으로 이동한다.
        if (event.target.tagName === 'IMG') guardPosition();
    }

    function scrollInput() {
        cancelReturn();
        if (!inputFrame) inputFrame = requestAnimationFrame(() => { inputFrame = 0; });
    }

    function syncPosition() {
        const height = scroller.clientHeight;
        if (!height) return;
        const nextBottom = scroller.scrollHeight - height;
        const layoutChanged = nextBottom !== bottom || layoutFrame !== 0;
        const current = scroller.scrollTop;
        const scrolledUp = inputFrame !== 0 && current < top - 1;
        bottom = nextBottom;
        const atBottom = bottom - current <= 1;
        // 카드가 한 프레임 안에서 줄었다 커지면 브라우저가 scrollTop을 먼저 낮추기도 한다.
        if (following && layoutChanged && !atBottom && !scrolledUp) {
            scroller.scrollTop = bottom;
        } else if (returnFrame && atBottom && current > top + 1) {
            cancelReturn();
            scroller.scrollTop = top;
        }
        top = scroller.scrollTop;
        following = bottom - top <= 1;
    }

    function logChanged(changes) {
        if (following && !layoutFrame) layoutFrame = requestAnimationFrame(() => { layoutFrame = 0; });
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
                if (message.isAuthor || app.isAtBottom) guardPosition();
            }
        }
    }

    const rows = new MutationObserver(logChanged);
    rows.observe(log, { childList: true, subtree: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
    const size = new ResizeObserver(syncPosition);
    size.observe(log);
    size.observe(scroller);
    scroller.addEventListener('scroll', syncPosition, options);
    scroller.addEventListener('load', imageSettled, { ...options, capture: true });
    scroller.addEventListener('error', imageSettled, { ...options, capture: true });
    scroller.addEventListener('wheel', event => {
        if (!event.ctrlKey && event.deltaY) scrollInput();
    }, options);
    scroller.addEventListener('touchmove', scrollInput, options);
    scroller.addEventListener('pointerdown', event => {
        if (event.target === scroller) scrollInput();
        else cancelReturn();
    }, options);
    scroller.addEventListener('keydown', event => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) scrollInput();
    }, options);
    scroller.parentElement?.addEventListener('click', event => {
        if (event.target.closest('[data-action="jumpToBottom"]')) cancelReturn();
    }, { ...options, capture: true });

    return () => {
        controller.abort();
        cancelReturn();
        cancelAnimationFrame(inputFrame);
        cancelAnimationFrame(layoutFrame);
        rows.disconnect();
        size.disconnect();
    };
}

export function registerReading(on) {
    const logs = new Map();
    function detach(app) {
        logs.get(app)?.stop();
        logs.delete(app);
    }
    function attach(app) {
        const scroller = app?.element?.querySelector('.chat-scroll');
        const log = scroller?.querySelector('.chat-log');
        const previous = logs.get(app);
        if (previous?.scroller === scroller && previous?.log === log) return;
        detach(app);
        if (log) logs.set(app, { scroller, log, stop: trackLog(app, scroller, log) });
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
