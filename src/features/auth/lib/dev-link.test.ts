import { devOnlyLink } from "./dev-link";

afterEach(() => {
    jest.restoreAllMocks();
});

describe("devOnlyLink", () => {
    it("returns the link outside production", () => {
        jest.replaceProperty(process, "env", {
            ...process.env,
            NODE_ENV: "development",
        });
        expect(devOnlyLink("https://a.example/verify-email?token=t")).toBe(
            "https://a.example/verify-email?token=t",
        );
    });

    it("hides the link in production, even without SMTP", () => {
        jest.replaceProperty(process, "env", {
            ...process.env,
            NODE_ENV: "production",
            EMAIL_SERVER_HOST: undefined,
        });
        expect(devOnlyLink("https://a.example/verify-email?token=t")).toBe(
            undefined,
        );
    });
});
