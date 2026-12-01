// Browser E2E acceptance against the production-like docker environment
// (deploy/docker-compose.e2e.yml). Covers the critical Must scenarios end-to-end:
// invitation-only registration, login, collection creation/publish, contribution
// claim with receipt upload, moderator confirm, personal statistics, audit views.
//
// Usage: node e2e/browser/run.mjs  (see e2e/README.md for prerequisites)
import { connectCdp, createChecker, sleep } from './cdp.mjs';
import { createApi, extractToken, waitMailpitMessage, writeTestPng } from './helpers.mjs';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:9080';
const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? 'http://localhost:9025';
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? 'admin@e2e.local';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? 'e2e-admin-password';
const RUN_ID = Date.now().toString(36);
const PAYER_EMAIL = `e2e-payer-${RUN_ID}@test.local`;
const PAYER_PASSWORD = 'payer-pass-123';
const RECEIPT_PATH = `/tmp/e2e-receipt-${RUN_ID}.png`;

createApi(BASE_URL); // reserved for future api-assisted steps
const cdp = await connectCdp();
const { check } = createChecker();

await writeTestPng(RECEIPT_PATH);

// React-controlled input setter: works for text and date inputs alike.
async function setInput(name, value) {
  const ok = await cdp.evaluate(`(() => {
    const input = document.querySelector('input[name="${name}"],textarea[name="${name}"]');
    if (!input) return false;
    const proto = input.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  if (!ok) throw new Error(`input not found: ${name}`);
}

async function clickSubmit(text) {
  const ok = await cdp.evaluate(`(() => {
    const button = [...document.querySelectorAll('button[type="submit"],button')].find(
      (candidate) => candidate.textContent.trim() === ${JSON.stringify(text)} && !candidate.disabled,
    );
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!ok) throw new Error(`submit button not found: ${text}`);
}

try {
  // --- 1. Admin login through the real UI behind Caddy ---
  await cdp.loginAs(BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD);
  check('admin login through caddy', true);
  const sessionOk = await cdp.evaluate(`fetch('/api/v1/auth/session').then((r) => r.ok)`);
  check('session cookie works over localhost http (Secure + trustworthy origin)', sessionOk === true);

  // --- 2. Invitation-only registration: invite payer via admin UI ---
  await cdp.evaluate(`location.href = '/admin/invitations'`);
  await cdp.waitFor(`!!document.querySelector('input[name="email"]')`, 10000);
  await setInput('email', PAYER_EMAIL);
  await setInput('displayName', 'E2E Плательщик');
  await clickSubmit('Отправить приглашение');
  await cdp.waitFor(`document.body.innerText.includes('Приглашение отправлено')`, 10000);
  check('invitation sent from admin ui', true);

  // --- 3. Accept invitation: token from Mailpit, password set through UI ---
  const invitation = await waitMailpitMessage(MAILPIT_URL, PAYER_EMAIL);
  const token = extractToken(invitation.Text ?? invitation.HTML ?? '');
  if (!token) throw new Error('invitation token not found in mailpit message');
  await cdp.send('Network.clearBrowserCookies');
  await cdp.send('Page.navigate', { url: `${BASE_URL}/accept-invitation?token=${token}` });
  await sleep(2500);
  await cdp.waitFor(`!!document.querySelector('input[name="displayName"]')`, 10000);
  await setInput('displayName', 'E2E Плательщик');
  await setInput('password', PAYER_PASSWORD);
  await setInput('repeatPassword', PAYER_PASSWORD);
  await clickSubmit('Создать аккаунт');
  await sleep(2500);
  const registered = await cdp.evaluate(
    `fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: '${PAYER_EMAIL}', password: '${PAYER_PASSWORD}' }) }).then((r) => r.status)`,
  );
  check('invitation-only registration completes', registered === 200);

  // --- 4. Admin creates and publishes a collection through the UI ---
  await cdp.loginAs(BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD);
  await cdp.evaluate(`location.href = '/collections/new'`);
  await cdp.waitFor(`!!document.querySelector('input[name="title"]')`, 8000);
  const title = `E2E Сбор ${RUN_ID}`;
  await setInput('title', title);
  await setInput('goal', 'E2E цель');
  await setInput('description', 'E2E описание');
  const fmt = (d) => d.toISOString().slice(0, 10);
  const start = new Date(Date.now());
  const end = new Date(Date.now() + 86400000 * 120);
  await setInput('startDate', fmt(start));
  await setInput('endDate', fmt(end));
  if (await cdp.evaluate(`!!document.querySelector('input[name="fixedAmount"]')`)) {
    await setInput('fixedAmount', '500');
  }
  await clickSubmit('Создать черновик');
  await cdp.waitFor(`location.pathname.startsWith('/collections/') && !location.pathname.endsWith('/new') && !!document.querySelector('h1')`, 12000);
  check('collection created through ui', true);
  await cdp.clickButton('Опубликовать');
  await sleep(600);
  await cdp.clickInDialog('Опубликовать', 'Опубликовать');
  await cdp.waitFor(
    `[...document.querySelectorAll('span')].some((s) => s.innerText.toLowerCase().includes('активный'))`,
    10000,
  );
  check('collection published', true);
  const collectionUrl = await cdp.evaluate('location.pathname');

  // --- 5. Payer claims contribution with receipt through the UI ---
  await cdp.loginAs(BASE_URL, PAYER_EMAIL, PAYER_PASSWORD);
  await cdp.evaluate(`location.href = '${collectionUrl}'`);
  await cdp.waitFor(`document.body.innerText.includes('Оплатил')`, 10000);
  await cdp.clickButton('Оплатил');
  await cdp.waitFor(`!!document.querySelector('.mantine-Modal-content input[type="file"]')`, 8000);
  await cdp.setFileInput('Заявить об оплате', RECEIPT_PATH);
  await sleep(1000);
  const clicked = await cdp.evaluate(`(() => {
    const dialog = [...document.querySelectorAll('.mantine-Modal-content')].find((d) => d.innerText.includes('Заявить об оплате'));
    if (!dialog) return 'no-dialog';
    const button = [...dialog.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Отправить заявку' && !b.disabled);
    if (!button) return 'no-button';
    button.click();
    return 'clicked';
  })()`);
  if (clicked !== 'clicked') throw new Error(`claim submit failed: ${clicked}`);
  await cdp.waitFor(`document.body.innerText.toLowerCase().includes('заявлен')`, 15000);
  check('payer claim with receipt is pending', true);

  // --- 6. Moderator confirms through the UI ---
  await cdp.loginAs(BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD);
  await cdp.evaluate(`location.href = '${collectionUrl}'`);
  await cdp.waitFor(`document.body.innerText.toLowerCase().includes('заявлен')`, 10000);
  await cdp.clickButton('Подтвердить');
  await sleep(600);
  await cdp.clickInDialog('Подтвердить', 'Подтвердить');
  await cdp.waitFor(`document.body.innerText.toLowerCase().includes('подтверждён')`, 15000);
  check('moderator confirm through ui', true);

  // --- 7. Statistics visible for payer ---
  await cdp.loginAs(BASE_URL, PAYER_EMAIL, PAYER_PASSWORD);
  await cdp.evaluate(`location.href = '/statistics'`);
  await cdp.waitFor(`document.body.innerText.includes('Подтверждено за период')`, 10000);
  const statsHasCollection = await cdp.evaluate(`document.body.innerText.includes(${JSON.stringify(title)})`);
  check('statistics shows confirmed collection for payer', statsHasCollection);

  // --- 8. Audit pages render with Russian labels ---
  await cdp.loginAs(BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD);
  await cdp.evaluate(`location.href = '/admin/audit'`);
  await cdp.waitFor(`document.body.innerText.match(/вход|сбор/i)`, 10000);
  check('global audit renders russian labels', true);
  await cdp.evaluate(`location.href = '${collectionUrl}/audit'`);
  await cdp.waitFor(`document.body.innerText.match(/опубликован|взнос|подтвержд/i)`, 10000);
  check('collection audit renders events', true);

  // --- 9. Mobile viewport smoke ---
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Page.navigate', { url: BASE_URL });
  await sleep(2500);
  const mobileOk = await cdp.evaluate(`document.body.innerText.length > 10 && document.documentElement.scrollWidth <= 430`);
  check('mobile viewport renders without horizontal overflow', mobileOk);
  await cdp.send('Emulation.clearDeviceMetricsOverride');

  // --- 10. No console errors / exceptions throughout ---
  const realErrors = cdp.consoleMessages.filter((m) => m.toLowerCase().includes('error') && !m.includes('favicon'));
  check('no console errors', realErrors.length === 0);
  check('no page exceptions', cdp.exceptions.length === 0);
} finally {
  cdp.close();
}

console.log('\nAll browser E2E checks passed');
