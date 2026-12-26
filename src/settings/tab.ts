import { type App, PluginSettingTab, type Setting, type SettingDefinitionItem } from 'obsidian';
import { createRule } from '../core/rules';
import { t } from '../i18n';
import { getPropertyNames, getPropertyValues, openSettingsTab } from '../integrations/internals';
import type MindMapPlugin from '../main';
import { PALETTES, SWATCHES, THEME_PALETTE } from '../render/color';
import { renderRule } from './rule-row';
import { ALIGNMENTS, backdropOf, LAYOUT_MODES, LINE_STYLES, type OnixSettings, SKINS } from './settings';
import { TextSuggest } from './suggest';

type Key = keyof OnixSettings;

/** Options that change which items are on the map, not just how they look. */
const FILTER_KEYS = new Set<string>([
	'showNotes',
	'showAttachments',
	'showEmptyFolders',
	'respectExcluded',
	'sort',
	'progress',
	'progressKey',
	'progressDone',
] satisfies Key[]);

export class OnixSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly plugin: MindMapPlugin,
	) {
		super(app, plugin);
		this.icon = 'network';
	}

	override getControlValue(key: string): unknown {
		return key === 'backdrop' ? backdropOf(this.plugin.settings) : this.plugin.settings[key as Key];
	}

	override setControlValue(key: string, value: unknown): void {
		const { settings } = this.plugin;
		Object.assign(settings, { [key]: value });
		if (key === 'backdrop') settings.backdropSkin = settings.skin;
		this.plugin.applySettings(FILTER_KEYS.has(key) ? 'filters' : 'look');
		// Each look has a background of its own to show in the list.
		if (key === 'skin') this.update();
	}

	/** A text option that suggests what already exists in the vault. */
	private suggest(
		setting: Setting,
		key: 'progressKey' | 'progressDone' | 'balloonKeys',
		options: () => string[],
		{ isList = false, placeholder = '', isDisabled = false } = {},
	): void {
		setting.addText((text) => {
			const update = (value: string) => this.setControlValue(key, value);
			text
				.setPlaceholder(placeholder)
				.setValue(this.plugin.settings[key])
				.setDisabled(isDisabled)
				.onChange(update);
			new TextSuggest(this.app, text.inputEl, options, update, isList);
		});
	}

	override getSettingDefinitions(): SettingDefinitionItem<Key>[] {
		const { plugin } = this;
		const { settings } = plugin;
		const layouts = Object.fromEntries(LAYOUT_MODES.map((mode) => [mode, t(`layout.${mode}`)]));
		const palettes: Record<string, string> = { [THEME_PALETTE]: t('settings.palette.theme') };
		for (const name of Object.keys(PALETTES)) palettes[name] = name.charAt(0).toUpperCase() + name.slice(1);
		const hasIconize = plugin.iconize.available;
		const chosenColors = Object.keys(settings.nodeColors).length;

		return [
			{
				name: t('settings.layout'),
				desc: t('settings.layout.desc'),
				control: { type: 'dropdown', key: 'layout', options: layouts },
			},
			{
				name: t('settings.open-mode'),
				desc: t('settings.open-mode.desc'),
				control: {
					type: 'dropdown',
					key: 'openMode',
					options: {
						tab: t('settings.open-mode.tab'),
						split: t('settings.open-mode.split'),
						same: t('settings.open-mode.same'),
					},
				},
			},
			{
				name: t('settings.initial-depth'),
				desc: t('settings.initial-depth.desc'),
				control: { type: 'slider', key: 'initialDepth', min: 1, max: 5, step: 1 },
			},
			{
				name: t('settings.preview'),
				desc: t('settings.preview.desc'),
				render: (setting) => {
					setting.addButton((button) =>
						button
							.setButtonText(t('settings.preview.button'))
							.onClick(() => openSettingsTab(this.app, 'page-preview')),
					);
				},
			},
			{
				type: 'list',
				heading: t('settings.filters'),
				emptyState: t('settings.filters.empty'),
				addItem: {
					name: t('settings.filters.add'),
					action: () => {
						settings.exclude.push(createRule());
						plugin.saveSoon();
						this.update();
					},
				},
				onDelete: (index) => {
					settings.exclude.splice(index, 1);
					plugin.applySettings('filters');
					this.update();
				},
				items: settings.exclude.map((rule) => ({
					name: t('settings.filters'),
					searchable: false,
					render: (setting) => renderRule(this.app, setting, rule, () => plugin.applySettings('filters')),
				})),
			},
			{
				type: 'group',
				heading: t('settings.content'),
				items: [
					{
						name: t('settings.show-notes'),
						desc: t('settings.show-notes.desc'),
						control: { type: 'toggle', key: 'showNotes' },
					},
					{
						name: t('settings.show-attachments'),
						desc: t('settings.show-attachments.desc'),
						control: { type: 'toggle', key: 'showAttachments' },
					},
					{
						name: t('settings.show-empty'),
						desc: t('settings.show-empty.desc'),
						control: { type: 'toggle', key: 'showEmptyFolders' },
					},
					{
						name: t('settings.respect-excluded'),
						desc: t('settings.respect-excluded.desc'),
						control: { type: 'toggle', key: 'respectExcluded' },
					},
					{
						name: t('settings.sort'),
						desc: t('settings.sort.desc'),
						control: {
							type: 'dropdown',
							key: 'sort',
							options: {
								name: t('settings.sort.name'),
								modified: t('settings.sort.modified'),
								created: t('settings.sort.created'),
								count: t('settings.sort.count'),
							},
						},
					},
					{
						name: t('settings.chunk'),
						desc: t('settings.chunk.desc'),
						control: { type: 'slider', key: 'chunk', min: 5, max: 100, step: 5 },
					},
				],
			},
			{
				type: 'group',
				heading: t('settings.balloons'),
				items: [
					{
						name: t('settings.balloon-keys'),
						desc: t('settings.balloon-keys.desc'),
						render: (setting) => {
							setting.setDisabled(settings.balloonAll);
							this.suggest(setting, 'balloonKeys', () => getPropertyNames(this.app), {
								isList: true,
								placeholder: t('settings.balloon-keys.example'),
								isDisabled: settings.balloonAll,
							});
						},
					},
					{
						name: t('settings.balloon-all'),
						desc: t('settings.balloon-all.desc'),
						render: (setting) => {
							setting.addToggle((toggle) =>
								toggle.setValue(settings.balloonAll).onChange((value) => {
									this.setControlValue('balloonAll', value);
									this.update();
								}),
							);
						},
					},
					{
						name: t('settings.balloon-pinned'),
						desc: t('settings.balloon-pinned.desc'),
						control: { type: 'toggle', key: 'balloonPinned' },
					},
				],
			},
			{
				type: 'group',
				heading: t('progress.title'),
				items: [
					{
						name: t('settings.progress'),
						desc: t('settings.progress.desc'),
						render: (setting) => {
							setting.addDropdown((dropdown) =>
								dropdown
									.addOptions({
										off: t('progress.off'),
										tasks: t('progress.tasks'),
										property: t('settings.progress.property'),
									})
									.setValue(settings.progress)
									.onChange((value) => {
										this.setControlValue('progress', value);
										this.update();
									}),
							);
						},
					},
					{
						name: t('rule.key'),
						visible: settings.progress === 'property',
						render: (setting) => this.suggest(setting, 'progressKey', () => getPropertyNames(this.app)),
					},
					{
						name: t('settings.progress-done'),
						desc: t('settings.progress-done.desc'),
						visible: settings.progress === 'property',
						render: (setting) =>
							this.suggest(setting, 'progressDone', () => getPropertyValues(this.app, settings.progressKey)),
					},
				],
			},
			{
				type: 'list',
				heading: t('settings.views'),
				emptyState: t('settings.views.empty'),
				onReorder: (from, to) => {
					const [moved] = settings.views.splice(from, 1);
					if (moved) settings.views.splice(to, 0, moved);
					plugin.viewsChanged();
				},
				onDelete: (index) => {
					settings.views.splice(index, 1);
					plugin.viewsChanged();
					this.update();
				},
				items: settings.views.map((view) => ({
					name: view.name,
					searchable: false,
					render: (setting) => {
						setting.addText((text) =>
							text.setValue(view.name).onChange((value) => {
								if (!value.trim()) return;
								view.name = value.trim();
								plugin.viewsChanged();
							}),
						);
					},
				})),
			},
			{
				type: 'group',
				heading: t('settings.icons'),
				items: [
					{
						name: t('settings.use-iconize'),
						desc: hasIconize ? t('settings.use-iconize.desc') : t('settings.use-iconize.missing'),
						control: { type: 'toggle', key: 'useIconize', disabled: () => !plugin.iconize.available },
					},
					{
						name: t('settings.use-iconize-colors'),
						desc: t('settings.use-iconize-colors.desc'),
						control: { type: 'toggle', key: 'useIconizeColors', disabled: () => !plugin.iconize.available },
					},
					{
						name: t('settings.default-icons'),
						desc: t('settings.default-icons.desc'),
						control: { type: 'toggle', key: 'defaultIcons' },
					},
					{
						name: t('settings.palette'),
						desc: t('settings.palette.desc'),
						control: { type: 'dropdown', key: 'palette', options: palettes },
					},
					{
						name: t('settings.inherit-color'),
						desc: t('settings.inherit-color.desc'),
						control: { type: 'toggle', key: 'inheritColor' },
					},
					{
						name: t('settings.clear-colors'),
						desc: t('settings.clear-colors.desc', { count: chosenColors }),
						visible: chosenColors > 0,
						render: (setting) => {
							setting.addButton((button) =>
								button.setButtonText(t('settings.clear-colors.button')).onClick(() => {
									settings.nodeColors = {};
									plugin.applySettings('look');
									this.update();
								}),
							);
						},
					},
				],
			},
			{
				type: 'list',
				heading: t('settings.color-rules'),
				emptyState: t('settings.color-rules.empty'),
				addItem: {
					name: t('settings.color-rules.add'),
					action: () => {
						const color = SWATCHES[(settings.colorRules.length * 5) % SWATCHES.length] ?? '#7c6cf2';
						settings.colorRules.push({ ...createRule(), color });
						plugin.saveSoon();
						this.update();
					},
				},
				// The first matching rule wins, so the order matters.
				onReorder: (from, to) => {
					const [moved] = settings.colorRules.splice(from, 1);
					if (moved) settings.colorRules.splice(to, 0, moved);
					plugin.applySettings('look');
				},
				onDelete: (index) => {
					settings.colorRules.splice(index, 1);
					plugin.applySettings('look');
					this.update();
				},
				items: settings.colorRules.map((rule) => ({
					name: t('settings.color-rules'),
					searchable: false,
					render: (setting) => renderRule(this.app, setting, rule, () => plugin.applySettings('look')),
				})),
			},
			{
				type: 'group',
				heading: t('settings.appearance'),
				items: [
					{
						name: t('skin.title'),
						desc: t('skin.desc'),
						control: {
							type: 'dropdown',
							key: 'skin',
							options: Object.fromEntries(SKINS.map((skin) => [skin, t(`skin.${skin}`)])),
						},
					},
					{
						name: t('lines.title'),
						desc: t('lines.desc'),
						control: {
							type: 'dropdown',
							key: 'lines',
							options: {
								auto: t('settings.from-skin'),
								...Object.fromEntries(LINE_STYLES.map((style) => [style, t(`lines.${style}`)])),
							},
						},
					},
					{
						name: t('settings.node-style'),
						desc: t('settings.node-style.desc'),
						control: {
							type: 'dropdown',
							key: 'nodeStyle',
							options: {
								auto: t('settings.node-style.auto'),
								pill: t('settings.node-style.pill'),
								orb: t('settings.node-style.orb'),
							},
						},
					},
					{
						name: t('settings.backdrop'),
						desc: t('settings.backdrop.desc'),
						control: {
							type: 'dropdown',
							key: 'backdrop',
							options: {
								auto: t('settings.from-skin'),
								none: t('settings.backdrop.none'),
								dots: t('settings.backdrop.dots'),
								grid: t('settings.backdrop.grid'),
							},
						},
					},
					{
						name: t('panel.regions'),
						desc: t('settings.regions.desc'),
						control: { type: 'toggle', key: 'regions' },
					},
					{
						name: t('panel.size-by-count'),
						desc: t('settings.size-by-count.desc'),
						control: { type: 'toggle', key: 'sizeByCount' },
					},
					{
						name: t('panel.covers'),
						desc: t('settings.covers.desc'),
						render: (setting) => {
							setting.addToggle((toggle) =>
								toggle.setValue(settings.covers).onChange((value) => {
									this.setControlValue('covers', value);
									this.update();
								}),
							);
						},
					},
					{
						name: t('settings.cover-keys'),
						desc: t('settings.cover-keys.desc'),
						visible: settings.covers,
						render: (setting) => {
							setting.addText((text) =>
								text.setValue(settings.coverKeys).onChange((value) => this.setControlValue('coverKeys', value)),
							);
						},
					},
					{
						name: t('settings.web-covers'),
						desc: t('settings.web-covers.desc'),
						visible: settings.covers,
						control: { type: 'toggle', key: 'webCovers' },
					},
					{
						name: t('panel.spacing'),
						control: { type: 'slider', key: 'spacing', min: 0.6, max: 2, step: 0.05 },
					},
					{
						name: t('panel.node-size'),
						control: { type: 'slider', key: 'nodeSize', min: 0.6, max: 1.8, step: 0.05 },
					},
					{
						name: t('panel.text-size'),
						control: { type: 'slider', key: 'textSize', min: 0.7, max: 1.6, step: 0.05 },
					},
					{
						name: t('settings.link-width'),
						control: { type: 'slider', key: 'linkWidth', min: 0.4, max: 2.5, step: 0.1 },
					},
					{
						name: t('settings.max-label'),
						desc: t('settings.max-label.desc'),
						control: { type: 'slider', key: 'maxLabel', min: 100, max: 600, step: 20 },
					},
					{
						name: t('settings.label-fade'),
						desc: t('settings.label-fade.desc'),
						control: { type: 'slider', key: 'labelFade', min: 1, max: 12, step: 0.5 },
					},
					{
						name: t('align.title'),
						desc: t('align.desc'),
						control: {
							type: 'dropdown',
							key: 'align',
							options: Object.fromEntries(ALIGNMENTS.map((align) => [align, t(`align.${align}`)])),
						},
					},
					{
						name: t('settings.columns'),
						desc: t('settings.columns.desc'),
						control: { type: 'toggle', key: 'columns' },
					},
					{
						name: t('settings.show-counts'),
						desc: t('settings.show-counts.desc'),
						control: { type: 'toggle', key: 'showCounts' },
					},
					{
						name: t('settings.show-minimap'),
						control: { type: 'toggle', key: 'showMinimap' },
					},
				],
			},
			{
				type: 'group',
				heading: t('settings.motion'),
				items: [
					{
						name: t('panel.bounce'),
						desc: t('settings.bounce.desc'),
						control: { type: 'slider', key: 'bounce', min: 0, max: 1, step: 0.05 },
					},
					{
						name: t('panel.sparks'),
						desc: t('settings.sparks.desc'),
						control: { type: 'toggle', key: 'sparks' },
					},
					{
						name: t('settings.idle-motion'),
						desc: t('settings.idle-motion.desc'),
						control: { type: 'toggle', key: 'idleMotion' },
					},
					{
						name: t('settings.hover-focus'),
						desc: t('settings.hover-focus.desc'),
						control: { type: 'toggle', key: 'hoverFocus' },
					},
					{
						name: t('settings.keep-in-view'),
						desc: t('settings.keep-in-view.desc'),
						control: { type: 'toggle', key: 'keepInView' },
					},
					{
						name: t('settings.follow-active'),
						desc: t('settings.follow-active.desc'),
						control: { type: 'toggle', key: 'followActive' },
					},
					{
						name: t('settings.links-on-hover'),
						desc: t('settings.links-on-hover.desc'),
						control: { type: 'toggle', key: 'showLinksOnHover' },
					},
					{
						name: t('settings.wheel'),
						desc: t('settings.wheel.desc'),
						control: {
							type: 'dropdown',
							key: 'wheel',
							options: { zoom: t('settings.wheel.zoom'), pan: t('settings.wheel.pan') },
						},
					},
					{
						name: t('settings.editing'),
						desc: t('settings.editing.desc'),
						control: { type: 'toggle', key: 'editing' },
					},
					{
						name: t('settings.shift-move'),
						desc: t('settings.shift-move.desc'),
						control: { type: 'toggle', key: 'shiftDragMoves' },
					},
				],
			},
		];
	}
}
