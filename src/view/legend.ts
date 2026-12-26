import { Platform, setIcon, setTooltip } from 'obsidian';
import type { LensGroup, LensReading } from '../core/lens';
import { t, type TextKey } from '../i18n';
import type { Point } from './camera';

export interface LegendActions {
	change(event: MouseEvent): void;
	close(): void;
	/** Lights up one group, or everything again. */
	spotlight(id: string | null): void;
	recolor(id: string, color: string, point: Point): void;
}

export function groupKey(group: LensGroup): string {
	return `${group.role}:${group.id}`;
}

function groupLabel(group: LensGroup): string {
	if (group.role === 'value') return group.label;
	return t(`lens.${group.role === 'period' ? group.id : group.role}` as TextKey);
}

/** Says what each color of the lens means, and lights up one group at a time. */
export class Legend {
	private readonly root: HTMLElement;
	private shown: LensReading | null = null;
	private picked: string | null = null;
	/** On a phone the list would cover the map, so it starts folded. */
	private isFolded = Platform.isPhone;

	constructor(
		parent: HTMLElement,
		private readonly container: HTMLElement,
		private readonly actions: LegendActions,
	) {
		this.root = parent.createDiv({ cls: 'onix-legend' });
		this.root.hide();
	}

	update(reading: LensReading | null, picked: string | null): void {
		if (reading === this.shown && picked === this.picked) return;
		this.shown = reading;
		this.picked = picked;
		this.root.toggle(reading !== null);
		if (reading) this.render(reading);
	}

	private render(reading: LensReading): void {
		const { root, actions } = this;
		root.empty();
		root.toggleClass('is-folded', this.isFolded);
		const { lens } = reading;
		const header = root.createDiv({ cls: 'onix-legend-header' });
		const title = header.createEl('button', { cls: 'onix-legend-title', attr: { type: 'button' } });
		setIcon(title.createSpan(), 'glasses');
		title.createSpan({ text: lens.kind === 'property' ? lens.key : t(`lens.${lens.kind}`) });
		setTooltip(title, t('lens.change'));
		title.addEventListener('click', (event) => actions.change(event));

		const fold = header.createEl('button', { cls: 'clickable-icon', attr: { type: 'button' } });
		setIcon(fold, this.isFolded ? 'chevron-up' : 'chevron-down');
		setTooltip(fold, t(this.isFolded ? 'lens.unfold' : 'lens.fold'));
		fold.addEventListener('click', () => {
			this.isFolded = !this.isFolded;
			this.render(reading);
		});
		const close = header.createEl('button', { cls: 'clickable-icon', attr: { type: 'button' } });
		setIcon(close, 'x');
		setTooltip(close, t('lens.off'));
		close.addEventListener('click', () => actions.close());
		if (this.isFolded) return;

		const list = root.createDiv({ cls: 'onix-legend-list' });
		for (const group of reading.groups) {
			if (group.count === 0) continue;
			const key = groupKey(group);
			const row = list.createDiv({ cls: 'onix-legend-row' });
			row.toggleClass('is-active', key === this.picked);
			const swatch = row.createEl(group.role === 'value' ? 'button' : 'span', { cls: 'onix-legend-color' });
			swatch.setCssProps({ '--onix-color': group.color, '--onix-strength': String(Math.max(group.dim, 0.35)) });
			if (group.role === 'value') {
				swatch.setAttr('type', 'button');
				setTooltip(swatch, t('lens.recolor'));
				swatch.addEventListener('click', () => {
					const box = swatch.getBoundingClientRect();
					const origin = this.container.getBoundingClientRect();
					actions.recolor(group.id, group.color, { x: box.right - origin.left + 10, y: box.top - origin.top - 60 });
				});
			}
			const label = row.createEl('button', { cls: 'onix-legend-label', attr: { type: 'button' } });
			label.setAttr('aria-pressed', String(key === this.picked));
			label.createSpan({ text: groupLabel(group) });
			label.createSpan({ cls: 'onix-legend-count', text: String(group.count) });
			label.addEventListener('click', () => {
				this.picked = key === this.picked ? null : key;
				this.render(reading);
				actions.spotlight(this.picked);
			});
		}
	}
}
