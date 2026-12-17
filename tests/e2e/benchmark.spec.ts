import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

async function runTransferBenchmark(
  browser: import('@playwright/test').Browser,
  chunkSizeBytes: number,
  fileSizeBytes: number
) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'peerlink-bench-'));
  const filePath = path.join(tmpDir, `bench-${chunkSizeBytes}.bin`);
  const fileBytes = crypto.randomBytes(fileSizeBytes);
  const expectedSha = crypto.createHash('sha256').update(fileBytes).digest('hex');
  await fs.writeFile(filePath, fileBytes);

  const creatorCtx = await browser.newContext();
  const participantCtx = await browser.newContext();
  const creatorPage = await creatorCtx.newPage();
  const participantPage = await participantCtx.newPage();

  try {
    const query = `/?chunkSize=${chunkSizeBytes}`;
    await creatorPage.goto(query);
    await participantPage.goto(query);

    await creatorPage.getByTestId('create-room-btn').click();
    const roomCode = (await creatorPage.getByTestId('room-code-display').textContent())?.trim() ?? '';

    await participantPage.getByTestId('room-code-input').fill(roomCode);
    await participantPage.getByTestId('join-code-btn').click();

    await expect(creatorPage.getByTestId('approval-panel')).toBeVisible({ timeout: 10_000 });

    const connectStartMs = Date.now();
    await creatorPage.getByTestId('approve-participant-btn').click();
    await expect(creatorPage.getByTestId('transport-status')).toHaveText('connected', {
      timeout: 20_000
    });
    await expect(participantPage.getByTestId('transport-status')).toHaveText('connected', {
      timeout: 20_000
    });
    const connectTimeMs = Date.now() - connectStartMs;

    const fileName = path.basename(filePath);
    await creatorPage.getByTestId('file-input').setInputFiles(filePath);
    await expect(participantPage.getByTestId(`accept-transfer-${fileName}`)).toBeVisible({
      timeout: 10_000
    });

    const transferStartMs = Date.now();
    await participantPage.getByTestId(`accept-transfer-${fileName}`).click();

    await expect(participantPage.getByTestId(`transfer-status-${fileName}`)).toHaveText(
      'completed',
      { timeout: 60_000 }
    );
    const totalTransferAndVerifyMs = Date.now() - transferStartMs;

    await expect(participantPage.getByTestId(`transfer-sha-${fileName}`)).toContainText(
      expectedSha
    );

    const pathText = await creatorPage.getByTestId('transport-path').textContent();
    const storageInfo = await participantPage.getByTestId('capabilities-summary').textContent();
    const cardText = (await participantPage.getByTestId(`transfer-item-${fileName}`).textContent()) ?? '';
    const chunkSummary = cardText.match(/Chunks\s+(\d+)\/(\d+)/);
    const totalChunksUsed = chunkSummary ? Number(chunkSummary[2]) : -1;
    expect(totalChunksUsed).toBe(Math.ceil(fileSizeBytes / chunkSizeBytes));

    return {
      chunkSizeKiB: chunkSizeBytes / 1024,
      totalChunksUsed,
      fileSizeMiB: fileSizeBytes / (1024 * 1024),
      connectTimeMs,
      totalTransferAndVerifyMs,
      throughputMBps: Number(
        (fileSizeBytes / (1024 * 1024) / (totalTransferAndVerifyMs / 1000)).toFixed(2)
      ),
      throughputMbps: Number(
        (((fileSizeBytes * 8) / 1_000_000) / (totalTransferAndVerifyMs / 1000)).toFixed(2)
      ),
      pathType: pathText?.trim() ?? 'unknown',
      storageBackend: storageInfo?.match(/Storage:\s*(OPFS|IndexedDB|memory)/i)?.[1] ?? 'unknown'
    };
  } finally {
    await creatorCtx.close();
    await participantCtx.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

test('benchmark PeerLink V1 parameters for metrics', async ({ browser }) => {
  test.setTimeout(180_000);
  const fileSizeBytes = 16 * 1024 * 1024; // 16 MiB

  const result256 = await runTransferBenchmark(browser, 262_144, fileSizeBytes);
  const result512 = await runTransferBenchmark(browser, 524_288, fileSizeBytes);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'peerlink-rec-bench-'));
  const recPath = path.join(tmpDir, 'recovery-16mb.bin');
  const recBytes = crypto.randomBytes(fileSizeBytes);
  const recSha = crypto.createHash('sha256').update(recBytes).digest('hex');
  await fs.writeFile(recPath, recBytes);

  const cCtx = await browser.newContext();
  const pCtx = await browser.newContext();
  const cPage = await cCtx.newPage();
  const pPage = await pCtx.newPage();

  let recoveryMetrics: Record<string, unknown> = {};
  try {
    await cPage.goto('/');
    await pPage.goto('/');
    await cPage.getByTestId('create-room-btn').click();
    const roomCode = (await cPage.getByTestId('room-code-display').textContent())?.trim() ?? '';
    await pPage.getByTestId('room-code-input').fill(roomCode);
    await pPage.getByTestId('join-code-btn').click();
    await expect(cPage.getByTestId('approval-panel')).toBeVisible({ timeout: 10_000 });
    await cPage.getByTestId('approve-participant-btn').click();
    await expect(cPage.getByTestId('transport-status')).toHaveText('connected', { timeout: 20_000 });
    await expect(pPage.getByTestId('transport-status')).toHaveText('connected', { timeout: 20_000 });

    await cPage.getByTestId('file-input').setInputFiles(recPath);
    await expect(pPage.getByTestId('accept-transfer-recovery-16mb.bin')).toBeVisible({ timeout: 10_000 });
    await pPage.getByTestId('accept-transfer-recovery-16mb.bin').click();

    await expect(cPage.getByTestId('pause-transfer-recovery-16mb.bin')).toBeVisible({ timeout: 10_000 });
    await expect
      .poll(
        async () => {
          const text =
            (await pPage.getByTestId('transfer-item-recovery-16mb.bin').textContent()) ?? '';
          const match = text.match(/Chunks\s+(\d+)\/(\d+)/);
          return match ? Number(match[1]) : 0;
        },
        { timeout: 15_000, intervals: [50] }
      )
      .toBeGreaterThanOrEqual(16);
    await cPage.getByTestId('pause-transfer-recovery-16mb.bin').click();
    await expect(cPage.getByTestId('transfer-status-recovery-16mb.bin')).toHaveText('paused', {
      timeout: 10_000
    });

    const cardTextBeforeReload =
      (await pPage.getByTestId('transfer-item-recovery-16mb.bin').textContent()) ?? '';
    const chunkMatch = cardTextBeforeReload.match(/Chunks\s+(\d+)\/(\d+)/);
    const persistedBeforeReload = chunkMatch ? Number(chunkMatch[1]) : 0;
    const totalChunks = chunkMatch ? Number(chunkMatch[2]) : 64;

    const reconnectStart = Date.now();
    await cPage.reload();
    await expect(cPage.getByTestId('transport-status')).toHaveText('connected', { timeout: 20_000 });
    const reconnectMs = Date.now() - reconnectStart;

    await cPage.getByTestId('reattach-file-recovery-16mb.bin').setInputFiles(recPath);
    const resumeStart = Date.now();
    await cPage.getByTestId('resume-transfer-recovery-16mb.bin').click();
    await expect(pPage.getByTestId('transfer-status-recovery-16mb.bin')).toHaveText('completed', {
      timeout: 60_000
    });
    const resumeCompleteMs = Date.now() - resumeStart;
    await expect(pPage.getByTestId('transfer-sha-recovery-16mb.bin')).toContainText(recSha);

    recoveryMetrics = {
      totalChunks,
      persistedChunksPreservedAcrossReload: persistedBeforeReload,
      retransmissionAvoidedPercent: Number(((persistedBeforeReload / totalChunks) * 100).toFixed(1)),
      reloadAndWebRtcReconnectMs: reconnectMs,
      resumeRemainingAndVerifyMs: resumeCompleteMs
    };
  } finally {
    await cCtx.close();
    await pCtx.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  console.log(
    '\nPEERLINK_BENCHMARK_JSON=' +
      JSON.stringify({ result256, result512, recoveryMetrics }, null, 2)
  );
});
