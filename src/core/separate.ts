export interface Item {
	/** Where it would like to be. */
	at: number;
	/** How hard it is to move away from there. */
	weight: number;
}

/** `after` has to stay at least `gap` past `before`. Items in the list always come in that order. */
export interface Constraint {
	before: number;
	after: number;
	gap: number;
}

interface Group {
	members: number[];
	position: number;
	weight: number;
}

/**
 * Finds positions close to the wanted ones that respect every constraint.
 * Items that touch join a group, which rests at the weighted average of what its members want.
 */
export function separate(items: Item[], constraints: Constraint[]): number[] {
	const incoming: Constraint[][] = items.map(() => []);
	for (const constraint of constraints) incoming[constraint.after]?.push(constraint);
	const offset = items.map(() => 0);
	const groups: Group[] = [];
	const position = (index: number) => (groups[index]?.position ?? 0) + (offset[index] ?? 0);

	items.forEach((item, index) => {
		let group: Group = { members: [index], position: item.at, weight: item.weight };
		groups[index] = group;
		for (;;) {
			let worst: Constraint | null = null;
			let missing = 0.001;
			for (const member of group.members) {
				for (const constraint of incoming[member] ?? []) {
					if (groups[constraint.before] === group) continue;
					const lack = position(constraint.before) + constraint.gap - position(member);
					if (lack > missing) {
						missing = lack;
						worst = constraint;
					}
				}
			}
			const other = worst && groups[worst.before];
			if (!worst || !other) return;
			// Members keep their distances, so only the smaller group has to be rewritten.
			const shift = (offset[worst.before] ?? 0) + worst.gap - (offset[worst.after] ?? 0);
			const [into, from, change] =
				other.members.length >= group.members.length ? [other, group, shift] : [group, other, -shift];
			const weight = into.weight + from.weight;
			into.position = (into.position * into.weight + (from.position - change) * from.weight) / weight;
			into.weight = weight;
			for (const member of from.members) {
				offset[member] = (offset[member] ?? 0) + change;
				groups[member] = into;
				into.members.push(member);
			}
			group = into;
		}
	});
	return items.map((_, index) => position(index));
}
