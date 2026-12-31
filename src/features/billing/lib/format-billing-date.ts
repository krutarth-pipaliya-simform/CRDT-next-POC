import { formatCalendarDate } from "@/lib/format-time";

/**
 * A billing date, as the day it is in UTC for everyone. The billing panel
 * renders on the server and again in the browser, and both must show the same
 * day.
 */
export function formatBillingDate(value: Date | null): string | null {
    return formatCalendarDate(value, "UTC");
}
