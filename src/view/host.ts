import type { VaultIndex } from '../core/vault-index';
import type { IconizeBridge } from '../integrations/iconize';
import type { OnixSettings } from '../settings/settings';
import type { MapSurface } from './surface';

/** What the map needs from the plugin. */
export interface OnixHost {
	readonly settings: OnixSettings;
	readonly index: VaultIndex;
	readonly iconize: IconizeBridge;
	/** Stores the settings soon, without redrawing. */
	saveSoon(): void;
	/** Stores the settings and updates every open map. `filters` also rereads the vault. */
	applySettings(change: 'look' | 'filters'): void;
	/** Rereads the vault right away, instead of waiting for it to calm down. */
	reindex(): void;
	openOptions(): void;
	/** Every map on screen, in tabs and inside notes. */
	readonly surfaces: Set<MapSurface>;
	/** Called after the list of saved views changes, so their commands follow. */
	viewsChanged(): void;
}
