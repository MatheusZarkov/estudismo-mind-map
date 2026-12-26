import { AbstractInputSuggest, type App } from 'obsidian';

/** Suggests from a list while still accepting any text. */
export class TextSuggest extends AbstractInputSuggest<string> {
	constructor(
		app: App,
		private readonly input: HTMLInputElement,
		private readonly options: () => string[],
		private readonly onPick: (value: string) => void,
	) {
		super(app, input);
	}

	protected override getSuggestions(query: string): string[] {
		const wanted = query.toLowerCase();
		return this.options()
			.filter((option) => option.toLowerCase().includes(wanted) && option !== query)
			.slice(0, 50);
	}

	override renderSuggestion(value: string, el: HTMLElement): void {
		el.setText(value);
	}

	override selectSuggestion(value: string): void {
		this.setValue(value);
		this.input.trigger('input');
		this.onPick(value);
		this.close();
	}
}
