import { probeConnection } from "./probe-connection";

const fetchMock = jest.fn();

beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock;
});

function answer(type: string, status = 200) {
    fetchMock.mockResolvedValue(
        new Response(null, { status, headers: { "content-type": type } }),
    );
}

it("is true when the app answers", async () => {
    answer("application/manifest+json");
    expect(await probeConnection()).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
        "/manifest.webmanifest",
        expect.objectContaining({ method: "HEAD", cache: "no-store" }),
    );
});

it("is false for a captive portal, an error and no answer", async () => {
    answer("text/html");
    expect(await probeConnection()).toBe(false);
    answer("application/manifest+json", 502);
    expect(await probeConnection()).toBe(false);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await probeConnection()).toBe(false);
});
