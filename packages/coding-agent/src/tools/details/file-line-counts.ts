import { isRecord } from "@oh-my-pi/pi-utils";
import { type EditToolDetails, editResultStats } from "./edit";

/** Confirmed text mutations from a completed tool result, never from its arguments or preview. */
export function fileLineCounts(
	tool: string,
	details: unknown,
	isError?: boolean,
): { added: number; removed: number } | undefined {
	if (!isRecord(details)) return undefined;
	if (tool === "write" && !isError && isRecord(details.fileChange)) {
		const { added, removed } = details.fileChange;
		if (typeof added === "number" && typeof removed === "number") return { added, removed };
	}
	if (
		(tool === "edit" || tool === "apply_patch") &&
		typeof details.diff === "string" &&
		(!isError || Array.isArray(details.perFileResults))
	) {
		return editResultStats(details as unknown as EditToolDetails);
	}
	return undefined;
}
