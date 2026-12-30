/** Only the pointer that began a stroke can finish it. A second touch
 * hands a finger gesture to zoom. It cannot interrupt a pen. */
export function markPointer() {
	const fingers = new Set<number>();
	let owner: number | null = null;
	return {
		begin(id: number, type: string) {
			if (owner !== null && !(type === "touch" && fingers.has(owner)))
				return "ignore";
			if (type === "touch") {
				fingers.add(id);
				if (fingers.size > 1) {
					owner = null;
					return "pinch";
				}
			}
			owner = id;
			return "draw";
		},
		owns: (id: number) => owner === id,
		end(id: number) {
			fingers.delete(id);
			if (owner !== id) return false;
			owner = null;
			return true;
		},
	};
}
