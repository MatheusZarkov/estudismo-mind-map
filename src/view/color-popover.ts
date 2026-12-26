import { setIcon, setTooltip } from 'obsidian';
import { t } from '../i18n';
import { SWATCHES } from '../render/color';

export interface ColorRequest {
	/** Position inside the container, in pixels. */
	x: number;
	y: number;
	current: string | null;
	onPick: (color: string | null) => void;
}

/** Swatches shown next to a node. */
export class ColorPopover {
	private element: HTMLElement | null = null;

	constructor(private readonly container: HTMLElement) {}

	close(): boolean {
		if (!this.element) return false;
		this.element.remove();
		this.element = null;
		return true;
	}

	open({ x, y, current, onPick }: ColorRequest): void {
		this.close();
		const element = this.container.createDiv({ cls: 'onix-colors', attr: { role: 'dialog' } });
		this.element = element;
		const grid = element.createDiv({ cls: 'onix-swatches' });
		for (const color of SWATCHES) {
			const swatch = grid.createEl('button', {
				cls: 'onix-swatch',
				attr: { type: 'button', 'aria-label': color },
			});
			swatch.setCssProps({ '--onix-color': color });
			swatch.toggleClass('is-active', current?.toLowerCase() === color);
			swatch.addEventListener('click', () => {
				onPick(color);
				this.close();
			});
		}
		const footer = element.createDiv({ cls: 'onix-colors-footer' });
		const custom = footer.createEl('input', { attr: { type: 'color', value: current ?? '#7c6cf2' } });
		setTooltip(custom, t('color.custom'));
		custom.addEventListener('input', () => onPick(custom.value));
		const reset = footer.createEl('button', { cls: 'onix-colors-reset', attr: { type: 'button' } });
		setIcon(reset.createSpan(), 'rotate-ccw');
		reset.createSpan({ text: t('color.reset') });
		reset.addEventListener('click', () => {
			onPick(null);
			this.close();
		});

		const left = Math.max(8, Math.min(x, this.container.clientWidth - element.offsetWidth - 8));
		const top = Math.max(8, Math.min(y, this.container.clientHeight - element.offsetHeight - 8));
		element.setCssStyles({ left: `${left}px`, top: `${top}px` });
	}
}
