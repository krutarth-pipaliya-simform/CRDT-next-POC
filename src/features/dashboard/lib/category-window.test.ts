import { topCategoryWindow } from "./category-window";

describe("topCategoryWindow", () => {
    it("needs no window when every row fits", () => {
        expect(topCategoryWindow(5, 5)).toBeNull();
        expect(topCategoryWindow(0, 5)).toBeNull();
        expect(topCategoryWindow(3, 0)).toBeNull();
    });

    it("opens on the last rows, where the strongest are drawn", () => {
        expect(topCategoryWindow(12, 5)).toEqual({
            startValue: 7,
            endValue: 11,
        });
    });
});
