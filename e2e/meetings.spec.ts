import { expect, test, type APIRequestContext } from '@playwright/test';
import { readFileSync } from 'node:fs';

async function hostOf(request: APIRequestContext) {
  const { room, hostKey } = await (await request.get('/api/new-room')).json();
  const { token } = await (await request.post('/api/token', { data: { room, name: 'Host', hostKey } })).json();
  return { room, token, headers: { authorization: `Bearer ${token}` } };
}

test('home → new meeting → pre-join shows camera, mic and devices', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /meetings that belong to you/i })).toBeVisible();
  await page.getByRole('button', { name: 'New meeting' }).click();
  await expect(page).toHaveURL(/\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  await expect(page.getByRole('heading', { name: 'Ready to join?' })).toBeVisible();
  await expect(page.locator('video')).toBeVisible();
  await expect(page.getByLabel('Microphone', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Join now' })).toBeDisabled(); // no name yet
  await page.getByPlaceholder('e.g. Ada Lovelace').fill('Ada');
  await expect(page.getByRole('button', { name: 'Join now' })).toBeEnabled();
});

test('joining without a media server shows a clear error', async ({ page }) => {
  await page.goto('/e2e-no-media');
  await page.getByPlaceholder('e.g. Ada Lovelace').fill('Ada');
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByText(/Couldn't connect to the media server/)).toBeVisible({ timeout: 15_000 });
});

test('passcode: wrong code is rejected, right code goes through to the waiting room; host can deny', async ({ page, request }) => {
  const host = await hostOf(request);
  await request.post('/api/host/settings', { headers: host.headers, data: { passcode: 'Sesame42', waitingRoom: true } });

  await page.goto(`/${host.room}`);
  await page.getByPlaceholder('e.g. Ada Lovelace').fill('Guest Gus');
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByRole('heading', { name: 'Enter the meeting passcode' })).toBeVisible();

  await page.getByLabel('Passcode').fill('nope1234');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByText('Wrong passcode.')).toBeVisible();

  await page.getByLabel('Passcode').fill('Sesame42');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for the host to let you in' })).toBeVisible();

  const { lobby } = await (await request.get('/api/host/status', { headers: host.headers })).json();
  expect(lobby.map((e: { name: string }) => e.name)).toEqual(['Guest Gus']);
  await request.post('/api/host/deny', { headers: host.headers, data: { id: lobby[0].id } });
  await expect(page.getByRole('heading', { name: "The host didn't let you in" })).toBeVisible({ timeout: 10_000 });
});

test('invite links with ?pwd= skip the passcode prompt; admitted guests move on to connect', async ({ page, request }) => {
  const host = await hostOf(request);
  await request.post('/api/host/settings', { headers: host.headers, data: { passcode: 'Open1234', waitingRoom: true } });
  await page.goto(`/${host.room}?pwd=Open1234`);
  await page.getByPlaceholder('e.g. Ada Lovelace').fill('Linked Lin');
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for the host to let you in' })).toBeVisible();
  await request.post('/api/host/admit', { headers: host.headers, data: { all: true } });
  // No LiveKit in this test, so "admitted" shows up as the next step failing to reach media.
  await expect(page.getByText(/Couldn't connect to the media server/)).toBeVisible({ timeout: 15_000 });
});

test('schedule a meeting: invitation, calendar file and upcoming list', async ({ page, request }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('openhuddle:name', 'Michael'));
  await page.reload();
  await page.getByRole('button', { name: 'Schedule' }).click();
  await page.getByPlaceholder('OpenHuddle meeting').fill('Design review');
  await page.getByLabel(/Waiting room/).check();
  await page.getByRole('button', { name: 'Schedule', exact: true }).last().click();
  await expect(page.getByRole('heading', { name: 'Meeting scheduled' })).toBeVisible();

  const invite = await page.locator('pre.invite').innerText();
  expect(invite).toContain('Michael is inviting you');
  const room = /Meeting code: (\S+)/.exec(invite)![1];
  const pwd = /Passcode: (\S+)/.exec(invite)![1];

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Apple \/ other/ }).click();
  const ics = readFileSync(await (await download).path()!, 'utf8');
  expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
  expect(ics).toContain('SUMMARY:Design review');

  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('region', { name: 'Your scheduled meetings' })).toContainText('Design review');

  // Security is already in place before the host arrives.
  expect((await request.post('/api/token', { data: { room, name: 'Early' } })).status()).toBe(401);
  expect((await request.post('/api/token', { data: { room, name: 'Early', passcode: pwd } })).status()).toBe(202);
});
