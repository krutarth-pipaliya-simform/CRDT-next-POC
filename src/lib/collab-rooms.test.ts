import { collabRooms } from "./collab-rooms";

describe("collabRooms", () => {
    it("names document and chat rooms", () => {
        expect(collabRooms.document("ws1", "doc1")).toBe("ws1:doc1");
        expect(collabRooms.chat("ws1")).toBe("chat:ws1");
        expect(collabRooms.presence("ws1")).toBe("presence:ws1");
    });
});
