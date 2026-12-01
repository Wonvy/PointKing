import { describe, expect, it } from "vitest";
import { notesFor } from "./updates";

const notes = "## 中文\n\n- 本机分享\n\n## English\n\n- Share from this computer\n";

describe("notesFor", () => {
  it("shows the section for the interface language", () => {
    expect(notesFor(notes, "zh")).toBe("- 本机分享");
    expect(notesFor(notes, "en")).toBe("- Share from this computer");
  });

  it("keeps notes without language sections as they are", () => {
    expect(notesFor("- One fix\n", "en")).toBe("- One fix");
    expect(notesFor("## What's new\n- A", "zh")).toBe("## What's new\n- A");
  });
});
