import { describe, expect, it } from "vitest";
import { translate } from "./index";

describe("translate", () => {
  it("picks the singular form only for exactly one", () => {
    expect(translate("en", "pages", { n: 1 })).toBe("1 page");
    expect(translate("en", "pages", { n: 0 })).toBe("0 pages");
    expect(translate("en", "pages", { n: 3 })).toBe("3 pages");
    expect(translate("zh", "pages", { n: 1 })).toBe("1 页");
  });
});
