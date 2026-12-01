import { describe, expect, it } from "vitest";
import { formatVideoTime } from "./pages";

describe("formatVideoTime", () => {
  it("does not lose a tenth to floating point", () => {
    expect(formatVideoTime(1.4)).toBe("00:01.4");
    expect(formatVideoTime(3.3)).toBe("00:03.3");
    expect(formatVideoTime(0.29)).toBe("00:00.2");
  });

  it("shows hours only when needed", () => {
    expect(formatVideoTime(65.05)).toBe("01:05.0");
    expect(formatVideoTime(3725.5)).toBe("1:02:05.5");
    expect(formatVideoTime(-2)).toBe("00:00.0");
  });
});
