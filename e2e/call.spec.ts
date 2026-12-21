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

async function diag(page: Page, label: string) {
  const d = await page.evaluate(() => {
    const r = (window as any).__lkRoom;
    if (!r) return 'no room';
    const exts = [...(r.installedExtensions?.values?.() ?? [])];
    const out = exts.find((x: any) => x?.outgoing)?.outgoing;
    return JSON.stringify({
      state: r.state,
      engineHasPc: !!r.engine?.pcManager,
      lpEngineSame: r.localParticipant?.engine === r.engine,
      outgoingEngineSame: out ? out.engine === r.engine : 'no outgoing',
      outgoingEngineHasPc: out ? !!out.engine?.pcManager : null,
      lpHasSendText: typeof r.localParticipant?.sendText,
      extCount: exts.length,
    });
  });
  console.log(`[diag ${label}] ${d}`);
  const log = await page.evaluate(() => ((window as any).__ensureLog || []).slice(0, 4).join('\n---\n'));
  console.log(`[ensure-log ${label}]\n${log}`);
  const probe = await page.evaluate(async () => {
    const r = (window as any).__lkRoom;
    const res: string[] = [];
    const eng = r.engine;
    const origEnsure = eng.constructor.prototype.ensureDataTransportConnected;
    eng.constructor.prototype.ensureDataTransportConnected = function (...a: unknown[]) {
      res.push(`ensure on engine same=${this === r.engine} hasPc=${!!this.pcManager} closed=${this.isClosed}`);
      return origEnsure.apply(this, a);
    };
    for (const [name, opts] of [
      ['plain', { topic: 'diag' }],
      ['lk.chat', { topic: 'lk.chat' }],
    ] as const) {
      try {
        await r.localParticipant.sendText('probe', opts);
        res.push(`${name}: ok`);
      } catch (e) {
        res.push(`${name}: ${(e as Error).message}`);
      }
    }
    eng.constructor.prototype.ensureDataTransportConnected = origEnsure;
    return res.join(' | ');
  });
  console.log(`[probe ${label}] ${probe}`);
}

async function say(page: Page, text: string) {
  await diag(page, 'before send');
  const chat = await openChat(page);
  await chat.getByLabel('Message', { exact: true }).fill(text);
  await chat.getByRole('button', { name: 'Send message' }).click();
  await page.waitForTimeout(1500);
  console.log(`[sender chat] ${(await chat.innerText()).replace(/\s+/g, ' ').slice(0, 300)}`);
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
  const adaChat = ada.getByRole('complementary', { name: 'In-call chat' });
  const link = adaChat.locator('a[download="agenda.txt"]');
  await expect(link).toBeVisible({ timeout: 20_000 });
  const [download] = await Promise.all([ada.waitForEvent('download'), link.click()]);
  expect(readFileSync((await download.path())!, 'utf8')).toBe('1. Ship 0.1.2\n');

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
