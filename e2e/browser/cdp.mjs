// Minimal Chrome DevTools Protocol harness for browser E2E tests.
// Uses the system Chrome/Chromium with --remote-debugging-port; no npm dependencies.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForChrome(port = 9222, attempts = 50) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) return await response.json();
    } catch {}
    await sleep(100);
  }
  throw new Error('Chrome DevTools endpoint is not available');
}

export class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.consoleMessages = [];
    this.exceptions = [];
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${message.error.message}`));
        else pending.resolve(message.result);
        return;
      }
      if (message.method === 'Runtime.consoleAPICalled') {
        this.consoleMessages.push(
          message.params.args?.map((arg) => arg.value ?? arg.description ?? '').join(' ') ?? '',
        );
      }
      if (message.method === 'Runtime.exceptionThrown') {
        this.exceptions.push(message.params.exceptionDetails.text);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    const promise = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params }));
    return promise;
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`evaluation failed: ${JSON.stringify(result.exceptionDetails).slice(0, 300)}`);
    }
    return result.result.value;
  }

  async waitFor(expression, timeoutMs = 8000) {
    const startedAt = Date.now();
    for (;;) {
      if (await this.evaluate(`Boolean(${expression})`)) return;
      if (Date.now() - startedAt > timeoutMs) {
        const snapshot = await this.evaluate('document.body.innerText.slice(0, 600)').catch(() => '<no snapshot>');
        throw new Error(`timeout waiting for ${expression}; page text: ${snapshot}`);
      }
      await sleep(120);
    }
  }

  async type(selector, text) {
    await this.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    for (const char of text) {
      await this.send('Input.dispatchKeyEvent', { type: 'char', text: char });
    }
  }

  async clickButton(text) {
    const clicked = await this.evaluate(`(() => {
      const button = [...document.querySelectorAll('button, a')].find(
        (candidate) => candidate.textContent.includes(${JSON.stringify(text)}) && !candidate.disabled,
      );
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`button not found: ${text}`);
  }

  async setFileInput(dialogText, filePath) {
    await this.evaluate(`(() => {
      const dialog = [...document.querySelectorAll('.mantine-Modal-content')].find((d) => d.innerText.includes(${JSON.stringify(dialogText)}));
      if (!dialog) throw new Error('dialog not found');
      dialog.querySelector('input[type="file"]').id = 'e2e-file-input';
      return true;
    })()`);
    const doc = await this.send('DOM.getDocument');
    const node = await this.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#e2e-file-input' });
    await this.send('DOM.setFileInputFiles', { files: [filePath], nodeId: node.nodeId });
  }

  async clickInDialog(title, buttonText) {
    const ok = await this.evaluate(`(() => {
      const dialog = [...document.querySelectorAll('.mantine-Modal-content')].find((d) => d.innerText.includes(${JSON.stringify(title)}));
      if (!dialog) return 'no-dialog';
      const button = [...dialog.querySelectorAll('button')].filter((b) => b.textContent.trim() === ${JSON.stringify(buttonText)}).pop();
      if (!button) return 'no-button';
      button.click();
      return 'clicked';
    })()`);
    if (ok !== 'clicked') throw new Error(`dialog click failed for ${title}/${buttonText}: ${ok}`);
  }

  async loginAs(baseUrl, email, password) {
    await this.send('Network.clearBrowserCookies');
    await this.send('Page.navigate', { url: `${baseUrl}/login` });
    await sleep(2000);
    const hasForm = await this.evaluate(`!!document.querySelector('input[name="email"]')`);
    if (!hasForm) {
      await this.evaluate(`(async () => {
        const session = await fetch('/api/v1/auth/session').then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (session) await fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'x-csrf-token': session.csrfToken } }).catch(() => {});
        return true;
      })()`);
      await this.send('Network.clearBrowserCookies');
      await this.send('Page.navigate', { url: `${baseUrl}/login` });
      await sleep(2000);
    }
    await this.waitFor(`!!document.querySelector('input[name="email"]')`, 12000);
    await this.type('input[name="email"]', email);
    await this.type('input[name="password"]', password);
    await this.clickButton('Войти');
    await this.waitFor(`location.pathname === '/'`, 12000);
    const who = await this.evaluate(
      `fetch('/api/v1/auth/session').then(async (r) => r.ok ? (await r.json()).user.email : 'anon')`,
    );
    if (who !== email) throw new Error(`login mismatch: expected ${email} got ${who}`);
  }

  close() {
    this.ws.close();
  }
}

export async function connectCdp(port = 9222) {
  const targets = await waitForChrome(port);
  const target = targets.find((item) => item.type === 'page');
  if (!target) throw new Error('No Chrome page target');
  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('DOM.enable');
  return cdp;
}

export function createChecker() {
  const results = [];
  return {
    results,
    check(name, condition) {
      if (!condition) throw new Error(`Check failed: ${name}`);
      results.push(name);
      console.log(`  ✓ ${name}`);
    },
  };
}

export { sleep };
