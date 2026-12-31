import { landingPathFor } from "@/features/workspace/lib/landing-path";
import { getWorkspaceRoleForUser } from "@/features/workspace/lib/rbac";

jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRoleForUser: jest.fn(),
}));

const role = jest.mocked(getWorkspaceRoleForUser);
const W = "cmabcdefghij0123456789xyz";

beforeEach(() => role.mockReset().mockResolvedValue("MEMBER"));

it.each([`/${W}`, `/${W}/tasks`, `/${W}/analytics?range=30d`])(
    "opens %s for a member, and the dashboard for anyone else",
    async (path) => {
        expect(await landingPathFor("u1", path)).toBe(path);
        expect(role).toHaveBeenCalledWith("u1", W);
        role.mockResolvedValue(null);
        expect(await landingPathFor("u1", path)).toBe("/dashboard");
    },
);

it("opens settings for admins only", async () => {
    const path = `/${W}/settings/members`;
    expect(await landingPathFor("u1", path)).toBe("/dashboard");
    role.mockResolvedValue("ADMIN");
    expect(await landingPathFor("u1", path)).toBe(path);
});

it.each(["/invite/abc", "/profile", "/dashboard"])(
    "leaves %s alone",
    async (path) => {
        expect(await landingPathFor("u1", path)).toBe(path);
        expect(role).not.toHaveBeenCalled();
    },
);

it.each([undefined, ["/a", "/b"], "//evil.example", "/\\evil.example"])(
    "goes to the dashboard for %j",
    async (value) => {
        expect(await landingPathFor("u1", value)).toBe("/dashboard");
    },
);
