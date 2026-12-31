import type { KeyboardEvent } from "react";

/**
 * Whether a key press belongs to an input method (Japanese, Chinese, Korean):
 * Enter then accepts the suggested characters and must not submit. Safari ends
 * the composition before that key press, and marks it only with key code 229.
 */
export function isComposing({ nativeEvent }: KeyboardEvent): boolean {
    return nativeEvent.isComposing || nativeEvent.keyCode === 229;
}
