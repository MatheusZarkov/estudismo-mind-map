import { normalizeValue, readProperty } from './rules';

export type ProgressMode = 'off' | 'tasks' | 'property';

/** How much of something is ready. */
export interface Tally {
	done: number;
	total: number;
}

export function addTally(into: Tally, other: Tally | null | undefined): void {
	if (!other) return;
	into.done += other.done;
	into.total += other.total;
}

/** Counts checkboxes. Canceled tasks, `[-]`, are neither ready nor pending. */
export function tallyTasks(items: { task?: string | undefined }[] | undefined): Tally {
	const tally: Tally = { done: 0, total: 0 };
	for (const { task } of items ?? []) {
		if (task === undefined || task === '-') continue;
		tally.total++;
		if (task === 'x' || task === 'X') tally.done++;
	}
	return tally;
}

/** A note counts once, when it has the property. It is ready when the value is one of the given ones. */
export function tallyProperty(
	frontmatter: Record<string, unknown> | null | undefined,
	key: string,
	ready: ReadonlySet<string>,
): Tally {
	const value = readProperty(frontmatter ?? null, key);
	if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) {
		return { done: 0, total: 0 };
	}
	const values = (Array.isArray(value) ? (value as unknown[]) : [value]).map(normalizeValue);
	return { done: values.some((item) => ready.has(item)) ? 1 : 0, total: 1 };
}

/** Splits "done, archived" into the values that count as ready. */
export function parseReady(text: string): Set<string> {
	return new Set(text.split(',').map(normalizeValue).filter((value) => value !== ''));
}
