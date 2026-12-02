import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Hint } from "./FormParts";

describe("Hint (the ? next to a label)", () => {
  it("shows on click and goes away on a click elsewhere, so it never stays over the fields", async () => {
    const u = userEvent.setup();
    render(<div><Hint>Explains the lead-in</Hint><button>Fixed</button></div>);
    const tip = screen.getByRole("tooltip", { hidden: true });
    expect(tip).toHaveClass("invisible");
    await u.click(screen.getByRole("button", { name: "More information" }));
    expect(tip).toHaveClass("visible");
    await u.click(screen.getByRole("button", { name: "Fixed" }));
    await waitFor(() => expect(tip).toHaveClass("invisible"));
  });

  it("shows on hover, hides when the pointer leaves and on Escape", async () => {
    const u = userEvent.setup();
    render(<Hint>Explains</Hint>);
    const q = screen.getByRole("button", { name: "More information" });
    const tip = screen.getByRole("tooltip", { hidden: true });
    await u.hover(q);
    expect(tip).toHaveClass("visible");
    await u.unhover(q);
    expect(tip).toHaveClass("invisible");
    await u.click(q);
    expect(tip).toHaveClass("visible");
    await u.keyboard("{Escape}");
    expect(tip).toHaveClass("invisible");
  });
});
