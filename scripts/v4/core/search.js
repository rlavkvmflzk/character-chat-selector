const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

function normalize(value) {
    return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function initial(letter) {
    const index = letter.codePointAt(0) - 0xac00;
    return index >= 0 && index < 11172 ? initials[Math.floor(index / 588)] : letter;
}

export function indexActor({ id, name, img }) {
    const key = normalize(name);
    return { id, name, img, key, initials: Array.from(key, initial).join('') };
}

export function searchActors(index, query) {
    const term = normalize(query);
    if (!term) return index;
    const exact = [], prefix = [], partial = [], consonants = [];
    const isInitials = Array.from(term).every(letter => initials.includes(letter));
    for (const actor of index) {
        if (actor.key === term) exact.push(actor);
        else if (actor.key.startsWith(term)) prefix.push(actor);
        else if (actor.key.includes(term)) partial.push(actor);
        else if (isInitials && actor.initials.includes(term)) consonants.push(actor);
    }
    return [...exact, ...prefix, ...partial, ...consonants];
}

export function resolveQuery(index, query) {
    const term = normalize(query);
    const matches = searchActors(index, query);
    const exact = matches.filter(actor => actor.key === term);
    const candidates = exact.length ? exact : matches;
    if (!candidates.length) return { action: 'noMatch' };
    if (candidates.length > 1) return { action: 'choose', candidates };
    return { action: 'select', actorId: candidates[0].id };
}
