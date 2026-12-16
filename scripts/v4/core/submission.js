import { actorSpeaker, reconcileSelection, selectActor } from './selection.js';
import { resolveQuery } from './search.js';

function switchSpeaker(text, index) {
    const match = /^(?:\/c(?=\s|$)|!)\s*([\s\S]*)$/iu.exec(text);
    if (!match) return null;
    const query = match[1].trim();
    if (!query || /^(default|reset|기본)$/iu.test(query)) {
        return { action: 'select', selection: selectActor(null) };
    }
    const result = resolveQuery(index, query);
    if (result.action === 'select') return { action: 'select', selection: selectActor(result.actorId) };
    return result;
}

function temporarySpeaker(text, selection, publicMode) {
    const match = /^\/as(?:\s+(\S+))?\s*$/iu.exec(text);
    if (match) return { action: 'select', selection: { ...selection, alias: match[1] ?? null } };
    const prefix = /^\/as\s+(\S+)\s+/iu.exec(text);
    if (!prefix) return null;
    if (!publicMode) return { action: 'hold', reason: 'messageMode' };
    const alias = prefix[1];
    return {
        action: 'alias', alias, style: 'ic', bodyStart: prefix[0].length,
        onSuccess: { ...selection, alias }
    };
}

export function planSpeakerCommand(text, selection, index, mode) {
    return switchSpeaker(text, index) ?? temporarySpeaker(text, selection, mode === 'public' || mode === 'ic');
}

export function planSubmission(input) {
    const { source, explicitSpeaker, flags, text, selection, index, actor, kind, mode } = input;
    if (source !== 'composer' || explicitSpeaker != null || flags?.['character-chat-selector']?.skip
        || flags?.['smartphone-widget'] || flags?.['visual-novel-maker']?.liveText) {
        return { action: 'native' };
    }

    if (!text.trim() || kind === 'external') return { action: 'native' };
    const publicMode = mode === 'public' || mode === 'ic';
    const speakerChange = planSpeakerCommand(text, selection, index, mode);
    if (speakerChange) return speakerChange;

    if (!['text', 'ic', 'emote', 'roll'].includes(kind)) return { action: 'native' };
    if (kind === 'text' && (!publicMode || text.startsWith('/'))) return { action: 'native' };

    if (selection.alias && kind !== 'roll') {
        if (!publicMode) return { action: 'hold', reason: 'messageMode' };
        const prefix = kind === 'text' ? '' : /^\/(?:ic|emote|em|me)\s+/iu.exec(text)?.[0];
        if (prefix === undefined) return { action: 'native' };
        return {
            action: 'alias', alias: selection.alias,
            style: kind === 'emote' ? 'emote' : 'ic', bodyStart: prefix.length
        };
    }

    if (!selection.actorId) {
        if (kind === 'text' && mode === 'ic' && !input.hasControlledToken) {
            return { action: 'native', command: 'ooc' };
        }
        return { action: 'native' };
    }
    const current = reconcileSelection(selection, actor);
    if (current !== selection) return { action: 'hold', reason: 'actorUnavailable', selection: current };
    const command = kind === 'text' && mode === 'public' ? 'ic' : null;
    return { action: 'native', speaker: actorSpeaker(actor, input), command };
}
