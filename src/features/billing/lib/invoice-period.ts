import type Stripe from "stripe";

/** The most lines Stripe returns in one page. */
const MAX_LINES = 100;

/** A line that charges a subscription for a whole period, not a proration. */
function isRecurring({ parent }: Stripe.InvoiceLineItem): boolean {
    return parent?.subscription_item_details?.proration === false;
}

function isProration({ parent }: Stripe.InvoiceLineItem): boolean {
    return (
        parent?.subscription_item_details?.proration === true ||
        parent?.invoice_item_details?.proration === true
    );
}

/**
 * The service period an invoice charges for, or null when it charges for none
 * (a one-off fee). It is on the lines: the invoice's own `period_start` and
 * `period_end` say when items were collected for it, which is a single moment
 * on a first invoice and the month before on a renewal.
 *
 * A renewal can also carry prorations of the month before, so the
 * subscription's own line decides, and prorations only where there is none (a
 * plan switched in between).
 */
export async function getInvoicePeriod(
    stripe: Pick<Stripe, "invoices">,
    invoice: Stripe.Invoice,
): Promise<{ start: Date; end: Date } | null> {
    let lines = invoice.lines.data;
    // An invoice comes with its first lines only, and prorations come first.
    if (invoice.lines.has_more && !lines.some(isRecurring)) {
        const page = await stripe.invoices.listLineItems(invoice.id, {
            limit: MAX_LINES,
        });
        lines = page.data;
    }

    const recurring = lines.filter(isRecurring);
    const prorations = lines.filter(isProration);
    const charged = [recurring, prorations, lines].find(
        (group) => group.length > 0,
    );
    if (!charged) return null;

    const start = Math.min(...charged.map(({ period }) => period.start));
    const end = Math.max(...charged.map(({ period }) => period.end));
    // A one-off item is dated, but lasts no time.
    if (start === end) return null;
    return { start: new Date(start * 1000), end: new Date(end * 1000) };
}
