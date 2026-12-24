/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { UpdateWorkspaceForm } from "@/features/workspace/components/update-workspace-form";
import { signInAs } from "@/test/mock-auth";
import { resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn().mockResolvedValue("ADMIN"),
}));
// The Prisma client it checks against does not load in jsdom.
jest.mock("@/lib/prisma-errors", () => ({ isMissingRecord: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

it("keeps the typed name and chosen visibility after an error", async () => {
    resetDb();
    signInAs("u1");
    render(
        <UpdateWorkspaceForm
            workspaceId="w1"
            initialName="Acme"
            initialVisibility="PRIVATE"
        />,
    );

    const name = screen.getByLabelText("Workspace name");
    await userEvent.clear(name);
    await userEvent.type(name, "A");
    await userEvent.click(screen.getByRole("radio", { name: /Public/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
        "Name must be at least 2 characters",
    );
    expect(name).toHaveValue("A");
    expect(screen.getByRole("radio", { name: /Public/ })).toBeChecked();
});
