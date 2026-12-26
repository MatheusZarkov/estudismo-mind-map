import { ItemView, Scope, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';
import { refreshTabTitle } from '../integrations/internals';
import type { OnixHost } from './host';
import { MapSurface } from './surface';

/** Still the first name of the plugin, so tabs that were open before the change come back. */
export const VIEW_TYPE = 'onixgraph-view';

/** A tab with the map. */
export class OnixMapView extends ItemView {
	override navigation = true;
	readonly surface: MapSurface;

	constructor(leaf: WorkspaceLeaf, host: OnixHost) {
		super(leaf);
		this.surface = new MapSurface(
			this.app,
			this.contentEl,
			{
				leaf,
				isEmbedded: false,
				changed: () => this.app.workspace.requestSaveLayout(),
				titleChanged: () => refreshTabTitle(leaf),
			},
			host,
		);
		// Obsidian handles these keys before the page does, so they go through its keymap.
		this.scope = new Scope(this.app.scope);
		this.scope.register(['Mod'], 'f', () => {
			this.surface.openSearch();
			return false;
		});
		for (const [modifiers, key] of [
			[['Mod'], 'Enter'],
			[[], 'Enter'],
			[[], 'Tab'],
			[[], 'F2'],
		] as const) {
			this.scope.register([...modifiers], key, (event) => (this.surface.onShortcut(event) ? false : undefined));
		}
	}

	override getViewType(): string {
		return VIEW_TYPE;
	}

	override getDisplayText(): string {
		return this.surface.title;
	}

	override getIcon(): string {
		return 'network';
	}

	override async onOpen(): Promise<void> {
		this.addChild(this.surface);
	}

	override async onClose(): Promise<void> {
		this.removeChild(this.surface);
	}

	override onResize(): void {
		this.surface.resize();
	}

	override getState(): Record<string, unknown> {
		return { ...super.getState(), ...this.surface.getState() };
	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		this.surface.setState(state ?? {});
	}
}
