// Accessibility: no WCAG 2.1 A/AA violations on the screens people see before and around a call.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function scan(page: Page, name: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = violations.map((v) => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')}`);
  expect(summary, `${name} has accessibility problems`).toEqual([]);
}

test('home', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await scan(page, 'home');
});

test('schedule form', async ({ page }) => {
  await page.goto('/?action=schedule');
  await expect(page.getByRole('heading', { name: 'Schedule a meeting' })).toBeVisible();
  await scan(page, 'schedule');
});

test('pre-join', async ({ page }) => {
  await page.goto('/a11y-test-room');
  await expect(page.getByRole('heading', { name: 'Ready to join?' })).toBeVisible();
  await page.waitForTimeout(800); // camera preview settles
  await scan(page, 'pre-join');
});

test('end-to-end encrypted meeting without the key', async ({ page, request }) => {
  const { room } = await (await request.get('/api/new-room?e2ee=1')).json();
  await page.goto(`/${room}`);
  await page.getByPlaceholder('e.g. Ada Lovelace').fill('Bob');
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByRole('heading', { name: /end-to-end encrypted/i })).toBeVisible();
  await scan(page, 'encryption key prompt');
});

test('passcode prompt and waiting room', async ({ page, request }) => {
  const { room, hostKey } = await (await request.get('/api/new-room')).json();
  const { token } = await (await request.post('/api/token', { data: { room, name: 'Host', hostKey } })).json();
  await request.post('/api/host/settings', { headers: { authorization: `Bearer ${token}` }, data: { passcode: 'Sesame42', waitingRoom: true } });
  await page.goto(`/${room}`);
  await page.getByPlaceholder('e.g. Ada Lovelace').fill('Bob');
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByRole('heading', { name: /passcode/i })).toBeVisible();
  await scan(page, 'passcode prompt');
  await page.getByLabel('Passcode').fill('Sesame42');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByRole('heading', { name: /Waiting for the host/ })).toBeVisible();
  await scan(page, 'waiting room');
});

test('error screen', async ({ page }) => {
  await page.goto('/a11y-no-media');
  await page.getByPlaceholder('e.g. Ada Lovelace').fill('Ada');
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByText(/Couldn't connect to the media server/)).toBeVisible({ timeout: 15_000 });
  await scan(page, 'error');
});
