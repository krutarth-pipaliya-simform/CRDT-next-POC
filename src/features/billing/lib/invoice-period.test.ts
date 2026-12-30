import type Stripe from "stripe";

import { getInvoicePeriod } from "@/features/billing/lib/invoice-period";

const at = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;

type Kind = "recurring" | "proration" | "invoice-item proration" | "one-off";

function line(kind: Kind, start: string, end: string) {
    const isItem = kind === "invoice-item proration" || kind === "one-off";
    const details = { proration: kind.includes("proration") };
    return {
        period: { start: at(start), end: at(end) },
        parent: {
            subscription_item_details: isItem ? null : details,
            invoice_item_details: isItem ? details : null,
        },
    };
}

const listLineItems = jest.fn();

/** The period read from an invoice with these lines, as two days. */
async function periodOf(lines: object[], hasMore = false) {
    const stripe = { invoices: { listLineItems } } as unknown as Stripe;
    const invoice = {
        id: "in_1",
        period_start: at("2026-11-11"),
        period_end: at("2026-11-11"),
        lines: { data: lines, has_more: hasMore },
    } as unknown as Stripe.Invoice;
    const period = await getInvoicePeriod(stripe, invoice);
    return (
        period &&
        [period.start, period.end].map((date) =>
            date.toISOString().slice(0, 10),
        )
    );
}

beforeEach(() => listLineItems.mockReset());

const JANUARY = line("recurring", "2027-01-01", "2027-02-01");
const REST_OF_DECEMBER = ["2026-12-20", "2027-01-01"] as const;

it("is the subscription line's period, not the invoice's own", async () => {
    expect(await periodOf([JANUARY])).toEqual(["2027-01-01", "2027-02-01"]);
    expect(listLineItems).not.toHaveBeenCalled();
});

it("ignores last month's prorations and one-off items on a renewal", async () => {
    expect(
        await periodOf([
            line("invoice-item proration", ...REST_OF_DECEMBER),
            line("proration", ...REST_OF_DECEMBER),
            line("one-off", "2026-12-05", "2026-12-05"),
            JANUARY,
        ]),
    ).toEqual(["2027-01-01", "2027-02-01"]);
});

it.each(["proration", "invoice-item proration"] as const)(
    "is the rest of the period for a switch billed at once (%s)",
    async (kind) => {
        expect(
            await periodOf([
                line(kind, ...REST_OF_DECEMBER),
                line(kind, ...REST_OF_DECEMBER),
                line("one-off", "2026-12-05", "2026-12-05"),
            ]),
        ).toEqual(REST_OF_DECEMBER);
    },
);

it("covers every subscription line", async () => {
    expect(
        await periodOf([
            JANUARY,
            line("recurring", "2027-01-15", "2027-02-15"),
        ]),
    ).toEqual(["2027-01-01", "2027-02-15"]);
});

it("is none for a one-off fee or an invoice without lines", async () => {
    expect(
        await periodOf([line("one-off", "2026-12-05", "2026-12-05")]),
    ).toBeNull();
    expect(await periodOf([])).toBeNull();
});

it("reads the lines Stripe left out when the subscription's is among them", async () => {
    const proration = line("proration", ...REST_OF_DECEMBER);
    listLineItems.mockResolvedValue({ data: [proration, JANUARY] });
    expect(await periodOf([proration], true)).toEqual([
        "2027-01-01",
        "2027-02-01",
    ]);
    expect(listLineItems).toHaveBeenCalledWith("in_1", { limit: 100 });

    listLineItems.mockClear();
    await periodOf([JANUARY], true);
    expect(listLineItems).not.toHaveBeenCalled();
});
