/**
 * @jest-environment jsdom
 */
import { render } from "@testing-library/react";
import * as echarts from "echarts";
import type { LineSeriesOption } from "echarts";

import {
    ActivityChart,
    StatusDonut,
} from "@/features/dashboard/components/chart-widgets";
import type { EChartProps } from "@/features/dashboard/components/echart";
import { readChartPalette } from "@/features/dashboard/lib/chart-theme";
import type { ActivityPoint, StatusSlice } from "@/features/dashboard/types";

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
    { status: "TODO", label: "To Do", count: 3 },
    { status: "IN_PROGRESS", label: "In Progress", count: 0 },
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
                "To Do: 3",
                "In Progress: 0",
                "Review: 1",
                "Completed: 2",
                // On the slices themselves; the empty one has none.
                "Backlog",
                "To Do",
                "Review",
                "Completed",
            ]),
        );
        expect(labels).not.toContain("In Progress");
        chart.dispose();
    });
});
