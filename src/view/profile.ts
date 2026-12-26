import type { App } from 'obsidian';
import { VaultIndex } from '../core/vault-index';
import type { IconizeBridge } from '../integrations/iconize';
import { type Look, LOOK_KEYS, type OnixSettings, type SavedView } from '../settings/settings';
import type { OnixHost } from './host';
import type { MapSurface } from './surface';

/** Copies the options that a saved view remembers. */
export function lookOf(settings: OnixSettings): Look {
	return structuredClone(Object.fromEntries(LOOK_KEYS.map((key) => [key, settings[key]]))) as unknown as Look;
}

/**
 * The plugin as one map sees it. A plain map shares the options of the plugin. A saved view, or
 * a map inside a note, puts its own filters and colors on top, so it never changes other maps.
 */
export class Profile implements OnixHost {
	settings: OnixSettings;
	index: VaultIndex;
	/** Saved view on screen. */
	saved: SavedView | null = null;
	private isLayered = false;

	constructor(
		private readonly app: App,
		private readonly base: OnixHost,
		private readonly refresh: () => void,
	) {
		this.settings = base.settings;
		this.index = base.index;
	}

	get iconize(): IconizeBridge {
		return this.base.iconize;
	}

	get surfaces(): Set<MapSurface> {
		return this.base.surfaces;
	}

	/** Goes back to the options shared by every map. */
	share(): void {
		this.saved = null;
		this.isLayered = false;
		this.settings = this.base.settings;
		this.index = this.base.index;
	}

	/** Puts options on top of the shared ones. Whatever is not listed keeps following them. */
	layer(options: Partial<OnixSettings>, saved: SavedView | null = null): void {
		this.saved = saved;
		this.isLayered = true;
		// Inheriting instead of copying keeps later changes to the shared options visible here.
		const settings = Object.create(this.base.settings) as OnixSettings;
		this.settings = Object.assign(settings, structuredClone(options));
		this.index = new VaultIndex(this.app, this.settings);
		if (this.base.index.isReady) this.index.rebuild();
	}

	/** Whether the saved view on screen looks different from what was stored. */
	hasChanges(layout: string, root: string): boolean {
		const { saved } = this;
		if (!saved) return false;
		return (
			saved.layout !== layout ||
			saved.root !== root ||
			JSON.stringify(lookOf(this.settings)) !== JSON.stringify(lookOf({ ...this.base.settings, ...saved.look }))
		);
	}

	/** The plugin read the vault again. */
	follow(): void {
		if (this.isLayered) this.index.rebuild();
	}

	saveSoon(): void {
		this.base.saveSoon();
	}

	applySettings(change: 'look' | 'filters'): void {
		if (!this.isLayered || change === 'look') {
			this.base.applySettings(change);
			return;
		}
		this.index.rebuild();
		this.refresh();
	}

	reindex(): void {
		this.base.reindex();
	}

	openOptions(): void {
		this.base.openOptions();
	}

	viewsChanged(): void {
		this.base.viewsChanged();
	}
}
