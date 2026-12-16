export function canSpeak(actor) {
    return Boolean(actor && (game.user.isGM || actor.isOwner));
}

export function getActor(id) {
    const actor = id && game.actors.get(id);
    return canSpeak(actor) ? actor : null;
}

export function currentSpeakerContext(selection) {
    const actor = getActor(selection.actorId);
    const canvas = globalThis.canvas;
    if (!actor) return { actor: null, hasControlledToken: Boolean(canvas?.ready && canvas.tokens?.controlled?.length) };
    const scene = canvas?.ready ? canvas.scene : null;
    const tokens = scene ? actor.getActiveTokens(false, true).filter(t => t.parent?.id === scene.id)
        .map(t => ({ id: t.id, sceneId: scene.id, name: t.name, actorId: actor.id, controlled: t.object?.controlled })) : [];
    return { actor, sceneId: scene?.id, tokens, speakAsToken: game.settings.get('character-chat-selector', 'speakAsToken') };
}

export function bindActors(session, on) {
    let queued = false;
    function rebuild() {
        if (queued) return;
        queued = true;
        queueMicrotask(() => {
            queued = false;
            session.replaceActors(game.actors.filter(canSpeak));
        });
    }
    on('createActor', rebuild);
    on('deleteActor', rebuild);
    on('updateActor', (actor, changes) => {
        if (['name', 'img', 'ownership', 'folder'].some(key => key in changes)) rebuild();
    });
    on('updateFolder', (folder, changes) => {
        if (folder.type === 'Actor' && 'name' in changes) rebuild();
    });
    on('updateUser', (user, changes) => {
        if (user.id === game.user.id && 'role' in changes) rebuild();
    });
    session.replaceActors(game.actors.filter(canSpeak));
}
