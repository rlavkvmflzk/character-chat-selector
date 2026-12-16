export function createInputBinding(connect) {
    let active;

    function detach() {
        if (!active) return;
        const { controller, dispose } = active;
        active = undefined;
        controller.abort();
        dispose?.();
    }

    function attach(input, controls) {
        if (active?.input === input && active?.controls === controls) return;
        detach();
        if (!input || !controls) return;

        const controller = new AbortController();
        try {
            const dispose = connect(input, controls, controller.signal);
            active = { input, controls, controller, dispose };
        } catch (error) {
            controller.abort();
            throw error;
        }
    }

    return { attach, detach };
}
