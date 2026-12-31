/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { init } from "echarts";

import { EChart } from "@/features/dashboard/components/echart";
import { downloadFile } from "@/features/dashboard/lib/chart-export";

jest.mock("echarts", () => ({ init: jest.fn() }));
jest.mock("@/features/dashboard/lib/chart-export", () => ({
    ...jest.requireActual("@/features/dashboard/lib/chart-export"),
    downloadFile: jest.fn(),
}));

function fakeChart(url: string) {
    return {
        setOption: jest.fn(),
        getDataURL: jest.fn(() => url),
        resize: jest.fn(),
        dispose: jest.fn(),
    };
}

const CSV = { headers: ["a"], rows: [] };
const png = { option: { legend: {} }, width: 640, height: 280 };

beforeEach(() => {
    global.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
    };
});

async function clickPng() {
    const button = await screen.findByRole("button", { name: /as PNG/ });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() => expect(downloadFile).toHaveBeenCalled());
}

describe("EChart PNG export", () => {
    it("saves the chart on screen by default", async () => {
        const onScreen = fakeChart("data:screen");
        jest.mocked(init).mockReturnValueOnce(onScreen as never);
        render(
            <EChart
                option={{}}
                ariaLabel="c"
                exportable={{ title: "Status", csv: CSV }}
            />,
        );
        await clickPng();
        expect(downloadFile).toHaveBeenCalledWith("status.png", "data:screen");
    });

    it("draws the file's own version off screen and releases it", async () => {
        const offscreen = fakeChart("data:file");
        jest.mocked(init)
            .mockReturnValueOnce(fakeChart("data:screen") as never)
            .mockReturnValueOnce(offscreen as never);
        render(
            <EChart
                option={{}}
                ariaLabel="c"
                exportable={{ title: "Status", csv: CSV, png }}
            />,
        );
        await clickPng();
        expect(offscreen.setOption).toHaveBeenCalledWith({
            legend: {},
            animation: false,
        });
        expect(offscreen.dispose).toHaveBeenCalled();
        expect(downloadFile).toHaveBeenCalledWith("status.png", "data:file");
    });
});
