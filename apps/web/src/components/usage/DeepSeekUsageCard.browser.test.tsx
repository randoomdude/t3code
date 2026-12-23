import { expect, it, vi } from "vite-plus/test";
import "~/index.css";
import { render } from "../../../test/render";
import { DeepSeekUsageCard } from "./DeepSeekUsageCard";

const today = {
  requests: 14,
  input: 1000,
  output: 200,
  reasoning: 50,
  cached: 3000,
  cost: 0,
  limits: 2,
};
const week = { ...today, requests: 80, input: 2000000 };
const lastLimitAt = "2026-01-01T00:00:00.000Z";

it("shows local totals and expires the retry hint without declaring a reset", async () => {
  const now = Date.parse(lastLimitAt);
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    const retryAt = new Date(now + 3723000).toISOString();
    await using screen = await render(
      <DeepSeekUsageCard usage={{ today, week, lastLimitAt, retryAt }} />,
    );
    await expect.element(screen.getByText((4250).toLocaleString())).toBeVisible();
    await expect.element(screen.getByText("80")).toBeVisible();
    await expect.element(screen.getByText("Suggested retry in 01:02:03")).toBeVisible();
    clock.mockReturnValue(Date.parse(retryAt));
    await expect
      .element(screen.getByText(/Suggested retry time passed/), { timeout: 3000 })
      .toBeVisible();
  } finally {
    clock.mockRestore();
  }
});

it("shows recovery for a later successful step", async () => {
  await using screen = await render(
    <DeepSeekUsageCard
      usage={{ today, week, lastLimitAt, lastSuccessAt: "2026-01-01T00:15:00Z" }}
    />,
  );
  await expect.element(screen.getByText("A later request succeeded.")).toBeVisible();
});
