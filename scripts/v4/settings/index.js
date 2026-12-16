import { previewPortrait } from '../presentation/index.js';
import { MODULE_ID, ROOT, available, disabled, hexColor, registerPreferences, replaceRgb, settings } from './model.js';

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const localize = name => game.i18n.localize(ROOT + '.' + name);
const fields = new Map(settings.map(field => [field.key, field]));
const portraitKeys = new Set(['showPortrait', 'useHpTint', 'hpTintIntensity',
    ...settings.filter(field => field.flag).map(field => field.key)]);
const tabs = [
    { name: 'Speaker', icon: 'comments', sections: {
        Speaker: ['showSelector', 'speakAsToken', 'enableHotkeys', 'hotkeyModifier'],
        List: ['enableThumbnailPreview', 'dropdownBackground', 'dropdownTextColor', 'dropdownBorderColor', 'dropdownHoverColor']
    } },
    { name: 'Portrait', icon: 'user-circle', sections: {
        Portrait: ['showPortrait', 'portraitSize', 'portraitBorder'],
        Colors: ['useUserColor', 'portraitBorderColor', 'useSecondaryColor', 'secondaryColor', 'useGlowEffect', 'glowColor', 'glowStrength', 'useUserBorder', 'chatBorderColor'],
        Hp: ['useHpTint', 'hpTintIntensity']
    } },
    { name: 'Text', icon: 'font', sections: {
        Format: ['enableMarkdown', 'enableRuby', 'rubyTextSize', 'rubyTextColor'],
        Sound: ['enableNotificationSound', 'playNotificationForSelf', 'notificationSoundPath', 'notificationVolume']
    } },
    { name: 'Integration', icon: 'puzzle-piece', sections: {
        System: ['hideDnd5ePortrait', 'hideWfrp4ePortrait'],
        World: ['allowPersonalThemes', 'allowedModuleFlags', 'hpCurrentPath', 'hpMaxPath']
    } }
];

function fieldContext(field, draft) {
    const { key, choices, range } = field;
    const [min, max, step] = range ?? [];
    const value = draft[key];
    const color = hexColor.test(field.default);
    const options = choices?.map(option => {
        const name = ['cyber', 'minimalist'].includes(option) ? option : option[0].toUpperCase() + option.slice(1);
        const label = key === 'portraitBorder'
            ? game.i18n.localize('CHATSELECTOR.Settings.PortraitBorder.Choices.' + name)
            : option.replace('Control', 'Ctrl').replaceAll('+', ' + ');
        return { value: option, label, selected: value === option };
    });
    return {
        key, value, options, min, max, step,
        checkbox: field.type === Boolean, slider: !!range, color,
        rgb: color ? (hexColor.test(value) ? value : field.default).slice(0, 7) : null,
        file: field.file, wide: field.file || key === 'allowedModuleFlags',
        label: game.i18n.localize(field.label), hint: field.hint && game.i18n.localize(field.hint)
    };
}

let preferences;
let editHotkeys;

export function registerSettings(onChange = () => {}, openHotkeys) {
    preferences = registerPreferences(game, onChange);
    editHotkeys = openHotkeys;
    game.settings.registerMenu(MODULE_ID, 'configMenu', {
        name: ROOT + '.Title', label: ROOT + '.Open', hint: ROOT + '.Description',
        icon: 'fa-solid fa-comments', type: SelectorSettings, restricted: false
    });
}

export class SelectorSettings extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
        id: 'chat-selector-config',
        classes: ['ccs4-settings'],
        window: { title: ROOT + '.Title', icon: 'fa-solid fa-comments', resizable: true },
        position: { width: 850, height: 650 },
        actions: {
            selectPanel(event, target) { this.#selectTab(target); },
            save() { return this.#save(false); },
            reset() { return this.#save(true); },
            cancel() { return this.close(); },
            hotkeys() { return editHotkeys?.(); }
        }
    };

    static PARTS = {
        main: { template: 'modules/' + MODULE_ID + '/templates/v4/settings.hbs' }
    };

    #active = 'Speaker';
    #scroll = new Map();
    #baseline;
    #draft;
    #busy = false;

    async _prepareContext() {
        this.#baseline ??= preferences.read();
        this.#draft ??= { ...this.#baseline };
        return {
            userName: game.user.name,
            avatar: game.user.avatar || 'icons/svg/mystery-man.svg',
            tabs: tabs.map(({name, icon, sections}) => ({
                name, icon, label: localize(name), active: name === this.#active,
                logNote: name === 'Integration',
                sections: Object.entries(sections).map(([title, keys]) => ({
                    title: localize(title),
                    hotkeys: title === 'Speaker' && !!editHotkeys,
                    fields: keys.map(key => fields.get(key)).filter(field => available(field, game))
                        .map(field => fieldContext(field, this.#draft))
                })).filter(group => group.fields.length)
            }))
        };
    }

    _preSyncPartState(partId, next, previous, state) {
        super._preSyncPartState(partId, next, previous, state);
        this.#rememberScroll(previous);
    }

    _onRender(context, options) {
        super._onRender(context, options);
        this.#sync();
        this.#restoreScroll();
    }

    _onClose(options) {
        this.#baseline = this.#draft = undefined;
        this.#active = 'Speaker';
        this.#scroll.clear();
        super._onClose(options);
    }

    _attachPartListeners(partId, part, options) {
        super._attachPartListeners(partId, part, options);
        const update = event => this.#edit(event.target);
        part.addEventListener('input', update);
        part.addEventListener('change', update);
        part.querySelector('[role=tablist]').addEventListener('keydown', event => {
            const buttons = [...event.currentTarget.querySelectorAll('[role=tab]')];
            const index = buttons.indexOf(event.target);
            const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: buttons.length - 1 }[event.key];
            if (next == null) return;
            event.preventDefault();
            this.#selectTab(buttons[(next + buttons.length) % buttons.length]);
        });
    }

    #rememberScroll(root) {
        for (const el of root.querySelectorAll('[data-scroll]:not([hidden])')) {
            this.#scroll.set(el.dataset.scroll, [el.scrollLeft, el.scrollTop]);
        }
    }

    #restoreScroll() {
        for (const el of this.element.querySelectorAll('[data-scroll]:not([hidden])')) {
            const [left, top] = this.#scroll.get(el.dataset.scroll) ?? [0, 0];
            el.scrollLeft = left;
            el.scrollTop = top;
        }
    }

    #selectTab(target) {
        this.#rememberScroll(this.element);
        this.#active = target.dataset.panel;
        for (const tab of this.element.querySelectorAll('[role=tab]')) {
            tab.setAttribute('aria-selected', String(tab === target));
            tab.tabIndex = tab === target ? 0 : -1;
        }
        for (const panel of this.element.querySelectorAll('[role=tabpanel]')) {
            panel.hidden = panel.dataset.scroll !== this.#active;
        }
        this.#restoreScroll();
        target.focus({ preventScroll: true });
    }

    #edit(target) {
        if (this.#busy) return;
        const control = target.closest('[name], [data-rgb]');
        if (!control) return;
        const key = control.dataset.rgb || control.name;
        const field = fields.get(key);
        if (!field || !available(field, game)) return;
        let value = field.type === Boolean ? control.checked : field.type(control.value);
        if (control.dataset.rgb) {
            value = replaceRgb(this.#draft[key], value);
            this.element.querySelector('[name="' + key + '"]').value = value;
        }
        if (value === this.#draft[key]) return;
        this.#draft[key] = value;
        if (hexColor.test(field.default)) {
            const valid = hexColor.test(value);
            this.element.querySelector('[name="' + key + '"]').setAttribute('aria-invalid', String(!valid));
            if (valid) this.element.querySelector('[data-rgb="' + key + '"]').value = value.slice(0, 7);
        }
        this.#sync(key);
    }

    #sync(edited) {
        const root = this.element;
        const draft = this.#draft;
        for (const row of root.querySelectorAll('[data-setting]')) {
            const field = fields.get(row.dataset.setting);
            if (edited && ![field.key, field.depends, field.unless].includes(edited)) continue;
            const inactive = disabled(field, draft);
            row.classList.toggle('ccs4-inactive', inactive);
            for (const control of row.querySelectorAll('[name], [data-rgb]')) {
                if (control.disabled !== inactive) control.disabled = inactive;
            }
            if (field.range) {
                const value = draft[field.key];
                row.querySelector('output').textContent = (field.unit === '%' ? Math.round(value * 100) : value) + field.unit;
            }
        }
        const dirty = settings.some(({key}) => draft[key] !== this.#baseline[key]);
        root.querySelector('[data-dirty]').hidden = !dirty;
        root.querySelector('[data-action=save]').disabled = !dirty;
        this.#preview(edited);
    }

    #preview(edited) {
        const preview = this.element.querySelector('[data-preview]');
        const draft = { ...this.#draft };
        for (const field of settings) {
            if (hexColor.test(field.default) && !hexColor.test(draft[field.key])) draft[field.key] = field.default;
        }
        preview.style.setProperty('--ccs4-sample-bg', draft.dropdownBackground);
        preview.style.setProperty('--ccs4-sample-text', draft.dropdownTextColor);
        preview.style.setProperty('--ccs4-sample-outline', draft.dropdownBorderColor);
        preview.style.setProperty('--ccs4-sample-hover', draft.dropdownHoverColor);
        const color = game.user.color?.css || game.user.color?.toString();
        preview.style.setProperty('--ccs4-sample-border', draft.useUserBorder ? color : draft.chatBorderColor);
        preview.style.setProperty('--ccs4-sample-ruby', draft.rubyTextColor);
        preview.style.setProperty('--ccs4-sample-ruby-size', draft.rubyTextSize + 'em');
        preview.querySelector('ruby').hidden = !draft.enableRuby;
        preview.querySelector('[data-sample-list]').hidden = !draft.showSelector;
        if (!edited || portraitKeys.has(edited)) {
            previewPortrait(preview.querySelector('[data-sample-portrait]'), draft, game.user);
        }
    }

    async #save(reset) {
        if (this.#busy) return;
        const invalid = !reset && settings.find(field => hexColor.test(field.default)
            && this.#draft[field.key] !== this.#baseline[field.key] && !hexColor.test(this.#draft[field.key]));
        if (invalid) {
            const input = this.element.querySelector('[name="' + invalid.key + '"]');
            const id = input.closest('[role=tabpanel]').dataset.scroll;
            this.#selectTab(this.element.querySelector('[data-panel="' + id + '"]'));
            input.focus();
            ui.notifications.warn(localize('InvalidColor'));
            return;
        }

        this.#busy = true;
        const content = this.element.querySelector('[data-ccs-settings]');
        content.inert = true;
        try {
            if (reset && !await DialogV2.confirm({
                window: { title: localize('Reset') },
                content: '<p>' + localize('ResetConfirm') + '</p>',
                rejectClose: false
            })) return;
            if (!this.rendered) return;
            const result = await preferences.save(this.#baseline, this.#draft, { reset });
            if (result.conflict) {
                ui.notifications.warn(localize('Conflict'));
                return;
            }
            if (this.rendered) {
                this.#baseline = result.values;
                this.#draft = { ...result.values };
                await this.render();
            }
            ui.notifications.info(localize('Saved'));
        } catch (error) {
            console.error('Character Chat Selector | Settings', error);
            ui.notifications.error(localize('Failed'));
        } finally {
            this.#busy = false;
            content.inert = false;
        }
    }
}
