import { Menu, Platform, setIcon, setTooltip, Setting } from 'obsidian';
import { hasBalloons } from '../core/properties';
import { t } from '../i18n';
import { PALETTES } from '../render/color';
import { linesOf } from '../render/skins';
import {
	type Align,
	ALIGNMENTS,
	hasColumns,
	LAYOUT_MODES,
	type LayoutMode,
	LINE_STYLES,
	type LineStyle,
	type OnixSettings,
	type SkinName,
	SKINS,
} from '../settings/settings';
import type { Profile } from './profile';

const LAYOUT_ICONS: Record<LayoutMode, string> = {
	mindmap: 'network',
	tree: 'list-tree',
	radial: 'sun',
	organic: 'orbit',
};

const ALIGN_ICONS: Record<Align, string> = {
	free: 'move',
	left: 'align-left',
	center: 'align-center',
	right: 'align-right',
};

const LINE_ICONS: Record<LineStyle, string> = {
	curve: 'spline',
	straight: 'slash',
	metro: 'train-front-tunnel',
	branch: 'sprout',
};

export interface ToolbarActions {
	getLayout(): LayoutMode;
	setLayout(layout: LayoutMode): void;
	search(): void;
	lens(event: MouseEvent): void;
	views(event: MouseEvent): void;
	connections(): void;
	setAlign(align: Align): void;
	/** An option that changes the size of the map was turned on or off. */
	resized(): void;
	expandLevel(): void;
	collapseAll(): void;
	fit(): void;
	tidy(): void;
	/** Only for maps inside a note. */
	openInTab: (() => void) | null;
}

/** Options that are either on or off. */
type Toggle = { [K in keyof OnixSettings]: OnixSettings[K] extends boolean ? K : never }[keyof OnixSettings];

/** Floating buttons, and the appearance panel they open. */
export class Toolbar {
	private readonly layoutButtons = new Map<LayoutMode, HTMLElement>();
	private readonly panel: HTMLElement;
	private readonly panelButton: HTMLElement | null = null;
	private panelLayout: LayoutMode | null = null;
	private readonly paletteChips = new Map<string, HTMLElement>();
	private readonly alignSegments = new Map<Align, HTMLElement>();
	private readonly skinCards = new Map<SkinName, HTMLElement>();
	private readonly lineSegments = new Map<LineStyle, HTMLElement>();
	private readonly lensButton: HTMLElement;
	/** Missing where space is short: there, the menu of lenses has the option. */
	private readonly linksButton: HTMLElement | null = null;
	private readonly alignButton: HTMLButtonElement | null = null;
	private readonly viewsButton: HTMLElement | null = null;
	/** On a phone one button holds all layouts, so the bar fits in a row. */
	private readonly layoutMenuButton: HTMLElement | null = null;

	constructor(
		container: HTMLElement,
		private readonly host: Profile,
		private readonly actions: ToolbarActions,
	) {
		const bar = container.createDiv({ cls: 'onix-toolbar' });
		this.panel = container.createDiv({ cls: 'onix-panel' });
		this.panel.hide();
		const { openInTab } = actions;
		if (openInTab) {
			// A map inside a note keeps only what helps to look around.
			const tools = bar.createDiv({ cls: 'onix-toolbar-group' });
			this.button(tools, 'search', t('toolbar.search'), () => this.actions.search());
			this.lensButton = this.button(tools, 'glasses', t('toolbar.lens'), (event) => this.actions.lens(event));
			this.button(tools, 'maximize', t('toolbar.fit'), () => this.actions.fit());
			this.button(tools, 'arrow-up-right', t('toolbar.open-in-tab'), openInTab);
			this.update();
			return;
		}
		const layouts = bar.createDiv({ cls: 'onix-toolbar-group' });
		if (Platform.isPhone) {
			this.layoutMenuButton = this.button(layouts, 'network', t('toolbar.layout'), (event) =>
				this.openLayouts(event),
			);
		} else {
			for (const layout of LAYOUT_MODES) {
				const button = this.button(layouts, LAYOUT_ICONS[layout], t(`layout.${layout}`), () =>
					this.actions.setLayout(layout),
				);
				this.layoutButtons.set(layout, button);
			}
		}
		const tools = Platform.isPhone ? layouts : bar.createDiv({ cls: 'onix-toolbar-group' });
		this.button(tools, 'search', t('toolbar.search'), () => this.actions.search());
		this.lensButton = this.button(tools, 'glasses', t('toolbar.lens'), (event) => this.actions.lens(event));
		if (!Platform.isPhone) {
			this.linksButton = this.button(tools, 'waypoints', t('links.show'), () => this.actions.connections());
			this.alignButton = this.button(tools, 'magnet', t('align.title'), (event) => this.openAlign(event));
		}
		this.viewsButton = this.button(tools, 'bookmark', t('toolbar.views'), (event) => this.actions.views(event));
		this.button(tools, 'unfold-vertical', t('toolbar.expand'), () => this.actions.expandLevel());
		this.button(tools, 'fold-vertical', t('toolbar.collapse'), () => this.actions.collapseAll());
		this.button(tools, 'maximize', t('toolbar.fit'), () => this.actions.fit());
		this.button(tools, 'wand-2', t('toolbar.tidy'), () => this.actions.tidy());
		this.panelButton = this.button(tools, 'sliders-horizontal', t('toolbar.appearance'), () =>
			this.togglePanel(),
		);
		this.update();
	}

	update(): void {
		const current = this.actions.getLayout();
		for (const [layout, button] of this.layoutButtons) {
			button.toggleClass('is-active', layout === current);
			button.setAttr('aria-pressed', String(layout === current));
		}
		if (this.layoutMenuButton) setIcon(this.layoutMenuButton, LAYOUT_ICONS[current]);
		const { settings, saved } = this.host;
		const isLensOn = settings.lens !== null || settings.progress !== 'off';
		this.lensButton.toggleClass('is-active', isLensOn || (settings.connections && !this.linksButton));
		this.linksButton?.toggleClass('is-active', settings.connections);
		this.linksButton?.setAttr('aria-pressed', String(settings.connections));
		this.viewsButton?.toggleClass('is-active', saved !== null);
		if (this.alignButton) {
			const isOn = settings.align !== 'free' && hasColumns(current);
			setIcon(this.alignButton, isOn ? ALIGN_ICONS[settings.align] : 'magnet');
			this.alignButton.toggleClass('is-active', isOn);
			this.alignButton.disabled = !hasColumns(current);
		}
		// Drawing the panel again would replace the slider being dragged and leave tooltips behind.
		if (this.panel.isShown() && this.panelLayout !== current) this.renderPanel();
		else this.updatePanel();
	}

	closePanel(): boolean {
		if (!this.panel.isShown()) return false;
		this.panel.hide();
		this.panelButton?.removeClass('is-active');
		return true;
	}

	private openLayouts(event: MouseEvent): void {
		const menu = new Menu();
		for (const layout of LAYOUT_MODES) {
			menu.addItem((item) =>
				item
					.setSection('layout')
					.setTitle(t(`layout.${layout}`))
					.setIcon(LAYOUT_ICONS[layout])
					.setChecked(layout === this.actions.getLayout())
					.onClick(() => this.actions.setLayout(layout)),
			);
		}
		if (hasColumns(this.actions.getLayout())) this.addAlignments(menu);
		menu.showAtMouseEvent(event);
	}

	private openAlign(event: MouseEvent): void {
		const menu = new Menu();
		this.addAlignments(menu);
		menu.showAtMouseEvent(event);
	}

	private addAlignments(menu: Menu): void {
		menu.addItem((item) => item.setSection('align').setTitle(t('align.title')).setIsLabel(true));
		for (const align of ALIGNMENTS) {
			menu.addItem((item) =>
				item
					.setSection('align')
					.setTitle(t(`align.${align}`))
					.setIcon(ALIGN_ICONS[align])
					.setChecked(align === this.host.settings.align)
					.onClick(() => this.actions.setAlign(align)),
			);
		}
	}

	private togglePanel(): void {
		if (this.closePanel()) return;
		this.renderPanel();
		this.panel.show();
		this.panelButton?.addClass('is-active');
	}

	private button(parent: HTMLElement, icon: string, label: string, onClick: (event: MouseEvent) => void): HTMLButtonElement {
		const button = parent.createEl('button', { cls: 'clickable-icon onix-button', attr: { type: 'button' } });
		setIcon(button, icon);
		setTooltip(button, label, { placement: 'left' });
		button.addEventListener('click', onClick);
		return button;
	}

	private renderPanel(): void {
		const { panel, host } = this;
		const { settings } = host;
		panel.empty();
		this.panelLayout = this.actions.getLayout();
		this.paletteChips.clear();
		this.alignSegments.clear();
		this.skinCards.clear();
		this.lineSegments.clear();

		const skins = panel.createDiv({ cls: 'onix-skins' });
		for (const skin of SKINS) {
			const card = skins.createEl('button', { cls: `onix-skin is-${skin}`, attr: { type: 'button' } });
			const sample = card.createDiv({ cls: 'onix-skin-sample' });
			sample.createSpan();
			sample.createSpan();
			card.createDiv({ cls: 'onix-skin-name', text: t(`skin.${skin}`) });
			this.skinCards.set(skin, card);
			card.addEventListener('click', () => {
				settings.skin = skin;
				host.applySettings('look');
				this.updatePanel();
			});
		}

		const palettes = panel.createDiv({ cls: 'onix-palettes' });
		for (const [name, colors] of Object.entries(PALETTES)) {
			const chip = palettes.createEl('button', { cls: 'onix-palette', attr: { type: 'button' } });
			this.paletteChips.set(name, chip);
			setTooltip(chip, name.charAt(0).toUpperCase() + name.slice(1));
			for (const color of colors.slice(0, 4)) {
				chip.createSpan().setCssProps({ '--onix-color': color });
			}
			chip.addEventListener('click', () => {
				settings.palette = name;
				host.applySettings('look');
				this.updatePanel();
			});
		}

		const segments = <T extends string>(
			label: string,
			options: T[],
			icons: Record<T, string>,
			nameOf: (option: T) => string,
			buttons: Map<T, HTMLElement>,
			onPick: (option: T) => void,
		) => {
			const group = new Setting(panel).setName(label).controlEl.createDiv({ cls: 'onix-segments' });
			for (const option of options) {
				const button = group.createEl('button', { cls: 'clickable-icon onix-button', attr: { type: 'button' } });
				setIcon(button, icons[option]);
				setTooltip(button, nameOf(option));
				buttons.set(option, button);
				button.addEventListener('click', () => onPick(option));
			}
		};
		segments(t('lines.title'), LINE_STYLES, LINE_ICONS, (style) => t(`lines.${style}`), this.lineSegments, (style) => {
			// The usual line of the skin is not a choice, so the next skin can bring its own.
			settings.lines = style === linesOf({ skin: settings.skin, lines: 'auto' }) ? 'auto' : style;
			host.applySettings('look');
			this.updatePanel();
		});
		if (hasColumns(this.actions.getLayout())) {
			segments(t('align.title'), ALIGNMENTS, ALIGN_ICONS, (align) => t(`align.${align}`), this.alignSegments, (align) =>
				this.actions.setAlign(align),
			);
		}

		const slider = (
			label: string,
			key: 'spacing' | 'nodeSize' | 'textSize' | 'bounce',
			min: number,
			max: number,
		) =>
			new Setting(panel).setName(label).addSlider((control) =>
				control
					.setLimits(min, max, 0.05)
					.setValue(settings[key])
					.setInstant(true)
					.onChange((value) => {
						settings[key] = value;
						host.applySettings('look');
					}),
			);
		slider(t('panel.spacing'), 'spacing', 0.6, 2);
		slider(t('panel.node-size'), 'nodeSize', 0.6, 1.8);
		slider(t('panel.text-size'), 'textSize', 0.7, 1.6);
		slider(t('panel.bounce'), 'bounce', 0, 1);

		const toggle = (
			label: string,
			key: Toggle,
			change: 'look' | 'filters',
			isResizing = false,
		) =>
			new Setting(panel).setName(label).addToggle((control) =>
				control.setValue(settings[key]).onChange((value) => {
					settings[key] = value;
					host.applySettings(change);
					if (isResizing) this.actions.resized();
				}),
			);
		toggle(t('panel.regions'), 'regions', 'look');
		toggle(t('panel.size-by-count'), 'sizeByCount', 'look', true);
		toggle(t('panel.covers'), 'covers', 'look', true);
		toggle(t('panel.sparks'), 'sparks', 'look');
		if (hasBalloons(settings)) toggle(t('panel.balloons'), 'balloonPinned', 'look', true);
		toggle(t('panel.notes'), 'showNotes', 'filters');
		toggle(t('panel.attachments'), 'showAttachments', 'filters');
		if (!Platform.isPhone) toggle(t('panel.minimap'), 'showMinimap', 'look');
		if (host.iconize.available) toggle(t('panel.icons'), 'useIconize', 'look');

		panel
			.createEl('button', { cls: 'onix-panel-more', text: t('panel.more'), attr: { type: 'button' } })
			.addEventListener('click', () => host.openOptions());
		this.updatePanel();
	}

	private updatePanel(): void {
		const { settings } = this.host;
		const { palette, align, skin } = settings;
		const lines = linesOf(settings);
		for (const [name, chip] of this.paletteChips) chip.toggleClass('is-active', name === palette);
		const mark = <T extends string>(buttons: Map<T, HTMLElement>, current: T) => {
			for (const [name, button] of buttons) {
				button.toggleClass('is-active', name === current);
				button.setAttr('aria-pressed', String(name === current));
			}
		};
		mark(this.alignSegments, align);
		mark(this.lineSegments, lines);
		mark(this.skinCards, skin);
	}
}
