import { saveUntilClean } from "./save-until-clean";

describe("saveUntilClean", () => {
    it("saves once when the first save leaves nothing dirty", async () => {
        const save = jest.fn().mockResolvedValue(undefined);
        await saveUntilClean(save, () => false);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it("saves again for edits made while a save was in flight", async () => {
        let dirty = true;
        const save = jest
            .fn()
            // The joined in-flight save covers an older snapshot.
            .mockResolvedValueOnce(undefined)
            .mockImplementationOnce(async () => {
                dirty = false;
            });
        await saveUntilClean(save, () => dirty);
        expect(save).toHaveBeenCalledTimes(2);
        expect(dirty).toBe(false);
    });

    it("does not retry more than once", async () => {
        const save = jest.fn().mockResolvedValue(undefined);
        await saveUntilClean(save, () => true);
        expect(save).toHaveBeenCalledTimes(2);
    });

    it("retries a failed save once", async () => {
        // performSave never rejects: a failure resolves and leaves the
        // edits dirty.
        let failures = 1;
        let dirty = true;
        const save = jest.fn().mockImplementation(async () => {
            if (failures > 0) {
                failures -= 1;
                return;
            }
            dirty = false;
        });
        await saveUntilClean(save, () => dirty);
        expect(save).toHaveBeenCalledTimes(2);
        expect(dirty).toBe(false);
    });
});
