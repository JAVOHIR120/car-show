// A small DevTools-protocol client for the game's test scripts: connect to a page, evaluate
// expressions (awaiting promises), capture the screen, press keys, collect exceptions and errors.
//   import { connect } from './cdp.mjs'; const page = await connect(9334);
import { writeFileSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function connect(port, { timeoutMs = 60000, match = null } = {}) {
  const until = Date.now() + timeoutMs;
  let target = null;
  while (!target && Date.now() < until) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      // the first page, or the one `match` picks (a test with two windows)
      target = list.find((t) => t.type === 'page' && (!match || match(t)));
    } catch {
      /* not up yet */
    }
    if (!target) await sleep(400);
  }
  if (!target) throw new Error(`no page on port ${port}`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let id = 0;
  const pending = new Map();
  const logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
    if (m.method === 'Runtime.exceptionThrown') logs.push(`exception: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) {
      logs.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 400)}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((r) => {
      const i = ++id;
      pending.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send('Runtime.enable');
  await send('Page.enable');
  const page = {
    send,
    logs,
    sleep,
    /** Evaluate an expression in the page (promises awaited); a thrown error comes back as "ERR …". */
    async ev(expression) {
      const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (res.result?.exceptionDetails) return `ERR ${res.result.exceptionDetails.exception?.description ?? res.result.exceptionDetails.text}`;
      return res.result?.result?.value;
    },
    /** Poll until the expression is truthy. */
    async waitFor(expression, ms = 120000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const v = await page.ev(expression);
        if (v && !(typeof v === 'string' && v.startsWith('ERR'))) return v;
        await sleep(400);
      }
      throw new Error(`timed out waiting for ${expression}`);
    },
    async shot(file) {
      const s = await send('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(s.result.data, 'base64');
      if (file) writeFileSync(file, buf);
      return buf;
    },
    /** A key pressed and left down (several keys can be held at once), and let go. */
    async keyDown(code, key, vk) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    },
    async keyUp(code, key, vk) {
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    },
    async key(code, key, vk, holdMs = 60) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await sleep(holdMs);
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    },
    async click(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    },
    close() {
      ws.close();
    },
  };
  return page;
}
