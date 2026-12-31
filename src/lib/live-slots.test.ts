/**
 * @jest-environment jsdom
 */
import { LIVE_SLOTS, takeLiveSlot } from "@/lib/live-slots";
import { fakeLocks } from "@/test/fake-locks";

afterEach(() => fakeLocks.uninstall());

it("gives out a fixed number of slots, and one again when it is freed", async () => {
    fakeLocks.install();
    const slots = [];
    for (let i = 0; i < LIVE_SLOTS; i += 1) slots.push(await takeLiveSlot());
    expect(slots.every((release) => release !== null)).toBe(true);
    expect(await takeLiveSlot()).toBeNull();

    slots[1]?.();
    await Promise.resolve();
    expect(await takeLiveSlot()).not.toBeNull();
    expect(await takeLiveSlot()).toBeNull();
});

it("does not cap where the browser has no Web Locks", async () => {
    for (let i = 0; i <= LIVE_SLOTS; i += 1) {
        expect(await takeLiveSlot()).not.toBeNull();
    }
});

it("counts a lock it cannot ask for as taken", async () => {
    fakeLocks.install();
    fakeLocks.refuse();
    expect(await takeLiveSlot()).toBeNull();
});
