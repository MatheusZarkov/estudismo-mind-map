import { setIcon, setTooltip } from 'obsidian';
import type { LinkReading } from '../core/links';
import { t } from '../i18n';

/** Notes lit up from the panel. Everything else fades. */
export type LinkSpotlight = 'linked' | 'unlinked';

export interface LinksPanelActions {
	close(): void;
	spotlight(kind: LinkSpotlight | null): void;
}

/** Counts links and loose notes, and lights up one of the two groups. */
export class LinksPanel {
	private readonly root: HTMLElement;
	private shown: LinkReading | null = null;
	private picked: LinkSpotlight | null = null;

	constructor(
		container: HTMLElement,
		private readonly actions: LinksPanelActions,
	) {
		this.root = container.createDiv({ cls: 'onix-legend onix-links' });
		this.root.hide();
	}

	update(reading: LinkReading | null, picked: LinkSpotlight | null): void {
		if (reading === this.shown && picked === this.picked) return;
		this.shown = reading;
		this.picked = picked;
		this.root.toggle(reading !== null);
		if (reading) this.render(reading);
	}

	private render(reading: LinkReading): void {
		const { root, actions, picked } = this;
		root.empty();
		const header = root.createDiv({ cls: 'onix-legend-header' });
		const title = header.createDiv({ cls: 'onix-links-title' });
		setIcon(title.createSpan(), 'waypoints');
		title.createSpan({ text: t('links.title') });
		title.createSpan({ cls: 'onix-legend-count', text: String(reading.pairs.length) });
		const close = header.createEl('button', { cls: 'clickable-icon', attr: { type: 'button' } });
		setIcon(close, 'x');
		setTooltip(close, t('links.hide'));
		close.addEventListener('click', () => actions.close());

		const list = root.createDiv({ cls: 'onix-legend-list' });
		for (const kind of ['linked', 'unlinked'] as const) {
			const isPicked = kind === picked;
			const row = list.createDiv({ cls: 'onix-legend-row' });
			row.toggleClass('is-active', isPicked);
			row.createSpan({ cls: `onix-links-mark is-${kind}` });
			const label = row.createEl('button', { cls: 'onix-legend-label', attr: { type: 'button' } });
			label.setAttr('aria-pressed', String(isPicked));
			label.createSpan({ text: t(`links.${kind}`) });
			label.createSpan({ cls: 'onix-legend-count', text: String(reading[kind]) });
			setTooltip(label, t(`links.${kind}.desc`), { placement: 'right' });
			label.addEventListener('click', () => actions.spotlight(isPicked ? null : kind));
		}
	}
}
