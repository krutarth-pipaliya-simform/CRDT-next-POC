import {
    resolveMentionedUserIds,
    type MentionCandidate,
} from "@/features/notification/lib/mentions";

const people: MentionCandidate[] = [
    { userId: "ada", name: "Ada Lovelace", email: "ada.l@example.com" },
    { userId: "bob", name: "Bob", email: "bobby@example.com" },
    { userId: "cy", name: null, email: "cyrus@example.com" },
    { userId: "dee", name: "Dee", email: null },
];

describe("resolveMentionedUserIds", () => {
    it("returns nothing without an @ or without candidates", () => {
        expect(resolveMentionedUserIds("hello", people)).toEqual([]);
        expect(resolveMentionedUserIds("hi @ada", [])).toEqual([]);
    });

    it("matches a full multi-word display name", () => {
        expect(
            resolveMentionedUserIds("ping @Ada Lovelace now", people),
        ).toEqual(["ada"]);
    });

    it("matches the first word of a multi-word name", () => {
        expect(resolveMentionedUserIds("hey @ada!", people)).toEqual(["ada"]);
    });

    it("matches the local part of an email", () => {
        expect(resolveMentionedUserIds("@bobby look", people)).toEqual(["bob"]);
        expect(resolveMentionedUserIds("@cyrus look", people)).toEqual(["cy"]);
    });

    it("is case-insensitive and stops at punctuation", () => {
        expect(resolveMentionedUserIds("@BOB, @Dee.", people)).toEqual([
            "bob",
            "dee",
        ]);
    });

    it("de-duplicates repeated mentions", () => {
        expect(resolveMentionedUserIds("@bob @Bob @bobby", people)).toEqual([
            "bob",
        ]);
    });

    it("ignores unknown handles and bare @", () => {
        expect(resolveMentionedUserIds("@nobody and @ alone", people)).toEqual(
            [],
        );
    });

    it("does not treat an email address in the body as a mention of its owner twice", () => {
        // "x@bob" captures "bob" -> still resolves once.
        expect(resolveMentionedUserIds("mail x@bob", people)).toEqual(["bob"]);
    });

    it("lets the first registered candidate win an exact handle clash", () => {
        const clash: MentionCandidate[] = [
            { userId: "first", name: "Sam", email: null },
            { userId: "second", name: "sam", email: null },
        ];
        expect(resolveMentionedUserIds("@sam", clash)).toEqual(["first"]);
    });

    it("prefers an exact name over another member's first-name alias", () => {
        const roster: MentionCandidate[] = [
            { userId: "smith", name: "Bob Smith", email: null },
            { userId: "bob", name: "Bob", email: null },
        ];
        expect(resolveMentionedUserIds("@bob", roster)).toEqual(["bob"]);
        expect(resolveMentionedUserIds("@Bob Smith", roster)).toEqual([
            "smith",
        ]);
    });

    it("prefers an email handle over another member's first-name alias", () => {
        const roster: MentionCandidate[] = [
            { userId: "smith", name: "Sam Smith", email: null },
            { userId: "sam", name: null, email: "sam@example.com" },
        ];
        expect(resolveMentionedUserIds("@sam", roster)).toEqual(["sam"]);
    });

    it("notifies nobody for a first name two members share", () => {
        const roster: MentionCandidate[] = [
            { userId: "lovelace", name: "Ada Lovelace", email: null },
            { userId: "king", name: "Ada King", email: null },
        ];
        expect(resolveMentionedUserIds("@ada", roster)).toEqual([]);
        expect(resolveMentionedUserIds("@Ada King", roster)).toEqual(["king"]);
    });

    it("keeps underscores and hyphens as part of a handle", () => {
        expect(resolveMentionedUserIds("@bob_ and @dee-", people)).toEqual([]);
        expect(resolveMentionedUserIds("thanks @bob.", people)).toEqual([
            "bob",
        ]);
    });

    it("handles unicode names", () => {
        const unicode: MentionCandidate[] = [
            { userId: "u", name: "Zoë", email: null },
        ];
        expect(resolveMentionedUserIds("hi @Zoë", unicode)).toEqual(["u"]);
    });
});
