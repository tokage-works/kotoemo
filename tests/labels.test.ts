import { expect, it } from "vitest";
import { shortcutFrom, shortcutLabel } from "../src/app/labels";

const none = { ctrl: false, alt: false, shift: false, meta: false };

it("ショートカットを、キーの刻印に近い形で見せる", () => {
  expect(shortcutLabel("Control+Alt+KeyE")).toBe("Ctrl+Alt+E");
  expect(shortcutLabel("Super+Digit1")).toBe("Win+1");
  expect(shortcutLabel("Alt+Space")).toBe("Alt+Space");
});

it("修飾キーだけでは決めない", () => {
  expect(shortcutFrom({ ...none, code: "ControlLeft", ctrl: true })).toBeNull();
  expect(shortcutFrom({ ...none, code: "KeyE", ctrl: true, alt: true })).toBe("Control+Alt+KeyE");
  expect(shortcutFrom({ ...none, code: "F9" })).toBe("F9");
  expect(shortcutFrom({ ...none, code: "BracketLeft", ctrl: true, alt: true })).toBe("");
});
