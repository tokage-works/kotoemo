// 画面の確認で使う、押す・打つ・待つ・確かめる。
const CODES = {
  Enter: 13,
  Escape: 27,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Delete: 46,
  F5: 116,
  F10: 121,
  Tab: 9,
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function actions(page) {
  const failures = [];
  let passed = 0;
  const modifiers = (m) => (m.alt ? 1 : 0) + (m.ctrl ? 2 : 0) + (m.shift ? 8 : 0);
  const self = {
    failures,
    get passed() {
      return passed;
    },
    check(name, ok, detail = "") {
      if (ok) passed++;
      else failures.push(name);
      console.log(`${ok ? "OK" : "NG"}  ${name}${ok || detail === "" ? "" : `  → ${JSON.stringify(detail)}`}`);
    },
    async until(expression, ms = 4000) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(30))
        if (await page.run(`Boolean(${expression})`)) return true;
      return false;
    },
    async key(key, m = {}) {
      const digit = /^[0-9]$/.test(key);
      const code = digit ? `Digit${key}` : /^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : key;
      const vk = CODES[key] ?? key.toUpperCase().charCodeAt(0);
      const base = {
        key,
        code,
        windowsVirtualKeyCode: vk,
        modifiers: modifiers(m),
      };
      // ボタンは、文字を伴う Enter でないと押されない
      const down = key === "Enter" ? { type: "keyDown", text: "\r" } : { type: "rawKeyDown" };
      await page.send("Input.dispatchKeyEvent", { ...down, ...base });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    },
    /** 日本語も、変換を終えた文字として入る */
    type: (text) => page.send("Input.insertText", { text }),
    async point(selector) {
      const at = await page.run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
        e.scrollIntoView({ block: "nearest" });
        const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      if (!at) throw new Error(`${selector} が見つからない`);
      return at;
    },
    async hover(selector) {
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        ...(await self.point(selector)),
      });
    },
    async click(selector, { button = "left", ...m } = {}) {
      const at = {
        ...(await self.point(selector)),
        button,
        clickCount: 1,
        modifiers: modifiers(m),
      };
      await page.send("Input.dispatchMouseEvent", {
        ...at,
        type: "mouseMoved",
        button: "none",
      });
      await page.send("Input.dispatchMouseEvent", {
        ...at,
        type: "mousePressed",
      });
      await page.send("Input.dispatchMouseEvent", {
        ...at,
        type: "mouseReleased",
      });
    },
    async wheel(selector, deltaY, m = {}) {
      await page.send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        ...(await self.point(selector)),
        deltaX: 0,
        deltaY,
        modifiers: modifiers(m),
      });
    },
  };
  return self;
}
