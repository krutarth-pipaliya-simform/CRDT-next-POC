/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import DesignSystemPage from "./page";

jest.mock("next/navigation", () => ({ usePathname: () => "/design-system" }));

describe("/design-system", () => {
    it("prints the wrapped field's error once and still marks the input", () => {
        render(<DesignSystemPage />);

        const messages = screen.getAllByText("Required field missing");
        expect(messages).toHaveLength(1);

        const input = screen.getByPlaceholderText("Inside FormField...");
        expect(input).toHaveAttribute("aria-invalid", "true");
        expect(input).toHaveAttribute("aria-describedby", messages[0].id);
        expect(input).toHaveClass("border-brand-danger");
    });
});
