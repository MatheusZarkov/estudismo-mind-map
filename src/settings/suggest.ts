import { AbstractInputSuggest, type App } from 'obsidian';

/** Suggests from a list while still accepting any text. With `isList`, each part between commas gets its own suggestions. */
export class TextSuggest extends AbstractInputSuggest<string> {
	constructor(
		app: App,
		private readonly input: HTMLInputElement,
		private readonly options: () => string[],
		private readonly onPick: (value: string) => void,
		private readonly isList = false,
	) {
		super(app, input);
	}

	protected override getSuggestions(query: string): string[] {
		const parts = this.isList ? query.split(',').map((part) => part.trim()) : [query];
		const wanted = (parts.pop() ?? '').toLowerCase();
		const taken = new Set(parts.map((part) => part.toLowerCase()));
		return this.options()
			.filter((option) => {
				const name = option.toLowerCase();
				return name.includes(wanted) && name !== wanted && !taken.has(name);
			})
			.slice(0, 50);
	}

	override renderSuggestion(value: string, el: HTMLElement): void {
		el.setText(value);
	}

	override selectSuggestion(value: string): void {
		const before = this.isList ? this.input.value.split(',').slice(0, -1) : [];
		const text = [...before.map((part) => part.trim()), value].join(', ');
		this.setValue(text);
		this.input.trigger('input');
		this.onPick(text);
		this.close();
	}
}
