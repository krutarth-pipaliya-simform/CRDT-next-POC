/**
 * @jest-environment jsdom
 */
import { render } from "@testing-library/react";
import * as echarts from "echarts";
import type { LineSeriesOption } from "echarts";

import {
    ActivityChart,
    MemberGrowthChart,
    StatusDonut,
} from "@/features/dashboard/components/chart-widgets";
import type { EChartProps } from "@/features/dashboard/components/echart";
import { readChartPalette } from "@/features/dashboard/lib/chart-theme";
import type {
    ActivityPoint,
    MemberGrowthPoint,
    StatusSlice,
} from "@/features/dashboard/types";

let drawn: EChartProps | undefined;
jest.mock("@/features/dashboard/components/echart", () => ({
    EChart: (props: EChartProps) => {
        drawn = props;
        return null;
    },
}));
jest.mock("@/hooks/use-theme", () => ({
    useTheme: () => ({ resolvedTheme: "light" }),
}));

const POINTS: ActivityPoint[] = ["Dec 21", "Dec 22"].map((label, index) => ({
    date: `2026-12-2${index + 1}`,
    label,
    tasksCreated: 4,
    tasksCompleted: 2,
    documents: 1,
    messages: 3,
}));

const SLICES: StatusSlice[] = [
    { status: "BACKLOG", label: "Backlog", count: 4 },
    { status: "TODO", label: "To do", count: 3 },
    { status: "IN_PROGRESS", label: "In progress", count: 0 },
    { status: "REVIEW", label: "Review", count: 1 },
    { status: "DONE", label: "Completed", count: 2 },
];

/** Draws an option with the real library and returns the SVG and the chart. */
function draw(
    option: EChartProps["option"] | undefined,
    width: number,
    height: number,
) {
    if (!option) throw new Error("No option to draw");
    const chart = echarts.init(null, undefined, {
        renderer: "svg",
        ssr: true,
        width,
        height,
    });
    chart.setOption({ ...option, animation: false });
    const holder = document.createElement("div");
    holder.innerHTML = chart.renderToSVGString();
    return {
        chart,
        holder,
        texts: Array.from(holder.querySelectorAll("text")),
    };
}

/** An SVG text's vertical position: its own `y` plus its transform's. */
function yOf(text: SVGTextElement): number {
    const [, translate = "0"] =
        text
            .getAttribute("transform")
            ?.match(/translate\([-\d.]+[ ,]+([-\d.]+)\)/) ?? [];
    return Number(text.getAttribute("y") ?? 0) + Number(translate);
}

// jsdom has no canvas and logs an error; without a context ECharts estimates
// text widths instead.
beforeAll(() => {
    jest.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

describe("ActivityChart", () => {
    const NAMES = ["Tasks created", "Tasks completed", "Documents", "Messages"];

    it.each([240, 300, 360, 480, 481, 800])(
        "keeps the legend above the plot at %d px wide",
        (width) => {
            render(<ActivityChart points={POINTS} />);
            const { chart, texts } = draw(drawn?.option, width, 340);

            const legend = texts.filter((text) =>
                NAMES.includes(text.textContent ?? ""),
            );
            expect(legend).toHaveLength(4);
            const legendBottom = Math.max(...legend.map(yOf)) + 8;
            // The axis maximum (4) is the top edge of the plot, and its label
            // reaches half a line above it.
            const plotTop = chart.convertToPixel({ yAxisIndex: 0 }, 4) - 6;
            expect(plotTop).toBeGreaterThan(legendBottom);
            chart.dispose();
        },
    );

    it("tells every line apart by colour or pattern, in the legend too", () => {
        render(<ActivityChart points={POINTS} />);
        const looks = [drawn?.option.series].flat().map((entry) => {
            const { color, type } = (entry as LineSeriesOption).lineStyle ?? {};
            return `${String(color)} ${String(type)}`;
        });
        expect(new Set(looks).size).toBe(4);

        // Switched off must look dimmer, not brighter, than switched on.
        const { open } = readChartPalette("light");
        expect(drawn?.option.legend).toMatchObject({
            inactiveColor: open,
            lineStyle: { inactiveColor: open },
        });

        // Without a plot, the only dashed strokes left are the legend's.
        const { chart, holder } = draw(
            { ...drawn?.option, xAxis: { show: false, data: [] } },
            800,
            340,
        );
        const patterns = Array.from(
            holder.querySelectorAll("path[stroke-dasharray]"),
        ).map((path) => path.getAttribute("stroke-dasharray"));
        expect(new Set(patterns).size).toBe(2);
        chart.dispose();
    });
});

describe("the zoom slider's dates", () => {
    const days = Array.from({ length: 30 }, (_, index) => ({
        date: `2026-12-${String(index + 1).padStart(2, "0")}`,
        label: `Dec ${index + 1}`,
    }));
    const activity: ActivityPoint[] = days.map((day) => ({
        ...day,
        tasksCreated: 4,
        tasksCompleted: 2,
        documents: 1,
        messages: 3,
    }));
    const growth: MemberGrowthPoint[] = days.map((day, index) => ({
        ...day,
        joined: 1,
        total: index + 1,
    }));
    const WIDTH = 340;
    // Three letters of the 10px font, whose letters are 0.6em wide. Without a
    // canvas ECharts takes 1em, so only the label's inner end is right.
    const LABEL_WIDTH = 18;

    /** Left and right end of both dates, with `off` switched off in the legend. */
    function dateEnds(off: string[]) {
        const { chart } = draw(drawn?.option, WIDTH, 300);
        for (const name of off) {
            chart.dispatchAction({ type: "legendToggleSelect", name });
        }
        // The slider shows its dates while the pointer is over it.
        const ends = chart
            .getZr()
            .storage.getDisplayList(true, true)
            .filter((shape) => /^Dec$/.test(String(shape.style?.text ?? "")))
            .map((shape) => {
                const box = shape.getBoundingRect().clone();
                box.applyTransform(shape.transform ?? null);
                return shape.style?.textAlign === "right"
                    ? {
                          left: box.x + box.width - LABEL_WIDTH,
                          right: box.x + box.width,
                      }
                    : { left: box.x, right: box.x + LABEL_WIDTH };
            });
        chart.dispose();
        return ends;
    }

    it.each([
        ["activity, every line on", "activity", []],
        [
            "activity, every line off",
            "activity",
            ["Tasks created", "Tasks completed", "Documents", "Messages"],
        ],
        ["member growth, both on", "growth", []],
        ["member growth without Joined", "growth", ["Joined"]],
        ["member growth without Members", "growth", ["Members"]],
    ])("fit inside a phone-sized chart: %s", (_name, which, off) => {
        render(
            which === "activity" ? (
                <ActivityChart points={activity} />
            ) : (
                <MemberGrowthChart points={growth} />
            ),
        );
        const ends = dateEnds(off);
        expect(ends).toHaveLength(2);
        for (const { left, right } of ends) {
            expect(left).toBeGreaterThanOrEqual(0);
            expect(right).toBeLessThanOrEqual(WIDTH);
        }
    });
});

describe("StatusDonut", () => {
    it("exports an image that names every status with its count", () => {
        render(<StatusDonut slices={SLICES} />);
        const png = drawn?.exportable?.png;
        const { chart, texts } = draw(
            png?.option,
            png?.width ?? 0,
            png?.height ?? 0,
        );
        const labels = texts.map((text) => text.textContent);
        expect(labels).toEqual(
            expect.arrayContaining([
                "Backlog: 4",
                "To do: 3",
                "In progress: 0",
                "Review: 1",
                "Completed: 2",
                // On the slices themselves; the empty one has none.
                "Backlog",
                "To do",
                "Review",
                "Completed",
            ]),
        );
        expect(labels).not.toContain("In progress");
        chart.dispose();
    });
});
