/**
 * Runs `save`, then once more if edits are still unsaved.
 *
 * A save requested while another is in flight joins that one, so the edits
 * typed during the flight are left for the next save. While the editor is
 * mounted the autosave interval makes that next save; once it unmounts
 * nothing would, and those edits would be lost. One extra save is enough:
 * after unmount no new edits arrive. A save that fails resolves with the
 * edits still dirty, so it is also retried once.
 */
export async function saveUntilClean(
    save: () => Promise<void>,
    isDirty: () => boolean,
): Promise<void> {
    await save();
    if (isDirty()) await save();
}
