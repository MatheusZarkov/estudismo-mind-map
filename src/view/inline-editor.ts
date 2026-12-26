import { Notice, Platform, setIcon, setTooltip } from 'obsidian';
import { t } from '../i18n';

/** What happens after a name is accepted. `leave` is a click elsewhere, which keeps its focus. */
export type NextStep = 'stay' | 'child' | 'open' | 'leave';

export interface EditRequest {
	value: string;
	/** What is being created, or null when an existing item gets a new name. */
	isFolder: boolean | null;
	hint: string;
	onInput(value: string, isFolder: boolean): void;
	/** Returns what is wrong with the name, or null when it was accepted. */
	submit(value: string, isFolder: boolean): Promise<string | null>;
	done(next: NextStep): void;
	cancel(): void;
}

export interface EditorSpot {
	x: number;
	y: number;
	/** Side the text grows to: 1 is right, -1 is left, 0 is both. */
	dir: number;
	minWidth: number;
	fontSize: number;
}

/** A text field over a node, to name things right on the map. */
export class InlineEditor {
	private root: HTMLElement | null = null;
	private field!: HTMLElement;
	private input!: HTMLInputElement;
	private message!: HTMLElement;
	private request: EditRequest | null = null;
	private isFolder = false;
	private isBusy = false;

	constructor(private readonly container: HTMLElement) {}

	get isOpen(): boolean {
		return this.root !== null;
	}

	open(request: EditRequest): void {
		this.close();
		this.request = request;
		this.isFolder = request.isFolder ?? false;
		this.isBusy = false;
		this.root = this.container.createDiv({ cls: 'onix-editor' });
		this.field = this.root.createDiv({ cls: 'onix-editor-field' });
		if (request.isFolder !== null) {
			const toggle = this.field.createEl('button', {
				cls: 'clickable-icon onix-editor-kind',
				attr: { type: 'button', tabindex: '-1' },
			});
			const draw = () => {
				setIcon(toggle, this.isFolder ? 'folder' : 'file-text');
				setTooltip(toggle, t(this.isFolder ? 'edit.as-folder' : 'edit.as-note'));
			};
			draw();
			// Keeps the keyboard in the field.
			toggle.addEventListener('pointerdown', (event) => event.preventDefault());
			toggle.addEventListener('mousedown', (event) => event.preventDefault());
			toggle.addEventListener('click', () => {
				this.isFolder = !this.isFolder;
				draw();
				this.changed();
			});
		}
		this.input = this.field.createEl('input', {
			attr: {
				type: 'text',
				spellcheck: 'false',
				enterkeyhint: 'done',
				placeholder: request.isFolder === null ? '' : t('edit.placeholder'),
			},
		});
		this.input.value = request.value;
		this.message = this.root.createDiv({ cls: 'onix-editor-hint', text: request.hint });
		this.message.toggle(request.hint !== '');
		this.input.addEventListener('input', () => this.changed());
		this.input.addEventListener('keydown', (event) => this.onKey(event));
		this.input.addEventListener('blur', () => this.onBlur());
		this.fitText();
		this.input.focus({ preventScroll: true });
		this.input.select();
	}

	close(): void {
		const { root } = this;
		this.root = null;
		this.request = null;
		root?.remove();
	}

	cancel(): void {
		const { request } = this;
		this.close();
		request?.cancel();
	}

	place({ x, y, dir, minWidth, fontSize }: EditorSpot): void {
		if (!this.root) return;
		const shift = dir > 0 ? '0' : dir < 0 ? '-100%' : '-50%';
		this.root.setCssStyles({ left: `${x}px`, top: `${y}px`, transform: `translate(${shift}, 0)` });
		this.root.toggleClass('is-left', dir < 0);
		this.field.setCssStyles({ minWidth: `${minWidth}px` });
		// Below 16 pixels, iOS zooms the whole app when a field gets focus.
		this.input.setCssStyles({ fontSize: `${Math.max(fontSize, Platform.isMobile ? 16 : 13)}px` });
	}

	private changed(): void {
		this.root?.removeClass('has-error');
		this.message.setText(this.request?.hint ?? '');
		this.message.toggle((this.request?.hint ?? '') !== '');
		this.fitText();
		this.request?.onInput(this.input.value, this.isFolder);
	}

	private fitText(): void {
		this.input.setCssStyles({ width: `${Math.max(this.input.value.length + 2, 12)}ch` });
	}

	private onKey(event: KeyboardEvent): void {
		event.stopPropagation();
		if (event.isComposing) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			this.cancel();
		} else if (event.key === 'Enter') {
			event.preventDefault();
			void this.commit(event.ctrlKey || event.metaKey ? 'open' : 'stay');
		} else if (event.key === 'Tab') {
			event.preventDefault();
			void this.commit(event.shiftKey ? 'stay' : 'child');
		}
	}

	private onBlur(): void {
		// Switching to another window is not leaving the field.
		if (!this.request || this.isBusy || !this.container.doc.hasFocus()) return;
		void this.commit('leave');
	}

	private async commit(next: NextStep): Promise<void> {
		const { request } = this;
		if (!request || this.isBusy) return;
		let name = this.input.value.trim();
		if (request.isFolder !== null && name.endsWith('/')) {
			name = name.slice(0, -1).trim();
			this.isFolder = true;
		}
		// Going inside something that is still being created only makes sense for a folder.
		if (request.isFolder !== null && next === 'child') this.isFolder = true;
		if (!name || (request.isFolder === null && name === request.value)) {
			this.cancel();
			if (name && next !== 'leave') request.done(next);
			return;
		}
		this.isBusy = true;
		const problem = await request.submit(name, this.isFolder);
		this.isBusy = false;
		if (this.request !== request) return;
		if (!problem) {
			this.close();
			request.done(next);
			return;
		}
		if (next === 'leave') {
			new Notice(problem);
			this.cancel();
			return;
		}
		this.root?.addClass('has-error');
		this.message.setText(problem);
		this.message.show();
		this.input.focus({ preventScroll: true });
	}
}
