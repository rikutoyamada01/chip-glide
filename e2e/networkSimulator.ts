import dgram from 'node:dgram';
import http from 'node:http';
import {
  chromium,
  devices,
  webkit,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from '@playwright/test';
import {
  createSignalingRelay,
  type SignalingRelayController,
  type SignalingRelayOptions,
} from '../scripts/signalingPlugin';

export type NetworkProfileName = 'wifi' | '4g-lte' | 'slow-3g' | 'cafe-wifi' | 'offline';

export interface NetworkProfile {
  name: NetworkProfileName;
  /** CDP network throttling parameters (applied to Chromium / Android mobile contexts). */
  cdp: {
    offline: boolean;
    latency: number;
    downloadThroughput: number;
    uploadThroughput: number;
  };
  /** Signaling relay impairment parameters (latency, jitter, ICE drop rate). */
  signaling: SignalingRelayOptions & { offline?: boolean };
  /** STUN UDP packet drop probability & delay. */
  stun: {
    latencyMs: number;
    dropRate: number;
  };
}

export const NETWORK_PROFILES: Record<NetworkProfileName, NetworkProfile> = {
  wifi: {
    name: 'wifi',
    cdp: {
      offline: false,
      latency: 4,
      downloadThroughput: (50 * 1024 * 1024) / 8,
      uploadThroughput: (20 * 1024 * 1024) / 8,
    },
    signaling: { latencyMs: 5, jitterMs: 2, dropRate: 0, offline: false },
    stun: { latencyMs: 2, dropRate: 0 },
  },
  '4g-lte': {
    name: '4g-lte',
    cdp: {
      offline: false,
      latency: 65,
      downloadThroughput: (12 * 1024 * 1024) / 8,
      uploadThroughput: (4 * 1024 * 1024) / 8,
    },
    signaling: { latencyMs: 60, jitterMs: 25, dropRate: 0.03, offline: false },
    stun: { latencyMs: 30, dropRate: 0.02 },
  },
  'slow-3g': {
    name: 'slow-3g',
    cdp: {
      offline: false,
      latency: 280,
      downloadThroughput: (400 * 1024) / 8,
      uploadThroughput: (200 * 1024) / 8,
    },
    signaling: { latencyMs: 180, jitterMs: 60, dropRate: 0.1, offline: false },
    stun: { latencyMs: 90, dropRate: 0.08 },
  },
  'cafe-wifi': {
    name: 'cafe-wifi',
    cdp: {
      offline: false,
      latency: 140,
      downloadThroughput: (2 * 1024 * 1024) / 8,
      uploadThroughput: (500 * 1024) / 8,
    },
    signaling: { latencyMs: 120, jitterMs: 60, dropRate: 0.12, offline: false },
    stun: { latencyMs: 50, dropRate: 0.05 },
  },
  offline: {
    name: 'offline',
    cdp: {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    },
    signaling: { latencyMs: 0, jitterMs: 0, dropRate: 1, offline: true },
    stun: { latencyMs: 0, dropRate: 1 },
  },
};

/**
 * Local RFC 5389 UDP STUN Binding Server.
 *
 * Allows real WebKit (iPhone Safari) and Chromium (Android Chrome) browser engines
 * to gather real `typ srflx` ICE candidates and establish genuine UDP/DTLS/SCTP
 * WebRTC DataChannel connections deterministically without relying on public STUN
 * or host mDNS daemons.
 */
export class LocalStunServer {
  private socket: dgram.Socket | null = null;
  private port = 0;
  private latencyMs = 0;
  private dropRate = 0;
  public bindingRequests = 0;
  public bindingResponses = 0;
  public droppedRequests = 0;

  public async start(): Promise<string> {
    const socket = dgram.createSocket('udp4');
    this.socket = socket;

    socket.on('message', (msg, rinfo) => {
      // RFC 5389 Binding Request (type 0x0001, magic cookie 0x2112A442)
      if (msg.length < 20 || msg.readUInt16BE(0) !== 0x0001) return;
      this.bindingRequests += 1;

      if (this.dropRate > 0 && Math.random() < this.dropRate) {
        this.droppedRequests += 1;
        return;
      }

      const magic = 0x2112a442;
      const resp = Buffer.alloc(32);
      resp.writeUInt16BE(0x0101, 0); // Binding Success Response
      resp.writeUInt16BE(12, 2); // 1 XOR-MAPPED-ADDRESS attribute (12 bytes)
      resp.writeUInt32BE(magic, 4);
      msg.copy(resp, 8, 8, 20); // Transaction ID

      // Attribute 0x0020: XOR-MAPPED-ADDRESS
      resp.writeUInt16BE(0x0020, 20);
      resp.writeUInt16BE(8, 22);
      resp.writeUInt8(0, 24);
      resp.writeUInt8(0x01, 25); // IPv4
      resp.writeUInt16BE(rinfo.port ^ (magic >>> 16), 26);
      const octets = rinfo.address.split('.').map(Number);
      const ipInt =
        (((octets[0] ?? 127) << 24) |
          ((octets[1] ?? 0) << 16) |
          ((octets[2] ?? 0) << 8) |
          (octets[3] ?? 1)) >>>
        0;
      resp.writeUInt32BE((ipInt ^ magic) >>> 0, 28);

      const sendResp = () => {
        if (!this.socket) return;
        this.bindingResponses += 1;
        this.socket.send(resp, rinfo.port, rinfo.address);
      };

      if (this.latencyMs > 0) {
        setTimeout(sendResp, this.latencyMs);
      } else {
        sendResp();
      }
    });

    await new Promise<void>((resolve) => {
      socket.bind(0, '127.0.0.1', () => resolve());
    });
    const addr = socket.address();
    this.port = typeof addr === 'object' ? addr.port : 0;
    return this.url;
  }

  public get url(): string {
    return `stun:127.0.0.1:${this.port}`;
  }

  public setImpairment(opts: { latencyMs: number; dropRate: number }): void {
    this.latencyMs = opts.latencyMs;
    this.dropRate = opts.dropRate;
  }

  public async stop(): Promise<void> {
    if (!this.socket) return;
    const sock = this.socket;
    this.socket = null;
    await new Promise<void>((resolve) => sock.close(() => resolve()));
  }
}

/**
 * Controllable standalone WebSocket Signaling Server for realistic network simulation.
 */
export class NetworkSimSignalingServer {
  private httpServer: http.Server | null = null;
  public relay: SignalingRelayController | null = null;
  private port = 0;

  public async start(): Promise<string> {
    const relay = createSignalingRelay();
    this.relay = relay;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, stats: relay.getStats() }));
    });
    server.on('upgrade', (req, socket, head) => {
      relay.wss.handleUpgrade(req, socket, head, (ws) => {
        relay.wss.emit('connection', ws, req);
      });
    });
    this.httpServer = server;
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address();
    this.port = typeof addr === 'object' && addr ? addr.port : 0;
    return this.url;
  }

  public get url(): string {
    return `ws://127.0.0.1:${this.port}`;
  }

  public applyProfile(profileName: NetworkProfileName): void {
    const profile = NETWORK_PROFILES[profileName];
    if (!this.relay) return;
    this.relay.setImpairment(profile.signaling);
    this.relay.setOffline(Boolean(profile.signaling.offline));
  }

  public async stop(): Promise<void> {
    if (this.relay) {
      await this.relay.close();
      this.relay = null;
    }
    if (this.httpServer) {
      const srv = this.httpServer;
      this.httpServer = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
}

export type SmartphonePreset = 'iphone-15-pro' | 'iphone-14' | 'pixel-7' | 'galaxy-s24';

export interface TransportDiagnosticsResult {
  mode: string;
  status: string;
  signalingConnected: boolean;
  connectedPeers: number;
  openReliableChannels: number;
  openUnreliableChannels: number;
  peers: Array<{
    peerId: string;
    iceConnectionState: string;
    connectionState: string;
    dtlsState: string;
    reliableState: string;
    unreliableState: string;
    bytesSent: number;
    bytesReceived: number;
    messagesSent: number;
    messagesReceived: number;
    currentRoundTripTimeMs: number | null;
  }>;
}

export interface TelemetrySnapshotResult {
  connectionMode: string;
  pairingMethod: string;
  disconnectCount: number;
  reconnectCount: number;
  avgReconnectMs: number;
  lastReconnectMs: number;
  avgRttMs: number;
  lastPacketBytes: number;
  actionsCount: number;
  handsPlayed: number;
  rejectedCommandCount: number;
}

export interface EmulatedSmartphone {
  name: string;
  preset: SmartphonePreset;
  engine: 'webkit' | 'chromium';
  context: BrowserContext;
  page: Page;
  cdp: CDPSession | null;
  pageErrors: string[];
  setNetworkProfile(profile: NetworkProfileName): Promise<void>;
  getWebRTCStats(): Promise<TransportDiagnosticsResult | null>;
  getTelemetry(): Promise<TelemetrySnapshotResult | null>;
  simulateBackgroundSleepAndWake(sleepMs: number): Promise<void>;
  simulateNetworkDropAndHandover(outageMs: number): Promise<void>;
}

/**
 * Multi-Engine Real Smartphone Emulator Fleet
 *
 * Launches real WebKit (iOS Safari) and Chromium (Android Chrome) mobile browser engines
 * in isolated BrowserContexts (guaranteed zero shared localStorage/BroadcastChannel)
 * paired with a local RFC 5389 STUN server and controllable signaling network simulator.
 */
export class SmartphoneEmulatorFleet {
  public readonly stun = new LocalStunServer();
  public readonly signaling = new NetworkSimSignalingServer();
  private webkitBrowser: Browser | null = null;
  private chromiumBrowser: Browser | null = null;
  private phones: EmulatedSmartphone[] = [];
  private baseAppUrl: string;

  constructor(baseAppUrl: string) {
    this.baseAppUrl = baseAppUrl.replace(/\/+$/, '');
  }

  public async startInfra(): Promise<{ stunUrl: string; signalingUrl: string }> {
    const [stunUrl, signalingUrl] = await Promise.all([
      this.stun.start(),
      this.signaling.start(),
    ]);
    return { stunUrl, signalingUrl };
  }

  public getAppUrl(extraParams: Record<string, string> = {}): string {
    const params = new URLSearchParams({
      signaling: this.signaling.url,
      stun: this.stun.url,
      // Disable same-device BroadcastChannel so 100% of sync MUST traverse real WebRTC P2P
      noBroadcast: '1',
      ...extraParams,
    });
    return `${this.baseAppUrl}/app/?${params.toString()}`;
  }

  public async setGlobalNetworkProfile(profileName: NetworkProfileName): Promise<void> {
    const profile = NETWORK_PROFILES[profileName];
    this.signaling.applyProfile(profileName);
    this.stun.setImpairment(profile.stun);
    for (const phone of this.phones) {
      await phone.setNetworkProfile(profileName);
    }
  }

  public async spawnSmartphone(
    name: string,
    preset: SmartphonePreset,
    initialProfile: NetworkProfileName = 'wifi'
  ): Promise<EmulatedSmartphone> {
    let browser: Browser;
    let engine: 'webkit' | 'chromium';
    let contextOptions: Record<string, unknown>;

    if (preset === 'iphone-15-pro' || preset === 'iphone-14') {
      if (!this.webkitBrowser) {
        this.webkitBrowser = await webkit.launch();
      }
      browser = this.webkitBrowser;
      engine = 'webkit';
      const dev = preset === 'iphone-15-pro' ? devices['iPhone 15 Pro'] : devices['iPhone 14'];
      contextOptions = { ...dev, locale: 'ja-JP' };
    } else {
      if (!this.chromiumBrowser) {
        this.chromiumBrowser = await chromium.launch({
          args: ['--use-gl=angle', '--use-angle=swiftshader'],
        });
      }
      browser = this.chromiumBrowser;
      engine = 'chromium';
      if (preset === 'pixel-7') {
        contextOptions = { ...devices['Pixel 7'], locale: 'ja-JP' };
      } else {
        contextOptions = {
          ...devices['Galaxy S24'],
          locale: 'ja-JP',
        };
      }
    }

    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    let cdp: CDPSession | null = null;
    if (engine === 'chromium') {
      cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
    }

    const phone: EmulatedSmartphone = {
      name,
      preset,
      engine,
      context,
      page,
      cdp,
      pageErrors,
      async setNetworkProfile(profileName: NetworkProfileName) {
        const profile = NETWORK_PROFILES[profileName];
        if (cdp) {
          await cdp.send('Network.emulateNetworkConditions', profile.cdp);
        }
      },
      async getWebRTCStats() {
        return page.evaluate(async () => {
          const api = (
            window as unknown as {
              __chipGlideNet?: { getTransportStats: () => Promise<TransportDiagnosticsResult | null> };
            }
          ).__chipGlideNet;
          return api ? api.getTransportStats() : null;
        });
      },
      async getTelemetry() {
        return page.evaluate(() => {
          const api = (
            window as unknown as {
              __chipGlideNet?: { getTelemetry: () => TelemetrySnapshotResult | null };
            }
          ).__chipGlideNet;
          return api ? api.getTelemetry() : null;
        });
      },
      async simulateBackgroundSleepAndWake(sleepMs: number) {
        // Simulate iOS Safari backgrounding: visibility -> hidden + peer socket suspension
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'hidden',
          });
          document.dispatchEvent(new Event('visibilitychange'));
          const api = (window as unknown as { __chipGlideNet?: { simulateDrop: () => void } })
            .__chipGlideNet;
          api?.simulateDrop();
        });
        await new Promise((r) => setTimeout(r, sleepMs));
        // Wake back up to foreground: visibility -> visible triggers automatic WebRTC reconnect
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', {
            configurable: true,
            value: 'visible',
          });
          document.dispatchEvent(new Event('visibilitychange'));
        });
      },
      async simulateNetworkDropAndHandover(outageMs: number) {
        if (cdp) {
          await cdp.send('Network.emulateNetworkConditions', NETWORK_PROFILES.offline.cdp);
        }
        await page.evaluate(() => {
          const api = (window as unknown as { __chipGlideNet?: { simulateDrop: () => void } })
            .__chipGlideNet;
          api?.simulateDrop();
        });
        await new Promise((r) => setTimeout(r, outageMs));
        if (cdp) {
          await cdp.send('Network.emulateNetworkConditions', NETWORK_PROFILES['4g-lte'].cdp);
        }
        await page.evaluate(() => {
          window.dispatchEvent(new Event('online'));
        });
      },
    };

    await phone.setNetworkProfile(initialProfile);
    this.phones.push(phone);
    return phone;
  }

  public async teardown(): Promise<void> {
    for (const phone of this.phones) {
      await phone.context.close().catch(() => {});
    }
    this.phones = [];
    if (this.webkitBrowser) {
      await this.webkitBrowser.close().catch(() => {});
      this.webkitBrowser = null;
    }
    if (this.chromiumBrowser) {
      await this.chromiumBrowser.close().catch(() => {});
      this.chromiumBrowser = null;
    }
    await this.signaling.stop();
    await this.stun.stop();
  }
}
