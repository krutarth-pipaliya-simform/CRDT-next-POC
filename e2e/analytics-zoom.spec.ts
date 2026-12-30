import { expect, test, type Locator, type Page } from "@playwright/test";

import { db } from "@/lib/db";

import { createVerifiedUser, signIn } from "./fixtures/accounts";

const DAYS = 30;
const PEOPLE = Array.from({ length: 7 }, (_, index) => `Zoomer ${index + 1}`);
/** Rows the leaderboard shows at once. */
const VISIBLE_ROWS = 5;

/**
 * How far inside the plot its first and last date are read. On the boundary
 * pixel itself ECharts may round to the date past the end and show no tooltip,
 * which depends on the zoom. Far less than half a day's width, so the date
 * read is still the outermost one.
 */
const EDGE_INSET = 3;

const DAY_LABEL = /^[A-Z][a-z]{2} \d{1,2}$/;
const PERSON_LABEL = /^Zoomer \d$/;

/** The dates on a 30-day chart, first to last, as the axis writes them. */
function dayLabels(): string[] {
    const format = new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
    });
    return Array.from({ length: DAYS }, (_, index) =>
        format.format(Date.now() - (DAYS - 1 - index) * 24 * 60 * 60 * 1000),
    );
}

/**
 * FR-18: chart zoom, by mouse. A chart is a canvas, so what it shows is read
 * the way a user reads it: point at a place in the plot and read the tooltip,
 * which is HTML and names the date or person drawn there.
 */
test.describe("Analytics chart zoom (FR-18)", () => {
    // Finding the edge of the plot takes about 20 s in CI, and the limit is 30.
    test.setTimeout(90_000);

    let userIds: string[] = [];
    let workspaceId: string | undefined;
    let email: string;

    test.beforeAll(async () => {
        // Assigned, not added to: a worker can run this more than once.
        const users = [];
        for (const name of PEOPLE) users.push(await createVerifiedUser(name));
        userIds = users.map((user) => user.id);
        email = users[0].email;
        // The leaderboard and the 30-day range are Pro perks.
        const workspace = await db.workspace.create({
            data: {
                name: "Zoom Workspace",
                members: {
                    create: userIds.map((userId, index) => ({
                        userId,
                        role: index === 0 ? "ADMIN" : "MEMBER",
                    })),
                },
                subscription: {
                    create: {
                        plan: "PRO",
                        status: "ACTIVE",
                        currentPeriodEnd: new Date(
                            Date.now() + 30 * 24 * 60 * 60 * 1000,
                        ),
                    },
                },
            },
            include: { members: true },
        });
        workspaceId = workspace.id;

        const memberIds = new Map(
            workspace.members.map((member) => [member.userId, member.id]),
        );

        // Seven done tasks for the first person, six for the second, and so
        // on, which fixes the order of the leaderboard.
        await db.task.createMany({
            data: userIds.flatMap((userId, index) =>
                Array.from({ length: PEOPLE.length - index }, (_, task) => ({
                    title: `Zoom task ${index + 1}.${task + 1}`,
                    status: "DONE" as const,
                    completedAt: new Date(),
                    position: (index * PEOPLE.length + task + 1) * 1024,
                    workspaceId: workspace.id,
                    assigneeId: memberIds.get(userId),
                })),
            ),
        });
    });

    test.afterAll(async () => {
        if (workspaceId) {
            await db.workspace.deleteMany({ where: { id: workspaceId } });
        }
        await db.user.deleteMany({ where: { id: { in: userIds } } });
    });

    async function openChart(page: Page, testId: string): Promise<Locator> {
        await signIn(page, email);
        await page.goto(`/${workspaceId}/analytics?range=30d`);
        const chart = page.getByTestId(testId);
        await expect(chart).toHaveAttribute("data-chart-ready", "true", {
            timeout: 15000,
        });
        await chart.scrollIntoViewIfNeeded();
        return chart;
    }

    async function boxOf(chart: Locator) {
        const box = await chart.boundingBox();
        if (!box) throw new Error("The chart is not on screen.");
        return box;
    }

    /** Points at a place in the chart and reads the tooltip's heading. */
    async function labelAt(
        page: Page,
        chart: Locator,
        point: { x: number; y: number },
        label: RegExp,
    ): Promise<string> {
        const heading = chart.getByText(label).filter({ visible: true });
        const box = await boxOf(chart);
        // Leave the chart first, so an earlier tooltip cannot be read again.
        await page.mouse.move(box.x + box.width / 2, box.y - 4);
        await heading.waitFor({ state: "hidden" });
        await page.mouse.move(box.x + point.x, box.y + point.y);
        return heading.innerText({ timeout: 2000 });
    }

    /**
     * Where the plot starts and ends, from the chart's left: the outermost
     * places that have a tooltip. The slider's handles stand under them.
     */
    async function plotEdges(page: Page, chart: Locator) {
        const box = await boxOf(chart);
        const heading = chart.getByText(DAY_LABEL).filter({ visible: true });
        const scan = async (from: number, step: number) => {
            const hasTooltip = async (moved: number) => {
                // Clear the last place's tooltip, if it had one.
                await page.mouse.move(box.x + box.width / 2, box.y - 4);
                await heading.waitFor({ state: "hidden" });
                const x = from + step * moved;
                await page.mouse.move(box.x + x, box.y + box.height / 2);
                return heading
                    .waitFor({ timeout: 1000 })
                    .then(() => true)
                    .catch(() => false);
            };
            // To the pixel: a handle can be grabbed on a few only. Halving
            // needs few places, so each gets time for a slow tooltip.
            let outside = 0;
            let inside = 80;
            if (!(await hasTooltip(inside))) {
                throw new Error("No tooltip near the end of the plot.");
            }
            while (inside - outside > 1) {
                const middle = Math.floor((outside + inside) / 2);
                if (await hasTooltip(middle)) inside = middle;
                else outside = middle;
            }
            return from + step * inside;
        };
        return { start: await scan(0, 1), end: await scan(box.width, -1) };
    }

    /** Positions in the 30 days of the first and last date in view. */
    async function visibleDays(
        page: Page,
        chart: Locator,
        plot: { start: number; end: number },
        labels: string[],
    ) {
        const y = (await boxOf(chart)).height / 2;
        const read = async (x: number) =>
            labels.indexOf(await labelAt(page, chart, { x, y }, DAY_LABEL));
        return {
            first: await read(plot.start + EDGE_INSET),
            last: await read(plot.end - EDGE_INSET),
        };
    }

    async function drag(
        page: Page,
        chart: Locator,
        from: { x: number; y: number },
        to: { x: number; y: number },
    ) {
        const box = await boxOf(chart);
        await page.mouse.move(box.x + from.x, box.y + from.y);
        await page.mouse.down();
        await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 10 });
        await page.mouse.up();
    }

    test("dragging the slider's handle zooms the activity chart", async ({
        page,
    }) => {
        const labels = dayLabels();
        const chart = await openChart(page, "chart-activity");
        const plot = await plotEdges(page, chart);
        expect(await visibleDays(page, chart, plot, labels)).toEqual({
            first: 0,
            last: DAYS - 1,
        });

        const middle = (plot.start + plot.end) / 2;
        // Inside the slider, which runs along the chart's bottom.
        const sliderY = (await boxOf(chart)).height - 14;
        await drag(
            page,
            chart,
            // The part of the handle that is over the plot.
            { x: plot.start + 3, y: sliderY },
            { x: middle, y: sliderY },
        );

        // The first half is out of view; the end has not moved.
        await expect(async () => {
            const { first, last } = await visibleDays(
                page,
                chart,
                plot,
                labels,
            );
            expect(first).toBeGreaterThanOrEqual(DAYS / 2 - 2);
            expect(first).toBeLessThanOrEqual(DAYS / 2 + 2);
            expect(last).toBe(DAYS - 1);
        }).toPass({ timeout: 10000 });
    });

    test("the wheel zooms the member growth chart", async ({ page }) => {
        const labels = dayLabels();
        const chart = await openChart(page, "chart-member-growth");
        const plot = await plotEdges(page, chart);
        expect(await visibleDays(page, chart, plot, labels)).toEqual({
            first: 0,
            last: DAYS - 1,
        });

        const box = await boxOf(chart);
        await page.mouse.move(
            box.x + (plot.start + plot.end) / 2,
            box.y + box.height / 2,
        );
        for (let turn = 0; turn < 5; turn++) {
            await page.mouse.wheel(0, -120);
        }

        // Zoomed in around the pointer, so both ends moved inwards.
        await expect(async () => {
            const { first, last } = await visibleDays(
                page,
                chart,
                plot,
                labels,
            );
            expect(first).toBeGreaterThan(0);
            expect(last).toBeLessThan(DAYS - 1);
            expect(last).toBeGreaterThan(first);
        }).toPass({ timeout: 10000 });
    });

    test("the contributors chart scrolls past the first five people", async ({
        page,
    }) => {
        const chart = await openChart(page, "chart-contributors");
        const { width, height } = await boxOf(chart);
        // The rows fill the chart from 4px down to the legend's 36px.
        const rowHeight = (height - 40) / VISIBLE_ROWS;
        const visiblePeople = async () => {
            const names: string[] = [];
            for (let row = 0; row < VISIBLE_ROWS; row++) {
                const point = { x: width / 2, y: 4 + rowHeight * (row + 0.5) };
                names.push(await labelAt(page, chart, point, PERSON_LABEL));
            }
            return names;
        };
        expect(await visiblePeople()).toEqual(PEOPLE.slice(0, VISIBLE_ROWS));

        // The slider is the thin bar on the right; it starts at the top.
        const slider = { x: width - 10, y: 4 + rowHeight };
        await drag(page, chart, slider, { x: slider.x, y: height - 40 });

        await expect(async () => {
            expect(await visiblePeople()).toEqual(PEOPLE.slice(-VISIBLE_ROWS));
        }).toPass({ timeout: 10000 });
    });
});
