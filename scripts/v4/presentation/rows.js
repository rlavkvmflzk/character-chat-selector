export function watchChatRows(log, scroller) {
    const view = log.ownerDocument.defaultView;
    if (!view.CSS?.supports('content-visibility', 'auto')
        || !view.CSS.supports('contain-intrinsic-block-size', 'auto 100px')
        || !view.ResizeObserver || !view.IntersectionObserver) return;

    const rows = new Map();
    const pending = new Set();
    let width = 0;
    let measureFrame = 0;

    function restore(row, state) {
        if (!state.placeholder) return;
        const { style } = row;
        if (style.contentVisibility === 'auto' && !style.getPropertyPriority('content-visibility')) {
            style.removeProperty('content-visibility');
        }
        if (style.containIntrinsicBlockSize === state.placeholder && !style.getPropertyPriority('contain-intrinsic-block-size')) {
            style.removeProperty('contain-intrinsic-block-size');
        }
        state.placeholder = '';
    }

    function update(row, state) {
        if (state.near || !state.height || state.placeholder || pending.has(row)) return;
        const { style } = row;
        if (style.contentVisibility || style.containIntrinsicBlockSize) return;
        style.containIntrinsicBlockSize = 'auto ' + state.height + 'px';
        state.placeholder = style.containIntrinsicBlockSize;
        style.contentVisibility = 'auto';
    }

    const sizes = new view.ResizeObserver(entries => {
        for (const { target, contentRect } of entries) {
            const state = rows.get(target);
            if (!state || state.placeholder || pending.has(target)) continue;
            state.height = contentRect.height;
            update(target, state);
        }
    });

    const viewport = new view.IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            const state = rows.get(target);
            if (!state) continue;
            state.near = isIntersecting;
            if (isIntersecting && state.placeholder) {
                // 브라우저가 먼저 그린 카드는 표시를 복원해도 크기 알림이 다시 오지 않는다.
                restore(target, state);
                state.height = 0;
                sizes.unobserve(target);
                sizes.observe(target);
            } else update(target, state);
        }
    }, { root: scroller, rootMargin: '600px 0px' });

    function measure(row, state) {
        if (!state?.placeholder) return;
        restore(row, state);
        state.height = 0;
        sizes.unobserve(row);
        pending.add(row);
        if (measureFrame) return;
        // 같은 프레임에 배달 중인 이전 높이를 재사용하지 않는다.
        measureFrame = view.requestAnimationFrame(() => {
            measureFrame = 0;
            for (const target of pending) sizes.observe(target);
            pending.clear();
        });
    }

    function imageLoaded(event) {
        const row = event.target.closest?.('li.chat-message');
        measure(row, rows.get(row));
    }

    function add(row) {
        if (rows.has(row) || row.parentElement !== log || !row.matches?.('li.chat-message')) return;
        rows.set(row, { near: true, height: 0, placeholder: '' });
        viewport.observe(row);
        sizes.observe(row);
    }

    for (const row of log.children) add(row);
    log.addEventListener('load', imageLoaded, true);
    log.addEventListener('error', imageLoaded, true);
    return {
        resize(nextWidth) {
            if (!nextWidth || width === nextWidth) return;
            const initial = !width;
            width = nextWidth;
            if (!initial) for (const [row, state] of rows) measure(row, state);
        },
        changed(changes) {
            for (const change of changes) {
                if (change.target !== log) {
                    if (change.attributeName === 'style' && rows.has(change.target)) continue;
                    // 코어는 15초마다 내용이 같은 시각 표시도 새 텍스트 노드로 교체한다.
                    if (change.target.matches?.('time.message-timestamp') && change.type === 'childList'
                        && change.removedNodes.length === 1 && change.addedNodes.length === 1
                        && change.removedNodes[0].textContent === change.addedNodes[0].textContent) continue;
                    const row = change.target.closest?.('li.chat-message');
                    measure(row, rows.get(row));
                    continue;
                }
                for (const row of change.removedNodes) {
                    const state = rows.get(row);
                    if (!state || row.parentElement === log) continue;
                    sizes.unobserve(row);
                    viewport.unobserve(row);
                    pending.delete(row);
                    restore(row, state);
                    rows.delete(row);
                }
                for (const row of change.addedNodes) add(row);
            }
        },
        stop() {
            log.removeEventListener('load', imageLoaded, true);
            log.removeEventListener('error', imageLoaded, true);
            view.cancelAnimationFrame(measureFrame);
            pending.clear();
            sizes.disconnect();
            viewport.disconnect();
            for (const [row, state] of rows) restore(row, state);
            rows.clear();
        }
    };
}
