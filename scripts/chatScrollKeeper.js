/**
 * Keeps a ChatLog pinned only while the user is actually following the bottom.
 * One observer is attached per ChatLog instead of scheduling per-message timers.
 */
export class ChatScrollKeeper {
    static BOTTOM_THRESHOLD = 24;
    static WHEEL_HOLD_MS = 250;
    static SETTLE_MS = 250;
    static states = new WeakMap();
    static initialized = false;

    static initialize() {
        if (this.initialized) return;
        this.initialized = true;

        const ChatLog = foundry.applications.sidebar.tabs.ChatLog;

        Hooks.on("renderApplicationV2", (app, element) => {
            if (app instanceof ChatLog) this.attach(app, element);
        });

        Hooks.on("closeApplicationV2", (app) => {
            if (app instanceof ChatLog) this.detach(app);
        });

        Hooks.once("ready", () => {
            for (const app of [ui.chat, ui.chat?.popout]) {
                if (app?.rendered && app.element) this.attach(app, app.element);
            }
        });
    }

    static attach(app, root) {
        root = root instanceof HTMLElement ? root : root?.[0];
        const scroller = root?.querySelector?.(".chat-scroll");
        const log = root?.querySelector?.(".chat-log");
        if (!scroller || !log) return false;

        const existing = this.states.get(app);
        if (existing?.scroller === scroller && existing?.log === log) return true;
        this.detach(app);

        const sticky = this.isNearBottom(scroller);
        const state = {
            sticky,
            userDetached: !sticky,
            destroyed: false,
            adjusting: false,
            movedAt: -Infinity,
            contentChanged: false,
            contentRaf: 0,
            raf: 0,
            releaseRaf: 0,
            wheelHoldTimer: 0,
            wheelHoldTop: 0,
            pointerHeld: false,
            scrollbarHeld: false,
            pointerStartTop: 0,
            pointerStartSticky: false,
            previousScrollHeight: scroller.scrollHeight,
            previousClientHeight: scroller.clientHeight,
            previousScrollTop: scroller.scrollTop
        };

        const updateMetrics = () => {
            state.previousScrollHeight = scroller.scrollHeight;
            state.previousClientHeight = scroller.clientHeight;
            state.previousScrollTop = scroller.scrollTop;
        };

        const cancelScheduledPin = () => {
            if (!state.raf) return;
            cancelAnimationFrame(state.raf);
            state.raf = 0;
        };

        // 따라가는 동안 브라우저의 스크롤 앵커링이 위치를 올리면 사용자가 올린 것과 구별되지 않으므로 끈다.
        // 누르고 있는 동안은 고정하지 않으므로 앵커링이 보던 자리를 지키게 둔다.
        const syncAnchoring = () => {
            const anchoring = state.sticky && !state.pointerHeld ? "none" : "";
            if (scroller.style.overflowAnchor !== anchoring) scroller.style.overflowAnchor = anchoring;
        };

        const setSticky = (value) => {
            state.sticky = value;
            syncAnchoring();
        };

        const follow = () => {
            setSticky(true);
            state.userDetached = false;
        };

        const detachFromBottom = () => {
            setSticky(false);
            state.userDetached = true;
            cancelScheduledPin();
        };

        // 높이가 바뀌어 생긴 스크롤 이벤트는 다음 장면에 오기도 해서 두 장면 동안 표시해 둔다.
        const markContentChanged = () => {
            state.contentChanged = true;
            if (state.contentRaf) cancelAnimationFrame(state.contentRaf);
            state.contentRaf = requestAnimationFrame(() => {
                state.contentRaf = requestAnimationFrame(() => {
                    state.contentRaf = 0;
                    state.contentChanged = false;
                });
            });
        };

        const endWheelHold = () => {
            if (!state.wheelHoldTimer) return;
            clearTimeout(state.wheelHoldTimer);
            state.wheelHoldTimer = 0;
        };

        const movedUpSinceWheel = () => scroller.scrollTop < state.wheelHoldTop - 1
            && this.distanceFromBottom(scroller) > 1;

        const onWheel = (event) => {
            if (state.destroyed || event.ctrlKey || !event.deltaY) return;
            state.movedAt = performance.now();

            if (event.deltaY > 0) {
                if (state.userDetached && this.isNearBottom(scroller)) {
                    follow();
                    schedulePin();
                }
                return;
            }

            if (!state.sticky) return;

            // 휠을 올려도 로그가 안 움직이는 경우가 있어, 실제로 올라갔는지 확인될 때까지 고정만 미룬다.
            if (state.wheelHoldTimer) clearTimeout(state.wheelHoldTimer);
            else state.wheelHoldTop = scroller.scrollTop;
            cancelScheduledPin();
            state.wheelHoldTimer = setTimeout(() => {
                state.wheelHoldTimer = 0;
                if (state.destroyed) return;
                if (movedUpSinceWheel()) detachFromBottom();
                else schedulePin();
            }, this.WHEEL_HOLD_MS);
        };

        const onScroll = () => {
            if (state.destroyed) return;
            if (state.adjusting) return;
            state.movedAt = performance.now();

            const top = scroller.scrollTop;
            const distance = this.distanceFromBottom(scroller);
            const movedUp = top < state.previousScrollTop - 1
                || (state.wheelHoldTimer !== 0 && top < state.wheelHoldTop - 1);
            const movedDown = top > state.previousScrollTop + 1;
            const movedByContent = state.contentChanged && !state.wheelHoldTimer && !state.scrollbarHeld;

            if (distance <= 1) {
                follow();
            } else if (movedUp && state.sticky && movedByContent) {
                cancelScheduledPin();
                pinToBottom();
            } else if (movedUp) {
                endWheelHold();
                detachFromBottom();
            } else if (distance <= this.BOTTOM_THRESHOLD) {
                if (!state.userDetached) {
                    setSticky(true);
                } else if (movedDown && !state.pointerHeld) {
                    follow();
                    schedulePin();
                }
            }

            updateMetrics();
        };

        // 스크롤바를 끄는 동안 위치를 바꾸면 끌기와 번갈아 움직여 떨리므로, 놓을 때까지 고정하지 않는다.
        const onPointerDown = (event) => {
            if (state.destroyed || event.button !== 0) return;
            state.pointerHeld = true;
            state.scrollbarHeld = event.target === scroller;
            state.pointerStartTop = scroller.scrollTop;
            state.pointerStartSticky = state.sticky;
            syncAnchoring();
            cancelScheduledPin();
        };

        const onPointerRelease = () => {
            if (state.destroyed || !state.pointerHeld) return;
            state.pointerHeld = false;
            state.scrollbarHeld = false;

            const distance = this.distanceFromBottom(scroller);
            if (distance <= 1) {
                follow();
            } else if (
                state.userDetached
                && distance <= this.BOTTOM_THRESHOLD
                && (state.pointerStartSticky || scroller.scrollTop > state.pointerStartTop + 1)
            ) {
                follow();
            }

            syncAnchoring();
            updateMetrics();
            schedulePin();
        };

        const pinToBottom = () => {
            state.raf = 0;
            if (state.destroyed || !state.sticky || state.pointerHeld || !scroller.isConnected) return;

            if (this.distanceFromBottom(scroller) <= 1) {
                updateMetrics();
                return;
            }

            state.adjusting = true;
            scroller.scrollTop = scroller.scrollHeight;
            updateMetrics();

            state.releaseRaf = requestAnimationFrame(() => {
                state.releaseRaf = 0;
                state.adjusting = false;
                if (this.distanceFromBottom(scroller) <= 1) follow();
                updateMetrics();
            });
        };

        function schedulePin() {
            if (state.destroyed || state.raf || !state.sticky || state.wheelHoldTimer || state.pointerHeld) return;
            state.raf = requestAnimationFrame(pinToBottom);
        }

        const onResize = () => {
            if (state.destroyed) return;
            markContentChanged();
            const previousBottom = Math.max(
                0,
                state.previousScrollHeight - state.previousClientHeight
            );
            const wasAtBottom = Math.abs(
                previousBottom - state.previousScrollTop
            ) <= this.BOTTOM_THRESHOLD;
            const isAtBottom = this.distanceFromBottom(scroller) <= 1;

            if (isAtBottom) {
                follow();
            } else if (!state.userDetached && (state.sticky || wasAtBottom)) {
                setSticky(true);
            }

            updateMetrics();
            if (state.wheelHoldTimer) return;

            // 앵커링이 꺼져 있어 다음 장면으로 미루면 밀린 화면이 한 장면 보인다.
            cancelScheduledPin();
            pinToBottom();
        };

        syncAnchoring();

        const observer = new ResizeObserver(onResize);
        observer.observe(log);
        observer.observe(scroller);
        const contentObserver = new MutationObserver(markContentChanged);
        contentObserver.observe(log, { childList: true, subtree: true });
        scroller.addEventListener("scroll", onScroll, { passive: true });
        scroller.addEventListener("wheel", onWheel, { passive: true });
        scroller.addEventListener("pointerdown", onPointerDown, { passive: true });
        window.addEventListener("pointerup", onPointerRelease, true);
        window.addEventListener("pointercancel", onPointerRelease, true);
        window.addEventListener("blur", onPointerRelease);

        this.states.set(app, {
            app,
            log,
            scroller,
            state,
            observer,
            contentObserver,
            onScroll,
            onWheel,
            onPointerDown,
            onPointerRelease,
            follow,
            schedulePin
        });

        return true;
    }

    static detach(app) {
        const entry = this.states.get(app);
        if (!entry) return;

        entry.state.destroyed = true;
        entry.scroller.style.overflowAnchor = "";
        entry.observer.disconnect();
        entry.contentObserver.disconnect();
        entry.scroller.removeEventListener("scroll", entry.onScroll);
        entry.scroller.removeEventListener("wheel", entry.onWheel);
        entry.scroller.removeEventListener("pointerdown", entry.onPointerDown);
        window.removeEventListener("pointerup", entry.onPointerRelease, true);
        window.removeEventListener("pointercancel", entry.onPointerRelease, true);
        window.removeEventListener("blur", entry.onPointerRelease);

        if (entry.state.raf) cancelAnimationFrame(entry.state.raf);
        if (entry.state.releaseRaf) cancelAnimationFrame(entry.state.releaseRaf);
        if (entry.state.contentRaf) cancelAnimationFrame(entry.state.contentRaf);
        if (entry.state.wheelHoldTimer) clearTimeout(entry.state.wheelHoldTimer);

        this.states.delete(app);
    }

    /**
     * Request an immediate pin for a newly posted message while the user is
     * already following the bottom.
     */
    static requestPin(app, { force = false } = {}) {
        let entry = this.states.get(app);
        if (!entry && app?.element) {
            this.attach(app, app.element);
            entry = this.states.get(app);
        }
        if (!entry) return false;

        if (force) entry.follow();
        entry.schedulePin();
        return true;
    }

    static isFollowing(app) {
        const entry = this.states.get(app);
        if (!entry) return undefined;
        return entry.state.sticky && !entry.state.userDetached;
    }

    static isInteracting(app) {
        const state = this.states.get(app)?.state;
        if (!state) return false;
        return state.pointerHeld || performance.now() - state.movedAt < this.SETTLE_MS;
    }

    static distanceFromBottom(scroller) {
        return Math.max(
            0,
            scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
        );
    }

    static isNearBottom(scroller) {
        return this.distanceFromBottom(scroller) <= this.BOTTOM_THRESHOLD;
    }
}
