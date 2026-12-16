export function selectActor(actorId) {
    return { actorId: actorId || null, alias: null };
}

export function reconcileSelection(selection, actor) {
    if (!selection.actorId || actor?.id === selection.actorId) return selection;
    return { actorId: null, alias: selection.alias };
}

export function actorSpeaker(actor, { sceneId, tokens = [], speakAsToken = false }) {
    const matches = token => sceneId && token.sceneId === sceneId && token.actorId === actor.id;
    const token = tokens.find(t => t.controlled && matches(t)) ?? tokens.find(matches);
    return {
        actor: actor.id,
        alias: (speakAsToken && token?.name) || actor.name,
        scene: sceneId ?? null,
        token: token?.id ?? null
    };
}
