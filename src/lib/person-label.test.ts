import { personLabel } from "@/lib/person-label";

describe("personLabel", () => {
    it("uses the trimmed name", () => {
        expect(personLabel({ id: "user-1234", name: " Grace " })).toBe("Grace");
    });

    it.each([null, undefined, "", "   "])(
        "gives a person named %p a neutral label",
        (name) => {
            expect(personLabel({ id: "user-1234", name })).toBe(
                "Unnamed member 1234",
            );
        },
    );
});
