/**
 * @jest-environment jsdom
 */
import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react";

import DashboardPage from "@/app/(dashboard)/dashboard/page";
import ProfilePage from "@/app/(dashboard)/profile/page";
import { SiteHeader } from "@/components/layout/site-header";
import { getRecentDocuments } from "@/features/document/queries/get-recent-documents";
import { getPublicWorkspaces } from "@/features/workspace/queries/get-public-workspaces";
import { getWorkspacesForUser } from "@/features/workspace/queries/get-workspaces";
import { auth, signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

/** What was passed to each of the parts that have their own tests. */
const passed: Record<string, Record<string, unknown>> = {};
function mockPart(name: string) {
    return function Part(props: Record<string, unknown>) {
        passed[name] = props;
        return <p>{name}</p>;
    };
}

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("next/navigation", () => ({
    redirect: (url: string) => {
        throw new Error(`REDIRECT:${url}`);
    },
    usePathname: () => "/dashboard",
    useSearchParams: () => new URLSearchParams(),
    useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));
jest.mock("@/features/workspace/lib/rbac", () => ({}));
jest.mock("@/features/workspace/queries/get-public-workspaces", () => ({
    getPublicWorkspaces: jest.fn(),
}));
jest.mock("@/features/workspace/queries/get-workspaces", () => ({
    getWorkspacesForUser: jest.fn(),
}));
jest.mock("@/features/document/queries/get-recent-documents", () => ({
    getRecentDocuments: jest.fn(),
}));
jest.mock("@/features/workspace/components/workspace-card", () => ({
    WorkspaceCard: ({
        workspace,
        mode,
    }: {
        workspace: { name: string };
        mode: string;
    }) => <li>{`${workspace.name} (${mode})`}</li>,
}));
jest.mock("@/features/workspace/components/create-workspace-dialog", () => ({
    CreateWorkspaceDialog: () => <button>Create workspace</button>,
}));
jest.mock("@/features/task/components/refused-tasks", () => ({
    RefusedTasks: mockPart("refused"),
}));
// An async component cannot render in jsdom.
jest.mock("@/features/cms/components/latest-announcement", () => ({
    LatestAnnouncement: () => null,
}));
jest.mock("@/features/profile/components/profile-picture", () => ({
    ProfilePicture: mockPart("picture"),
}));
jest.mock("@/features/profile/components/profile-form", () => ({
    ProfileForm: mockPart("name"),
}));
jest.mock("@/features/profile/components/password-form", () => ({
    PasswordForm: mockPart("password"),
}));
jest.mock("@/features/push/components/push-settings", () => ({
    PushSettings: mockPart("push"),
}));
jest.mock("@/features/notification/components/notification-bell", () => ({
    NotificationBell: mockPart("bell"),
}));
jest.mock("@/components/layout/account-menu", () => ({
    AccountMenu: mockPart("account"),
}));
jest.mock("@/components/layout/app-menu", () => ({
    AppMenu: mockPart("menu"),
}));
jest.mock("@/components/layout/workspace-switcher", () => ({
    WorkspaceSwitcher: mockPart("switcher"),
}));
jest.mock("@/components/ui/theme-toggle", () => ({ ThemeToggle: () => null }));

const show = async (page: Promise<ReactElement>) => render(await page);
const mine = jest.mocked(getWorkspacesForUser);
const discover = jest.mocked(getPublicWorkspaces);

beforeEach(() => {
    resetDb();
    signInAs("u1");
    mine.mockResolvedValue([]);
    discover.mockResolvedValue({
        workspaces: [],
        totalCount: 0,
        totalPages: 0,
        currentPage: 1,
    } as never);
    jest.mocked(getRecentDocuments).mockResolvedValue([]);
});

describe("the workspace list", () => {
    const open = (params: Record<string, string> = {}) =>
        DashboardPage({ searchParams: Promise.resolve(params) });

    it("asks for a login, and comes back afterwards", async () => {
        signOutSession();
        await expect(open()).rejects.toThrow(
            `REDIRECT:/login?callbackUrl=${encodeURIComponent("/dashboard")}`,
        );
        expect(mine).not.toHaveBeenCalled();
    });

    it("shows the person's own workspaces first", async () => {
        mine.mockResolvedValue([{ id: "w1", name: "Pit wall" }] as never);
        await show(open());
        expect(mine).toHaveBeenCalledWith("u1");
        expect(screen.getByText("Pit wall (my)")).toBeInTheDocument();
        expect(
            screen.getByRole("link", { name: /My workspaces/ }),
        ).toHaveAttribute("aria-current", "page");
        expect(passed.refused).toEqual({ userId: "u1" });
    });

    it("greets with the saved name, not the one from the sign-in", async () => {
        auth.mockResolvedValue({ user: { id: "u1", name: "Old Name" } });
        db.user.findUnique.mockResolvedValue({ id: "u1", name: "New Name" });
        await show(open());
        expect(screen.getByText("Signed in as New Name")).toBeInTheDocument();
    });

    it("offers a first workspace to someone without any", async () => {
        await show(open());
        expect(screen.getByText("No workspaces yet")).toBeInTheDocument();
        expect(
            screen.getAllByRole("button", { name: "Create workspace" }),
        ).toHaveLength(2);
    });

    it("searches the public ones", async () => {
        discover.mockResolvedValue({
            workspaces: [{ id: "w2", name: "Open lab" }],
            totalCount: 7,
            totalPages: 2,
            currentPage: 2,
        } as never);
        await show(open({ tab: "public", query: "lab", page: "2" }));
        expect(discover).toHaveBeenCalledWith({
            query: "lab",
            page: 2,
            pageSize: 6,
        });
        expect(screen.getByText("Open lab (public)")).toBeInTheDocument();
    });

    it("repeats a search that found nothing, and survives a bad page", async () => {
        await show(open({ tab: "public", query: "zzz", page: "x" }));
        expect(discover).toHaveBeenCalledWith(
            expect.objectContaining({ page: 1 }),
        );
        expect(
            screen.getByText('No public workspaces match "zzz"'),
        ).toBeInTheDocument();
    });
});

describe("the profile page", () => {
    const open = () => ProfilePage({ searchParams: Promise.resolve({}) });
    const user = {
        id: "u1",
        name: "Ada Mary Lovelace",
        email: "ada@x.co",
        image: null,
        password: "HASH",
        accounts: [
            { provider: "google" },
            { provider: "google" },
            { provider: "okta" },
        ],
    };

    it.each([
        ["signed out", () => signOutSession()],
        ["an account that is gone", () => {}],
    ])("goes to the login for %s", async (_, arrange) => {
        arrange();
        db.user.findUnique.mockResolvedValue(null);
        await expect(open()).rejects.toThrow("REDIRECT:/login");
    });

    it("never hands the password hash to the page", async () => {
        db.user.findUnique.mockResolvedValue(user);
        const { container } = await show(open());
        expect(passed.password).toEqual({
            hasPassword: true,
            providers: ["Google", "okta"],
        });
        expect(JSON.stringify(passed) + container.innerHTML).not.toContain(
            "HASH",
        );
        expect(passed.picture.initials).toBe("AM");
    });

    it("keeps an emoji whole in the initials", async () => {
        db.user.findUnique.mockResolvedValue({ ...user, name: "😀 Bob" });
        await show(open());
        expect(passed.picture.initials).toBe("😀B");
    });

    it("manages without a name or a password", async () => {
        db.user.findUnique.mockResolvedValue({
            ...user,
            name: null,
            password: null,
        });
        await show(open());
        expect(passed.picture.initials).toBe("AD");
        expect(passed.name.initialName).toBe("");
        expect(passed.password.hasPassword).toBe(false);
    });
});

describe("the site header", () => {
    it.each([
        ["signed out", () => signOutSession()],
        ["an account that is gone", () => {}],
    ])("offers a login when %s", async (_, arrange) => {
        arrange();
        db.user.findUnique.mockResolvedValue(null);
        await show(SiteHeader());
        expect(screen.getByRole("link", { name: "Log in" })).toBeVisible();
        expect(screen.queryByText("bell")).toBeNull();
        expect(mine).not.toHaveBeenCalled();
    });

    it("lists the workspaces with the person's own role in each", async () => {
        db.user.findUnique.mockResolvedValue({
            id: "u1",
            name: null,
            email: "ada@x.co",
            image: null,
            status: "DO_NOT_DISTURB",
        });
        mine.mockResolvedValue([
            {
                id: "w1",
                name: "Pit wall",
                members: [
                    { userId: "u2", role: "ADMIN" },
                    { userId: "u1", role: "GUEST" },
                ],
            },
        ] as never);
        jest.mocked(getRecentDocuments).mockResolvedValue([
            { id: "d1", title: "Plan", updatedAt: new Date() },
        ] as never);
        await show(SiteHeader());
        const workspaces = [{ id: "w1", name: "Pit wall", role: "GUEST" }];
        expect(passed.switcher).toEqual({ workspaces });
        expect(passed.menu).toMatchObject({
            workspaces,
            recentDocuments: [{ id: "d1", title: "Plan" }],
        });
        expect(passed.account.user).toMatchObject({ name: "ada@x.co" });
        expect(passed.bell.muted).toBe(true);
    });
});
