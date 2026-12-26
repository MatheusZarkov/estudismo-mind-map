import { type App, MarkdownRenderChild } from 'obsidian';
import { t } from '../i18n';
import type { OnixSettings } from '../settings/settings';
import { parseEmbed } from './embed-options';
import type { OnixHost } from './host';
import { type MapState, MapSurface } from './surface';

/** A map inside a note. Exploring it changes nothing outside: positions and filters stay here. */
export class MapEmbed extends MarkdownRenderChild {
	constructor(
		containerEl: HTMLElement,
		private readonly app: App,
		private readonly host: OnixHost,
		private readonly source: string,
		private readonly openInTab: (state: MapState) => void,
	) {
		super(containerEl);
	}

	override onload(): void {
		const { containerEl, host } = this;
		const options = parseEmbed(this.source);
		const saved = options.view
			? host.settings.views.find((view) => view.name.toLowerCase() === options.view?.toLowerCase())
			: undefined;
		if (options.view && !saved) {
			containerEl.createDiv({ cls: 'onix-embed-missing', text: t('embed.missing', { name: options.view }) });
			return;
		}
		if (options.folder && !this.app.vault.getFolderByPath(options.folder)) {
			containerEl.createDiv({ cls: 'onix-embed-missing', text: t('embed.no-folder', { name: options.folder }) });
			return;
		}
		const frame = containerEl.createDiv({ cls: 'onix-embed' });
		frame.setCssStyles({ height: `${options.height}px` });
		const surface = new MapSurface(
			this.app,
			frame,
			{
				leaf: null,
				isEmbedded: true,
				changed: () => undefined,
				titleChanged: () => undefined,
				expand: () => this.openInTab({ ...surface.getState(), ...(saved ? { view: saved.id } : {}) }),
			},
			host,
		);
		const own: Partial<OnixSettings> = { ...(saved?.look ?? {}), pins: structuredClone(host.settings.pins) };
		if (options.lens) own.lens = options.lens;
		if (options.connections !== null) own.connections = options.connections;
		if (options.depth) own.initialDepth = options.depth;
		surface.layer(own);

		const state: MapState = {};
		const root = options.folder ?? saved?.root;
		const layout = options.layout ?? saved?.layout;
		if (root) state.root = root;
		if (layout) state.layout = layout;
		if (saved && !options.folder && !options.depth) state.expanded = saved.expanded;
		surface.setState(state);
		this.addChild(surface);
	}
}
