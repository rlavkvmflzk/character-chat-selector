import { indexActor } from './core/search.js';
import { reconcileSelection, selectActor } from './core/selection.js';

export function createSession(getActor) {
    const listeners = new Set();
    let index = [];
    let selection = Object.freeze(selectActor(null));
    let revision = 0;

    function notify() {
        for (const listener of listeners) listener();
    }

    function apply(next, expected = revision) {
        if (revision !== expected || (next.actorId && !getActor(next.actorId))) return false;
        if (selection.actorId === next.actorId && selection.alias === next.alias) return true;
        selection = Object.freeze({ ...next });
        revision++;
        notify();
        return true;
    }

    return {
        get index() { return index; },
        get selection() { return selection; },
        get revision() { return revision; },
        apply,
        selectActor: id => apply(selectActor(id)),
        endAlias: () => apply({ ...selection, alias: null }),
        replaceActors(actors) {
            index = actors.map(actor => ({ ...indexActor(actor), folder: actor.folder?.name ?? '' }))
                .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
            const next = reconcileSelection(selection, getActor(selection.actorId));
            if (next === selection) notify();
            else apply(next);
        },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }
    };
}
