import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

test.describe('PeerLink V1 End-to-End', () => {
  test('pairs two browsers via room code, transfers file over WebRTC, pauses/resumes, and recovers after page reload', async ({
    browser
  }) => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'peerlink-e2e-'));
    const smallFilePath = path.join(tmpDir, 'hello.bin');
    const largeFilePath = path.join(tmpDir, 'resumable.bin');

    const smallBytes = crypto.randomBytes(128 * 1024); // 128 KiB
    const largeBytes = crypto.randomBytes(16 * 1024 * 1024); // 16 MiB (64 x 256 KiB chunks)
    const smallSha = crypto.createHash('sha256').update(smallBytes).digest('hex');
    const largeSha = crypto.createHash('sha256').update(largeBytes).digest('hex');

    await fs.writeFile(smallFilePath, smallBytes);
    await fs.writeFile(largeFilePath, largeBytes);

    const creatorCtx = await browser.newContext();
    const participantCtx = await browser.newContext();
    const creatorPage = await creatorCtx.newPage();
    const participantPage = await participantCtx.newPage();

    try {
      await creatorPage.goto('/');
      await participantPage.goto('/');

      // 1. Creator creates room and sees QR + invite URL + room code
      await creatorPage.getByTestId('create-room-btn').click();
      await expect(creatorPage.getByTestId('room-code-display')).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      await expect(creatorPage.getByTestId('room-expires')).toHaveText(/^\d{2}:\d{2}$/);
      const roomCode = (await creatorPage.getByTestId('room-code-display').textContent())?.trim() ?? '';
      expect(roomCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      await expect(creatorPage.getByTestId('invite-qr')).toBeVisible();

      // 2. Participant joins using manual room code
      await participantPage.getByTestId('room-code-input').fill(roomCode);
      await participantPage.getByTestId('join-code-btn').click();

      // 3. Creator approves participant
      await expect(creatorPage.getByTestId('approval-panel')).toBeVisible({ timeout: 10_000 });
      await creatorPage.getByTestId('approve-participant-btn').click();

      // 4. Both peers establish real WebRTC DataChannels
      await expect(creatorPage.getByTestId('transport-status')).toHaveText('connected', {
        timeout: 20_000
      });
      await expect(participantPage.getByTestId('transport-status')).toHaveText('connected', {
        timeout: 20_000
      });

      // 5. Normal WebRTC file transfer + SHA-256 verification
      await creatorPage.getByTestId('file-input').setInputFiles(smallFilePath);
      await expect(participantPage.getByTestId('accept-transfer-hello.bin')).toBeVisible({
        timeout: 10_000
      });
      await participantPage.getByTestId('accept-transfer-hello.bin').click();

      await expect(creatorPage.getByTestId('transfer-status-hello.bin')).toHaveText('completed', {
        timeout: 20_000
      });
      await expect(participantPage.getByTestId('transfer-status-hello.bin')).toHaveText(
        'completed',
        { timeout: 20_000 }
      );
      await expect(participantPage.getByTestId('transfer-sha-hello.bin')).toContainText(smallSha);

      // 6. Deliberate Pause -> Reload Interruption -> Reconnect -> Re-attach File -> Resume Recovery
      await creatorPage.getByTestId('file-input').setInputFiles(largeFilePath);
      await expect(participantPage.getByTestId('accept-transfer-resumable.bin')).toBeVisible({
        timeout: 10_000
      });
      await participantPage.getByTestId('accept-transfer-resumable.bin').click();

      // Pause immediately once transferring begins, then reload creator browser tab
      await expect(creatorPage.getByTestId('pause-transfer-resumable.bin')).toBeVisible({
        timeout: 10_000
      });
      await creatorPage.getByTestId('pause-transfer-resumable.bin').click();
      await expect(creatorPage.getByTestId('transfer-status-resumable.bin')).toHaveText('paused', {
        timeout: 10_000
      });

      // Reload creator page to force recovery hydration & WebRTC reconnection
      await creatorPage.reload();

      await expect(creatorPage.getByTestId('transfer-item-resumable.bin')).toBeVisible({
        timeout: 10_000
      });
      await expect(creatorPage.getByTestId('transport-status')).toHaveText('connected', {
        timeout: 20_000
      });

      // Creator re-selects original file and resumes from persisted chunks
      await expect(creatorPage.getByTestId('reattach-file-resumable.bin')).toBeVisible({
        timeout: 10_000
      });
      await creatorPage.getByTestId('reattach-file-resumable.bin').setInputFiles(largeFilePath);
      await creatorPage.getByTestId('resume-transfer-resumable.bin').click();

      await expect(creatorPage.getByTestId('transfer-status-resumable.bin')).toHaveText(
        'completed',
        { timeout: 40_000 }
      );
      await expect(participantPage.getByTestId('transfer-status-resumable.bin')).toHaveText(
        'completed',
        { timeout: 40_000 }
      );
      await expect(participantPage.getByTestId('transfer-sha-resumable.bin')).toContainText(
        largeSha
      );

      // 7. Theme switching (Light -> Dark -> System) without disrupting active session/transfers
      await creatorPage.getByTestId('theme-btn-dark').click();
      await expect(creatorPage.locator('html')).toHaveAttribute('data-theme', 'dark');
      await creatorPage.getByTestId('theme-btn-light').click();
      await expect(creatorPage.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(creatorPage.getByTestId('transfer-status-resumable.bin')).toHaveText('completed');

      // Mobile viewport layout check (dedicated mobile header menu + thumb bar + no horizontal overflow)
      await creatorPage.setViewportSize({ width: 375, height: 812 });
      await expect(creatorPage.getByTestId('mobile-menu-btn')).toBeVisible();
      await creatorPage.getByTestId('mobile-menu-btn').click();
      await expect(creatorPage.getByTestId('mobile-menu-drawer')).toBeVisible();
      const overflowPx = await creatorPage.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflowPx).toBeLessThanOrEqual(1);
    } finally {
      await creatorCtx.close();
      await participantCtx.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
