import { expect, test } from '@playwright/test';
import {
  SmartphoneEmulatorFleet,
  type EmulatedSmartphone,
} from './networkSimulator';

const BASE_URL = 'http://127.0.0.1:4173';

async function openHostRoom(
  phone: EmulatedSmartphone,
  appUrl: string,
  hostName: string
): Promise<string> {
  await phone.page.goto(appUrl, { waitUntil: 'domcontentloaded' });
  await phone.page.getByTestId('tab-host').click();
  await phone.page.getByTestId('input-host-name').fill(hostName);
  const roomCode = (await phone.page.getByTestId('host-room-code').textContent())?.trim() ?? '';
  expect(roomCode).toMatch(/^[A-Z0-9]{4}$/);
  await phone.page.getByTestId('btn-create-host').click();
  await expect(phone.page.getByTestId('host-waiting-banner')).toBeVisible();
  return roomCode;
}

async function joinGuestRoom(
  phone: EmulatedSmartphone,
  appUrl: string,
  guestName: string,
  roomCode: string
): Promise<void> {
  await phone.page.goto(appUrl, { waitUntil: 'domcontentloaded' });
  await phone.page.getByTestId('tab-join').click();
  await phone.page.getByTestId('input-join-name').fill(guestName);
  await phone.page.getByTestId('input-join-code').fill(roomCode);
  await phone.page.getByTestId('btn-join-room').click();
}

async function waitForWebRTCConnected(
  phone: EmulatedSmartphone,
  expectedPeers: number,
  timeoutMs = 15_000
): Promise<void> {
  await expect
    .poll(
      async () => {
        const stats = await phone.getWebRTCStats();
        if (!stats) return null;
        return {
          mode: stats.mode,
          connectedPeers: stats.connectedPeers,
          openReliable: stats.openReliableChannels,
          openUnreliable: stats.openUnreliableChannels,
        };
      },
      { timeout: timeoutMs }
    )
    .toEqual({
      mode: 'webrtc-p2p',
      connectedPeers: expectedPeers,
      openReliable: expectedPeers,
      openUnreliable: expectedPeers,
    });
}

async function isClickable(locator: ReturnType<EmulatedSmartphone['page']['getByTestId']>): Promise<boolean> {
  return (await locator.isVisible().catch(() => false)) && (await locator.isEnabled().catch(() => false));
}

async function clickActiveTurnAction(phones: EmulatedSmartphone[]): Promise<EmulatedSmartphone | null> {
  for (const p of phones) {
    const callBtn = p.page.getByTestId('btn-call');
    if (await isClickable(callBtn)) {
      await callBtn.click();
      return p;
    }
    const checkBtn = p.page.getByTestId('btn-check');
    if (await isClickable(checkBtn)) {
      await checkBtn.click();
      return p;
    }
  }
  return null;
}

test.describe('Real Multi-Smartphone Emulator & Network Condition Verification', () => {
  test('1. iPhone 15 Pro (WebKit) Host <-> Android Pixel 7 (Chromium) Guest: real WebRTC dual-channel P2P handshake & full poker hand', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const iphoneHost = await fleet.spawnSmartphone('Host-iPhone15Pro', 'iphone-15-pro', 'wifi');
      const androidGuest = await fleet.spawnSmartphone('Guest-Pixel7', 'pixel-7', 'wifi');
      const url = fleet.getAppUrl();

      // 1. iPhone opens a table as Host
      const roomCode = await openHostRoom(iphoneHost, url, 'iPhoneHost');

      // 2. Android joins via 4-digit room code over real WebSocket signaling + local UDP STUN
      await joinGuestRoom(androidGuest, url, 'PixelGuest', roomCode);

      // 3. Verify REAL WebRTC dual-channel connection on BOTH separate browser engines
      await waitForWebRTCConnected(iphoneHost, 1);
      await waitForWebRTCConnected(androidGuest, 1);

      // Verify Host now sees 2 seated players and can deal Hand #1
      await expect(iphoneHost.page.getByTestId('btn-deal-hand')).toBeVisible();
      await expect(androidGuest.page.getByTestId('guest-waiting-banner')).toContainText('参加 2人');

      // Verify STUN server actually served real ICE srflx binding responses
      expect(fleet.stun.bindingResponses).toBeGreaterThan(0);

      // 4. Verify real WebRTC RTCPeerConnection.getStats() on BOTH devices
      const hostStats = await iphoneHost.getWebRTCStats();
      const guestStats = await androidGuest.getWebRTCStats();
      expect(hostStats?.peers[0].dtlsState).toBe('connected');
      expect(guestStats?.peers[0].dtlsState).toBe('connected');
      expect(['connected', 'completed']).toContain(hostStats?.peers[0].iceConnectionState);
      expect(['connected', 'completed']).toContain(guestStats?.peers[0].iceConnectionState);
      expect(hostStats?.peers[0].bytesSent).toBeGreaterThan(0);
      expect(guestStats?.peers[0].bytesReceived).toBeGreaterThan(0);

      // Verify real WebRTC heartbeat ping/pong measured RTT
      await expect
        .poll(async () => (await androidGuest.getTelemetry())?.avgRttMs ?? 0, { timeout: 6000 })
        .toBeGreaterThan(0);

      // 5. Host starts Hand #1 -> verify synchronized PREFLOP state on BOTH phones
      await iphoneHost.page.getByTestId('btn-deal-hand').click();
      await expect(iphoneHost.page.locator('.strip-street')).toHaveText('PREFLOP');
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('PREFLOP');

      // Verify Guest also shows P2P badge in top strip
      await expect(androidGuest.page.getByTestId('net-status-badge')).toHaveAttribute(
        'data-mode',
        'webrtc-p2p'
      );

      // 6. Play through PREFLOP -> FLOP -> TURN -> RIVER -> SHOWDOWN with real bidirectional actions
      const phones = [iphoneHost, androidGuest];
      let guard = 0;
      while (guard < 16) {
        guard += 1;
        const street = (await iphoneHost.page.locator('.strip-street').textContent())?.trim();
        if (street === 'SHOWDOWN') break;

        const actor = await clickActiveTurnAction(phones);
        expect(actor).not.toBeNull();
        await iphoneHost.page.waitForTimeout(220);
      }

      // Both phones must reach SHOWDOWN together
      await expect(iphoneHost.page.getByTestId('showdown-overlay')).toBeVisible();
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('SHOWDOWN');

      // Host resolves showdown -> both return to READY with conserved total chips (4,000)
      await iphoneHost.page.getByTestId('btn-confirm-showdown').click();
      await expect(iphoneHost.page.locator('.strip-street')).toHaveText('READY');
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('READY');

      const hostStackText = await iphoneHost.page.getByTestId('my-stack').textContent();
      const guestStackText = await androidGuest.page.getByTestId('my-stack').textContent();
      const hostStack = Number((hostStackText ?? '').replace(/[^0-9]/g, ''));
      const guestStack = Number((guestStackText ?? '').replace(/[^0-9]/g, ''));
      expect(hostStack + guestStack).toBe(4000);

      // Verify 9-byte binary ActionIntent packet budget & zero runtime errors
      const guestTelemetry = await androidGuest.getTelemetry();
      expect(guestTelemetry?.lastPacketBytes).toBe(9);
      expect(iphoneHost.pageErrors).toEqual([]);
      expect(androidGuest.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });

  test('2. 3-Smartphone Star Topology: iPhone 15 Pro (Host) <-> Android Pixel 7 (Guest 1) <-> iPhone 14 (Guest 2)', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const hostIphone = await fleet.spawnSmartphone('Host-iPhone15Pro', 'iphone-15-pro', 'wifi');
      const guestAndroid = await fleet.spawnSmartphone('Guest1-Pixel7', 'pixel-7', 'wifi');
      const guestIphone = await fleet.spawnSmartphone('Guest2-iPhone14', 'iphone-14', 'wifi');
      const url = fleet.getAppUrl();

      const roomCode = await openHostRoom(hostIphone, url, 'HostIP15');
      await joinGuestRoom(guestAndroid, url, 'AndroidG1', roomCode);
      await joinGuestRoom(guestIphone, url, 'iPhoneG2', roomCode);

      // Host must hold 2 simultaneous WebRTC dual-channel peers (star hub)
      await waitForWebRTCConnected(hostIphone, 2);
      await waitForWebRTCConnected(guestAndroid, 1);
      await waitForWebRTCConnected(guestIphone, 1);

      // All 3 devices must agree there are 3 seated players
      await expect(guestAndroid.page.getByTestId('guest-waiting-banner')).toContainText('参加 3人');
      await expect(guestIphone.page.getByTestId('guest-waiting-banner')).toContainText('参加 3人');

      // Start 3-handed poker on Host -> all 3 phones enter PREFLOP
      await hostIphone.page.getByTestId('btn-deal-hand').click();
      await expect(hostIphone.page.locator('.strip-street')).toHaveText('PREFLOP');
      await expect(guestAndroid.page.locator('.strip-street')).toHaveText('PREFLOP');
      await expect(guestIphone.page.locator('.strip-street')).toHaveText('PREFLOP');

      // Verify Guest security boundary: opening drawer on Guest does NOT expose host controls
      await guestAndroid.page.getByTestId('btn-open-drawer').click();
      await expect(guestAndroid.page.getByTestId('host-drawer')).toContainText('参加者モード');
      await expect(guestAndroid.page.getByTestId('btn-undo')).toHaveCount(0);
      await guestAndroid.page.getByLabel('閉じる').click();

      // One guest acts (e.g. whichever device is UTG/active) and all 3 devices sync the new pot/action
      const allPhones = [hostIphone, guestAndroid, guestIphone];
      let actedCount = 0;
      for (let step = 0; step < 3; step++) {
        const actor = await clickActiveTurnAction(allPhones);
        if (actor) actedCount += 1;
        await hostIphone.page.waitForTimeout(250);
      }
      expect(actedCount).toBe(3);

      // After 3 preflop actions (call/call/check), all 3 phones must be on FLOP together!
      await expect(hostIphone.page.locator('.strip-street')).toHaveText('FLOP');
      await expect(guestAndroid.page.locator('.strip-street')).toHaveText('FLOP');
      await expect(guestIphone.page.locator('.strip-street')).toHaveText('FLOP');

      expect(hostIphone.pageErrors).toEqual([]);
      expect(guestAndroid.pageErrors).toEqual([]);
      expect(guestIphone.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });

  test('3. Degraded Mobile Network (Slow 3G CDP throttling + 180ms jitter + 10% ICE/STUN packet loss)', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const iphoneHost = await fleet.spawnSmartphone('Host-iPhone', 'iphone-15-pro', 'wifi');
      const androidGuest = await fleet.spawnSmartphone('Guest-Slow3G', 'pixel-7', 'slow-3g');

      // Apply heavy mobile network impairment to signaling relay & STUN server
      fleet.signaling.applyProfile('slow-3g');
      fleet.stun.setImpairment({ latencyMs: 90, dropRate: 0.08 });

      const url = fleet.getAppUrl();
      const roomCode = await openHostRoom(iphoneHost, url, 'HostWiFi');
      await joinGuestRoom(androidGuest, url, 'Guest3G', roomCode);

      // Must still establish genuine dual-channel WebRTC under Slow 3G + packet loss
      await waitForWebRTCConnected(iphoneHost, 1, 25_000);
      await waitForWebRTCConnected(androidGuest, 1, 25_000);

      await expect(iphoneHost.page.getByTestId('btn-deal-hand')).toBeVisible({ timeout: 15_000 });
      await iphoneHost.page.getByTestId('btn-deal-hand').click();

      // Verify state synchronizes cleanly to Slow 3G guest
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('PREFLOP', {
        timeout: 15_000,
      });

      // Perform a Raise from whichever player acts first and verify synced pot
      const firstActor = (await isClickable(iphoneHost.page.getByTestId('btn-call')))
        ? iphoneHost
        : androidGuest;
      await firstActor.page.getByTestId('btn-reraise-toggle').click();
      await firstActor.page.getByTestId('preset-min').click();
      await firstActor.page.getByTestId('btn-confirm-preview').click();

      // Pot must update from 30 to 60 (SB 10 + BB 20 + MinRaise to 40 -> +30 = 60) on BOTH phones
      await expect(iphoneHost.page.getByTestId('btn-pot-board')).toContainText('60');
      await expect(androidGuest.page.getByTestId('btn-pot-board')).toContainText('60');

      expect(iphoneHost.pageErrors).toEqual([]);
      expect(androidGuest.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });

  test('4. iOS Safari Background Sleep & Wi-Fi->4G Handover Auto-Reconnect with Full State Recovery', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const iphoneHost = await fleet.spawnSmartphone('Host-iPhone', 'iphone-15-pro', 'wifi');
      const androidGuest = await fleet.spawnSmartphone('Guest-Pixel7', 'pixel-7', '4g-lte');
      const url = fleet.getAppUrl();

      const roomCode = await openHostRoom(iphoneHost, url, 'HostSafe');
      await joinGuestRoom(androidGuest, url, 'GuestMobile', roomCode);
      await waitForWebRTCConnected(iphoneHost, 1);
      await waitForWebRTCConnected(androidGuest, 1);

      // Start Hand #1
      await iphoneHost.page.getByTestId('btn-deal-hand').click();
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('PREFLOP');

      // Simulate sudden Wi-Fi -> 4G handover / background sleep on Guest
      await androidGuest.simulateNetworkDropAndHandover(400);

      // Wait for automatic WebRTC reconnection & snapshot recovery
      await waitForWebRTCConnected(androidGuest, 1, 15_000);
      await waitForWebRTCConnected(iphoneHost, 1, 15_000);

      // Verify Guest telemetry recorded the disconnect AND measured automatic reconnect duration
      await expect
        .poll(async () => (await androidGuest.getTelemetry())?.reconnectCount ?? 0, {
          timeout: 8000,
        })
        .toBeGreaterThanOrEqual(1);

      const guestTel = await androidGuest.getTelemetry();
      expect(guestTel?.disconnectCount).toBeGreaterThanOrEqual(1);
      expect(guestTel?.lastReconnectMs).toBeGreaterThan(0);

      // Verify Guest reclaimed their exact seat (NO duplicate 3rd player created!)
      const hostSeatCount = await iphoneHost.page.locator('.seat-plate').count();
      const guestSeatCount = await androidGuest.page.locator('.seat-plate').count();
      expect(hostSeatCount).toBe(2);
      expect(guestSeatCount).toBe(2);

      // Verify Guest can still send real 9B actions AFTER reconnecting!
      const phones = [iphoneHost, androidGuest];
      let progressed = false;
      for (let i = 0; i < 4; i++) {
        const actor = await clickActiveTurnAction(phones);
        if (actor) progressed = true;
        await iphoneHost.page.waitForTimeout(220);
        const st = (await androidGuest.page.locator('.strip-street').textContent())?.trim();
        if (st === 'FLOP') break;
      }
      expect(progressed).toBe(true);
      await expect(iphoneHost.page.locator('.strip-street')).toHaveText('FLOP');
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('FLOP');

      // Also test iOS WebKit Guest background sleep & wake recovery
      const iphoneGuest = await fleet.spawnSmartphone('Guest-iPhone14', 'iphone-14', 'wifi');
      await joinGuestRoom(iphoneGuest, url, 'iOSSleeper', roomCode);
      await waitForWebRTCConnected(iphoneGuest, 1, 15_000);
      await waitForWebRTCConnected(iphoneHost, 2, 15_000);

      await iphoneGuest.simulateBackgroundSleepAndWake(350);
      await waitForWebRTCConnected(iphoneGuest, 1, 15_000);

      await expect
        .poll(async () => (await iphoneGuest.getTelemetry())?.reconnectCount ?? 0, {
          timeout: 8000,
        })
        .toBeGreaterThanOrEqual(1);

      // Still exactly 3 players (no duplicate seat on iOS wake)
      expect(await iphoneHost.page.locator('.seat-plate').count()).toBe(3);

      expect(iphoneHost.pageErrors).toEqual([]);
      expect(androidGuest.pageErrors).toEqual([]);
      expect(iphoneGuest.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });

  test('5. Unreliable DataChannel (6B ChipHover) & Browser Reload Seat Persistence', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const iphoneHost = await fleet.spawnSmartphone('Host-iPhone', 'iphone-15-pro', 'wifi');
      const androidGuest = await fleet.spawnSmartphone('Guest-Pixel7', 'pixel-7', 'wifi');
      const url = fleet.getAppUrl();

      const roomCode = await openHostRoom(iphoneHost, url, 'HostHover');
      await joinGuestRoom(androidGuest, url, 'GuestHover', roomCode);
      await waitForWebRTCConnected(iphoneHost, 1);
      await waitForWebRTCConnected(androidGuest, 1);

      await iphoneHost.page.getByTestId('btn-deal-hand').click();
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('PREFLOP');

      // Make sure it's Android Guest's turn (if Host acts first, Host calls)
      if (await isClickable(iphoneHost.page.getByTestId('btn-call'))) {
        await iphoneHost.page.getByTestId('btn-call').click();
      }
      await expect(androidGuest.page.getByTestId('btn-reraise-toggle')).toBeEnabled();

      // Guest opens raise panel and selects POT preset -> triggers 6B ChipHover over cg-unreliable!
      await androidGuest.page.getByTestId('btn-reraise-toggle').click();
      await androidGuest.page.getByTestId('preset-pot').click();
      await androidGuest.page.waitForTimeout(250);

      const guestStats = await androidGuest.getWebRTCStats();
      expect(guestStats?.openUnreliableChannels).toBe(1);
      expect(guestStats?.peers[0].messagesSent).toBeGreaterThanOrEqual(2);

      // Now simulate full page reload on Android Guest (e.g. Safari/Chrome tab refresh)
      await androidGuest.page.reload({ waitUntil: 'domcontentloaded' });
      await joinGuestRoom(androidGuest, url, 'GuestHover', roomCode);
      await waitForWebRTCConnected(androidGuest, 1, 15_000);

      // Guest must recover PREFLOP state AND keep the exact same seat count (2, NOT 3!)
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('PREFLOP');
      expect(await iphoneHost.page.locator('.seat-plate').count()).toBe(2);
      expect(await androidGuest.page.locator('.seat-plate').count()).toBe(2);

      expect(iphoneHost.pageErrors).toEqual([]);
      expect(androidGuest.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });

  test('6. URL Auto-Join (?join=XXXX) & Scannable QR Code on Waiting Screen and Host Drawer', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const iphoneHost = await fleet.spawnSmartphone('Host-QR', 'iphone-15-pro', 'wifi');
      const androidGuest = await fleet.spawnSmartphone('Guest-QR', 'pixel-7', 'wifi');
      const url = fleet.getAppUrl();

      // Host opens table -> QR code + 4-digit code must be visible inside waiting banner
      const roomCode = await openHostRoom(iphoneHost, url, 'QRHost');
      await expect(iphoneHost.page.getByTestId('host-waiting-qr')).toBeVisible();
      await expect(iphoneHost.page.getByTestId('host-waiting-qr').locator('svg path')).toHaveAttribute(
        'd',
        /^M/
      );

      // Verify Host Drawer also renders QR code without clipping
      await iphoneHost.page.getByTestId('btn-open-drawer').click();
      await expect(iphoneHost.page.getByTestId('drawer-invite-qr')).toBeVisible();
      await iphoneHost.page.getByLabel('閉じる').click();

      // Guest scans QR -> opens ?join=XXXX URL -> lands directly on Join tab with code prefilled!
      const inviteUrl = `${url}&join=${roomCode}`;
      await androidGuest.page.goto(inviteUrl, { waitUntil: 'domcontentloaded' });
      await expect(androidGuest.page.getByTestId('join-url-notice')).toContainText(roomCode);
      await expect(androidGuest.page.getByTestId('input-join-code')).toHaveValue(roomCode);

      // Guest only types name and taps Join -> connects via real WebRTC!
      await androidGuest.page.getByTestId('input-join-name').fill('QRGuest');
      await androidGuest.page.getByTestId('btn-join-room').click();

      await waitForWebRTCConnected(iphoneHost, 1);
      await waitForWebRTCConnected(androidGuest, 1);
      await expect(iphoneHost.page.getByTestId('btn-deal-hand')).toBeVisible();
      await expect(androidGuest.page.getByTestId('guest-waiting-banner')).toContainText('参加 2人');

      expect(iphoneHost.pageErrors).toEqual([]);
      expect(androidGuest.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });

  test('7. True Zero-Server Offline WebRTC via 2-Step Compressed SDP QR Exchange (No Signaling, No STUN, No BroadcastChannel)', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const hostPhone = await fleet.spawnSmartphone('Host-Offline', 'iphone-15-pro', 'wifi');
      const guestPhone = await fleet.spawnSmartphone('Guest-Offline', 'pixel-7', 'wifi');

      // Zero-signaling, zero-BroadcastChannel URL (local STUN only for container WebKit<->Chromium UDP gathering)
      const offlineUrl = `${BASE_URL}/app/?signaling=off&noBroadcast=1&stun=${encodeURIComponent(fleet.stun.url)}`;

      // 1. Host opens table completely offline
      await openHostRoom(hostPhone, offlineUrl, 'OfflineHost');
      await hostPhone.page.getByTestId('btn-open-offline-qr').click();
      await expect(hostPhone.page.getByTestId('offline-offer-qr')).toBeVisible();

      const offerToken = await hostPhone.page.getByTestId('offline-offer-code').inputValue();
      expect(offerToken.startsWith('CG1.') || offerToken.startsWith('CG0.')).toBe(true);

      // 2. Guest opens Lobby -> Join tab -> Offline QR -> pastes Host's Offer -> gets Answer QR
      await guestPhone.page.goto(offlineUrl, { waitUntil: 'domcontentloaded' });
      await guestPhone.page.getByTestId('tab-join').click();
      await guestPhone.page.getByTestId('input-join-name').fill('OfflineGuest');
      await guestPhone.page.getByTestId('btn-lobby-offline-qr').click();
      await guestPhone.page.getByTestId('input-offline-offer').fill(offerToken);
      await guestPhone.page.getByTestId('btn-accept-offline-offer').click();

      await expect(guestPhone.page.getByTestId('offline-answer-qr')).toBeVisible();
      const answerToken = await guestPhone.page.getByTestId('offline-answer-code').inputValue();
      expect(answerToken.startsWith('CG1.') || answerToken.startsWith('CG0.')).toBe(true);

      // 3. Host applies Guest's Answer -> pure zero-server WebRTC DataChannel opens!
      await hostPhone.page.getByTestId('input-offline-answer').fill(answerToken);
      await hostPhone.page.getByTestId('btn-apply-offline-answer').click();

      await waitForWebRTCConnected(hostPhone, 1, 15_000);
      await waitForWebRTCConnected(guestPhone, 1, 15_000);

      // Guest auto-enters the live 3D table and both devices synchronize Hand #1!
      await expect(hostPhone.page.getByTestId('btn-deal-hand')).toBeVisible();
      await expect(guestPhone.page.getByTestId('guest-waiting-banner')).toContainText('参加 2人');

      await hostPhone.page.getByTestId('btn-deal-hand').click();
      await expect(hostPhone.page.locator('.strip-street')).toHaveText('PREFLOP');
      await expect(guestPhone.page.locator('.strip-street')).toHaveText('PREFLOP');

      // Both players act over zero-server WebRTC to reach FLOP
      const phones = [hostPhone, guestPhone];
      for (let i = 0; i < 4; i++) {
        await clickActiveTurnAction(phones);
        await hostPhone.page.waitForTimeout(220);
        const st = (await guestPhone.page.locator('.strip-street').textContent())?.trim();
        if (st === 'FLOP') break;
      }
      await expect(hostPhone.page.locator('.strip-street')).toHaveText('FLOP');
      await expect(guestPhone.page.locator('.strip-street')).toHaveText('FLOP');

      expect(hostPhone.pageErrors).toEqual([]);
      expect(guestPhone.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });

  test('8. Hybrid Auto-Proxy: Strictly Blocks Connected Guest Turn, Auto-Proxies on Disconnect, Restores Guest Control on Reconnect', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const iphoneHost = await fleet.spawnSmartphone('Host-Proxy', 'iphone-15-pro', 'wifi');
      const androidGuest = await fleet.spawnSmartphone('Guest-Proxy', 'pixel-7', 'wifi');
      const url = fleet.getAppUrl();

      const roomCode = await openHostRoom(iphoneHost, url, 'HostMain');
      await joinGuestRoom(androidGuest, url, 'GuestPhone', roomCode);
      await waitForWebRTCConnected(iphoneHost, 1);
      await waitForWebRTCConnected(androidGuest, 1);

      // Start heads-up hand: Host (BTN/SB) acts first -> Host calls -> Turn passes to connected GuestPhone
      await iphoneHost.page.getByTestId('btn-deal-hand').click();
      await expect(iphoneHost.page.getByTestId('btn-call')).toBeEnabled();
      await iphoneHost.page.getByTestId('btn-call').click();

      // STRICT CHECK: While GuestPhone is connected, Host MUST NOT see proxy banner or have enabled controls
      await expect(androidGuest.page.getByTestId('btn-check')).toBeEnabled();
      await expect(iphoneHost.page.getByTestId('proxy-turn-banner')).toHaveCount(0);
      await expect(iphoneHost.page.getByTestId('btn-fold')).toBeDisabled();
      await expect(iphoneHost.page.getByTestId('btn-check')).toBeDisabled();

      // GuestPhone disconnects (battery dies / drops WebRTC peer)
      await androidGuest.page.evaluate(() => {
        const win = window as unknown as { __chipGlideNet?: { simulateDrop: () => void } };
        win.__chipGlideNet?.simulateDrop();
      });

      // Host automatically gets "GuestPhone の代打ちターン" banner & enabled controls!
      await expect(iphoneHost.page.getByTestId('proxy-turn-banner')).toBeVisible({ timeout: 10_000 });
      await expect(iphoneHost.page.getByTestId('proxy-turn-banner')).toContainText(
        'GuestPhone の代打ちターン'
      );
      await expect(iphoneHost.page.getByTestId('btn-check')).toBeEnabled();

      // GuestPhone reconnects -> Host proxy banner disappears & Host controls immediately lock again!
      await androidGuest.page.evaluate(() => {
        const win = window as unknown as { __chipGlideNet?: { triggerResume: () => void } };
        win.__chipGlideNet?.triggerResume();
      });
      await waitForWebRTCConnected(androidGuest, 1, 15_000);
      await waitForWebRTCConnected(iphoneHost, 1, 15_000);

      await expect(iphoneHost.page.getByTestId('proxy-turn-banner')).toHaveCount(0, {
        timeout: 10_000,
      });
      await expect(iphoneHost.page.getByTestId('btn-fold')).toBeDisabled();
      await expect(androidGuest.page.getByTestId('btn-check')).toBeEnabled();

      // GuestPhone acts on their own phone -> advances cleanly to FLOP!
      await androidGuest.page.getByTestId('btn-check').click();
      await expect(iphoneHost.page.locator('.strip-street')).toHaveText('FLOP');
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('FLOP');

      expect(iphoneHost.pageErrors).toEqual([]);
      expect(androidGuest.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });

  test('9. In-Table Hand Rankings Quick Reference Sheet Opens & Closes Without Interrupting Live P2P Table', async () => {
    const fleet = new SmartphoneEmulatorFleet(BASE_URL);
    await fleet.startInfra();

    try {
      const iphoneHost = await fleet.spawnSmartphone('Host-Rank', 'iphone-15-pro', 'wifi');
      const androidGuest = await fleet.spawnSmartphone('Guest-Rank', 'pixel-7', 'wifi');
      const url = fleet.getAppUrl();

      const roomCode = await openHostRoom(iphoneHost, url, 'RankHost');
      await joinGuestRoom(androidGuest, url, 'RankGuest', roomCode);
      await waitForWebRTCConnected(iphoneHost, 1);
      await waitForWebRTCConnected(androidGuest, 1);

      await iphoneHost.page.getByTestId('btn-deal-hand').click();
      await expect(androidGuest.page.locator('.strip-street')).toHaveText('PREFLOP');

      // Guest taps "役" in top bar -> sees all 10 rankings from Royal Flush to High Card
      await androidGuest.page.getByTestId('btn-open-hand-rankings').click();
      const sheet = androidGuest.page.getByTestId('hand-rankings-sheet');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('.hand-rank-row')).toHaveCount(10);
      await expect(sheet).toContainText('ロイヤルフラッシュ');
      await expect(sheet).toContainText('ハイカード');

      // Re-tap "役" toggles it closed cleanly, and WebRTC P2P connection remains uninterrupted
      await androidGuest.page.getByTestId('btn-open-hand-rankings').click();
      await expect(sheet).toHaveCount(0);

      // Open again and close via close button
      await androidGuest.page.getByTestId('btn-open-hand-rankings').click();
      await expect(sheet).toBeVisible();
      await androidGuest.page.getByTestId('btn-close-hand-rankings').click();
      await expect(sheet).toHaveCount(0);

      const guestStats = await androidGuest.getWebRTCStats();
      expect(guestStats?.connectedPeers).toBe(1);
      expect(iphoneHost.pageErrors).toEqual([]);
      expect(androidGuest.pageErrors).toEqual([]);
    } finally {
      await fleet.teardown();
    }
  });
});
