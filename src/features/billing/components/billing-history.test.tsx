/**
 * @jest-environment jsdom
 */
import { render, screen, within } from "@testing-library/react";

import { BillingHistory } from "@/features/billing/components/billing-history";
import type { InvoiceRecord, PaymentRecord } from "@/features/billing/types";

const day = (value: string) => new Date(`2026-${value}T12:00:00Z`);

const invoice: InvoiceRecord = {
    id: "in_1",
    number: "CNV-0001",
    createdAt: day("03-01"),
    period: { start: day("03-01"), end: day("04-01") },
    amountDue: 2900,
    amountPaid: 2900,
    currency: "usd",
    status: "paid",
    hostedUrl: "https://invoice.test/1",
    pdfUrl: "https://invoice.test/1.pdf",
};
const payment: PaymentRecord = {
    id: "ch_1",
    createdAt: day("03-01"),
    amount: 2900,
    amountRefunded: 0,
    currency: "usd",
    status: "succeeded",
    cardBrand: "visa",
    cardLast4: "4242",
    receiptUrl: "https://receipt.test/1",
};

const rows = (testId: string) =>
    within(screen.getByTestId(testId)).getAllByRole("row").slice(1);

function show(invoices: InvoiceRecord[], payments: PaymentRecord[] = []) {
    render(<BillingHistory history={{ status: "ok", invoices, payments }} />);
}

it("shows what was paid on a paid invoice, and what is owed on an open one", () => {
    show([
        { ...invoice, amountPaid: 1900 },
        {
            ...invoice,
            id: "in_2",
            number: null,
            period: null,
            status: "open",
            amountPaid: 0,
            hostedUrl: null,
            pdfUrl: null,
        },
    ]);
    const [paid, open] = rows("invoice-history");
    expect(paid).toHaveTextContent(
        /Mar 1, 2026.*CNV-0001.*Mar 1, 2026 – Apr 1, 2026.*\$19\.00.*Paid/,
    );
    const view = within(paid).getByRole("link", { name: /^View/ });
    expect(view).toHaveAttribute("href", invoice.hostedUrl);
    expect(view).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(paid).getByRole("link", { name: /^PDF/ })).toHaveAttribute(
        "href",
        invoice.pdfUrl,
    );
    expect(open).toHaveTextContent(/Draft—\$29\.00.*Open/);
    expect(within(open).queryByRole("link")).toBeNull();
});

it("names a partial refund, but not a full one", () => {
    show(
        [],
        [
            { ...payment, amountRefunded: 900 },
            {
                ...payment,
                id: "ch_2",
                amountRefunded: 2900,
                status: "refunded",
                cardLast4: null,
                receiptUrl: null,
            },
        ],
    );
    const [partial, full] = rows("payment-history");
    expect(partial).toHaveTextContent(
        /visa •••• 4242.*\$29\.00 \(\$9\.00 refunded\).*Succeeded/,
    );
    expect(within(partial).getByRole("link")).toHaveAttribute(
        "href",
        payment.receiptUrl,
    );
    expect(full).toHaveTextContent(/—.*\$29\.00Refunded/);
});

it("says when there is nothing yet", () => {
    show([]);
    expect(screen.getByText(/No invoices yet/)).toBeInTheDocument();
    expect(screen.getByText("No payments yet.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
});

it("names the plan that includes it, or the reason it is missing", () => {
    const { rerender } = render(
        <BillingHistory
            history={{ status: "locked", requiredPlan: "ENTERPRISE" }}
        />,
    );
    expect(screen.getByTestId("billing-history-locked")).toHaveTextContent(
        "part of the Enterprise plan",
    );
    rerender(
        <BillingHistory
            history={{ status: "unavailable", reason: "Stripe is down." }}
        />,
    );
    expect(screen.getByText("Stripe is down.")).toBeInTheDocument();
    expect(screen.queryByText(/No invoices yet/)).toBeNull();
});
