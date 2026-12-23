import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Real two-person calls through a LiveKit server: video both ways, audio, chat, file sharing,
// leaving, and an end-to-end encrypted call. CI starts LiveKit in Docker (see .github/workflows/e2e.yml);
// locally: run `livekit-server --dev`, then E2E_LIVEKIT=1 npm run e2e
test.skip(!process.env.E2E_LIVEKIT, 'needs a LiveKit server (set E2E_LIVEKIT=1)');
test.setTimeout(120_000);

let people = 0;

/** A fresh browser profile per person, so the guest has no host key or saved preferences. */
async function person(browser: Browser) {
  const ctx = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await ctx.newPage();
  const who = `p${++people}`;
  page.on('pageerror', (e) => console.log(`[${who} pageerror] ${e.message}`));
  page.on('console', async (m) => {
    if (m.text().startsWith('[chat] send failed')) {
      const err = await m.args()[1]?.evaluate((e) => (e instanceof Error ? `${e.name}: ${e.message}\n${e.stack}` : JSON.stringify(e))).catch(() => '?');
      console.log(`[${who} send error] ${err}`);
    }
    if (m.type() === 'error' || m.type() === 'warning' || /chat|stream|data/i.test(m.text())) console.log(`[${who} ${m.type()}] ${m.text().slice(0, 600)}`);
  });
  return page;
}

async function join(page: Page, url: string, name: string) {
  await page.goto(url);
  await page.getByPlaceholder('e.g. Ada Lovelace').fill(name);
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect(page.locator('.grid-wrap')).toBeVisible({ timeout: 30_000 });
}

const tileOf = (page: Page, name: string) => page.locator('.tile', { has: page.locator('.nameplate', { hasText: name }) }).first();

/** The other person's camera is decoded and keeps producing new frames (not black, not frozen). */
async function seesVideoOf(page: Page, name: string) {
  const video = tileOf(page, name).locator('video');
  await expect(video).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 30_000 }).toBeGreaterThan(0);
  const frames = () => video.evaluate((v: HTMLVideoElement) => v.getVideoPlaybackQuality().totalVideoFrames);
  const before = await frames();
  await expect.poll(frames, { timeout: 15_000 }).toBeGreaterThan(before + 5);
}

/** The other person's microphone is subscribed and playing. */
async function hearsSomeone(page: Page) {
  await expect
    .poll(() => page.locator('audio').evaluateAll((els) => els.filter((a) => (a as HTMLAudioElement).srcObject && !(a as HTMLAudioElement).paused).length), {
      timeout: 30_000,
    })
    .toBeGreaterThan(0);
}

async function openChat(page: Page) {
  await page.getByRole('button', { name: /^Chat/ }).click();
  const chat = page.getByRole('complementary', { name: 'In-call chat' });
  await expect(chat).toBeVisible();
  return chat;
}

async function say(page: Page, text: string) {
  // A failed send shows this note in the sender's chat; fail fast with it rather than time out later.
  const chat = await openChat(page);
  await chat.getByLabel('Message', { exact: true }).fill(text);
  await chat.getByRole('button', { name: 'Send message' }).click();
  await expect(chat.getByText(/not sent/i)).toHaveCount(0);
  await expect(chat).toContainText(text);
  return chat;
}

test('two people: video and audio both ways, chat, a shared file, and leaving', async ({ browser }) => {
  const ada = await person(browser);
  await ada.goto('/');
  await ada.getByRole('button', { name: 'New meeting' }).click();
  await expect(ada).toHaveURL(/\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  const url = ada.url();
  await join(ada, url, 'Ada');
  await expect(ada.locator('.alone')).toBeVisible();

  const bob = await person(browser);
  await join(bob, url, 'Bob');

  await seesVideoOf(ada, 'Bob');
  await seesVideoOf(bob, 'Ada');
  await hearsSomeone(ada);
  await hearsSomeone(bob);
  await expect(ada.locator('.alone')).toBeHidden();

  // Chat
  await say(ada, 'hello from Ada');
  await expect(bob.getByRole('button', { name: /^Chat, 1 unread/ })).toBeVisible({ timeout: 15_000 });
  const bobChat = await openChat(bob);
  await expect(bobChat).toContainText('hello from Ada');

  // File sharing: Bob sends a file, Ada downloads exactly those bytes.
  await bobChat.locator('input[type=file]').setInputFiles({ name: 'agenda.txt', mimeType: 'text/plain', buffer: Buffer.from('1. Ship 0.1.2\n') });
  await bobChat.getByRole('button', { name: 'Send message' }).click();
  await expect(bobChat.getByText(/not sent/i)).toHaveCount(0);
  const adaChat = ada.getByRole('complementary', { name: 'In-call chat' });
  const link = adaChat.locator('a[download="agenda.txt"]');
  await expect(link).toBeVisible({ timeout: 20_000 });
  const [download] = await Promise.all([ada.waitForEvent('download'), link.click()]);
  expect(readFileSync((await download.path())!, 'utf8')).toBe('1. Ship 0.1.2\n');
  // A file sent without a message shows just the file, not its name repeated as text.
  await expect(adaChat.locator('.msg-body', { hasText: 'agenda.txt' })).toHaveCount(0);

  // Leaving
  await bob.getByRole('button', { name: 'Leave meeting' }).click();
  await expect(tileOf(ada, 'Bob')).toHaveCount(0, { timeout: 20_000 });
  await expect(ada.locator('.alone')).toBeVisible();
});

test('end-to-end encrypted call: both sides decrypt video and chat', async ({ browser }) => {
  const ada = await person(browser);
  await ada.goto('/');
  await ada.getByLabel(/End-to-end encrypted/).check();
  await ada.getByRole('button', { name: 'New meeting' }).click();
  await expect(ada).toHaveURL(/#key=/);
  const url = ada.url();
  await join(ada, url, 'Ada');
  await expect(ada.locator('.tag.e2ee')).toBeVisible();

  const bob = await person(browser);
  await join(bob, url, 'Bob');

  await seesVideoOf(ada, 'Bob');
  await seesVideoOf(bob, 'Ada');
  await hearsSomeone(bob);

  await say(bob, 'secret hello');
  const adaChat = await openChat(ada);
  await expect(adaChat).toContainText('secret hello', { timeout: 15_000 });
  await expect(adaChat).not.toContainText("Couldn't decrypt");
});

/** Ada starts a meeting (as host) and Bob joins it. */
async function meeting(browser: Browser) {
  const ada = await person(browser);
  await ada.goto('/');
  await ada.getByRole('button', { name: 'New meeting' }).click();
  await expect(ada).toHaveURL(/\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  const url = ada.url();
  await join(ada, url, 'Ada');
  const bob = await person(browser);
  await join(bob, url, 'Bob');
  await seesVideoOf(ada, 'Bob');
  return { ada, bob, url };
}

const notice = (page: Page, text: string | RegExp) => page.locator('.notices .notice', { hasText: text });

async function openPeople(page: Page) {
  await page.locator('button[title="People in this meeting"]').click();
  const panel = page.getByRole('complementary', { name: 'People' });
  await expect(panel).toBeVisible();
  return panel;
}

test('raised hands, reactions and host tools: spotlight, mute all, ask to unmute', async ({ browser }) => {
  const { ada, bob } = await meeting(browser);

  await bob.getByRole('button', { name: 'Raise your hand' }).click();
  await expect(notice(ada, 'Bob raised their hand')).toBeVisible({ timeout: 15_000 });

  await bob.getByRole('button', { name: 'Reactions', exact: true }).click();
  await bob.getByRole('menu', { name: 'Send a reaction' }).getByRole('menuitem', { name: 'React 🎉' }).or(bob.getByRole('button', { name: 'React 🎉' })).first().click();
  await expect(ada.locator('.reaction', { hasText: 'Bob' })).toBeVisible({ timeout: 15_000 });

  const people = await openPeople(ada);
  const bobRow = people.locator('.person', { hasText: 'Bob' });
  await bobRow.getByRole('button', { name: 'Spotlight' }).click();
  await expect(notice(bob, 'Ada put you in the spotlight')).toBeVisible({ timeout: 15_000 });

  await expect(bob.getByRole('button', { name: 'Mute microphone' })).toBeVisible();
  await people.getByRole('button', { name: /Mute all/ }).click();
  await expect(bob.getByRole('button', { name: 'Unmute microphone' })).toBeVisible({ timeout: 15_000 });

  await bobRow.getByRole('button', { name: 'Ask to unmute' }).click();
  const ask = bob.getByRole('alertdialog', { name: 'Request to unmute' });
  await expect(ask).toContainText('Ada is asking you to unmute', { timeout: 15_000 });
  await ask.getByRole('button', { name: 'Unmute' }).click();
  await expect(bob.getByRole('button', { name: 'Mute microphone' })).toBeVisible();
  await expect(bobRow.getByLabel('Microphone on')).toBeVisible({ timeout: 15_000 });
});

test('polls: the host asks, a guest votes, the host sees the result', async ({ browser }) => {
  const { ada, bob } = await meeting(browser);

  await ada.getByRole('button', { name: 'Polls', exact: true }).click();
  const adaPolls = ada.getByRole('complementary', { name: 'Polls' });
  await adaPolls.getByRole('button', { name: /New poll/ }).click();
  await adaPolls.getByLabel('Question').fill('Ship on which day?');
  await adaPolls.getByLabel('Answer 1').fill('Tuesday');
  await adaPolls.getByLabel('Answer 2').fill('Friday');
  await adaPolls.getByRole('button', { name: 'Start poll' }).click();

  await bob.getByRole('button', { name: /^Polls, 1 new/ }).click({ timeout: 15_000 });
  const bobPolls = bob.getByRole('complementary', { name: 'Polls' });
  await expect(bobPolls).toContainText('Ship on which day?');
  await bobPolls.getByRole('button', { name: /Tuesday/ }).click();
  await expect(bobPolls.getByRole('button', { name: /Tuesday/ })).toHaveAttribute('aria-pressed', 'true');

  await expect(adaPolls).toContainText('1 vote', { timeout: 15_000 });
});

test('whiteboard: opens for everyone and drawings appear on the other screen', async ({ browser }) => {
  const { ada, bob } = await meeting(browser);

  await ada.getByRole('button', { name: 'Open whiteboard' }).click();
  await expect(notice(bob, 'Ada opened the whiteboard')).toBeVisible({ timeout: 15_000 });
  const bobCanvas = bob.locator('.excalidraw canvas').first();
  await expect(bobCanvas).toBeVisible({ timeout: 30_000 });
  const adaCanvas = ada.locator('.excalidraw canvas').last();
  await expect(adaCanvas).toBeVisible({ timeout: 30_000 });
  await bob.waitForTimeout(1500);
  const before = await bobCanvas.screenshot();

  // Draw a rectangle on Ada's board.
  const box = (await adaCanvas.boundingBox())!;
  await ada.keyboard.press('r');
  await ada.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await ada.mouse.down();
  await ada.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 8 });
  await ada.mouse.up();

  await expect.poll(async () => Buffer.compare(before, await bobCanvas.screenshot()) !== 0, { timeout: 20_000 }).toBe(true);
});

test('waiting room: a new guest waits until the host admits them', async ({ browser }) => {
  const { ada, url } = await meeting(browser);

  const people = await openPeople(ada);
  await people.locator('label.switch', { hasText: 'Waiting room' }).click(); // the switch hides its checkbox
  await expect(people.getByRole('checkbox', { name: /Waiting room/ })).toBeChecked();
  await expect(notice(ada, 'Waiting room on')).toBeVisible({ timeout: 10_000 });

  const carol = await person(browser);
  await carol.goto(url);
  await carol.getByPlaceholder('e.g. Ada Lovelace').fill('Carol');
  await carol.getByRole('button', { name: 'Join now' }).click();
  await expect(carol.getByText('Waiting for the host to let you in')).toBeVisible({ timeout: 15_000 });

  await expect(people.locator('.person', { hasText: 'Carol' })).toBeVisible({ timeout: 15_000 });
  await people.locator('.person', { hasText: 'Carol' }).getByRole('button', { name: 'Admit' }).click();
  await expect(carol.locator('.grid-wrap')).toBeVisible({ timeout: 30_000 });
  await seesVideoOf(carol, 'Ada');
});

test('screen sharing reaches the other person', async ({ browser }) => {
  const { ada, bob } = await meeting(browser);
  await bob.getByRole('button', { name: 'Share your screen' }).click();
  const screen = ada.locator('.tile.screen video');
  await expect(screen).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => screen.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 30_000 }).toBeGreaterThan(0);
  await bob.getByRole('button', { name: 'Stop sharing your screen' }).click();
  await expect(ada.locator('.tile.screen')).toHaveCount(0, { timeout: 20_000 });
});
