import crypto from 'node:crypto';
import type { IceServerConfig } from '@peerlink/protocol';
import type { ServerConfig } from '../config.js';

export class TurnService {
  private readonly config: ServerConfig;

  constructor(config: ServerConfig) {
    this.config = config;
  }

  public generateIceServers(sessionId: string, nowSeconds = Math.floor(Date.now() / 1000)): IceServerConfig[] {
    const servers: IceServerConfig[] = [];

    const stunUrls = this.parseUrlList(this.config.STUN_URLS);
    if (stunUrls.length > 0) {
      servers.push({ urls: stunUrls });
    }

    const turnUrls = this.parseUrlList(this.config.TURN_URLS);
    if (turnUrls.length > 0) {
      if (this.config.TURN_SHARED_SECRET) {
        const expiry = nowSeconds + this.config.TURN_CREDENTIAL_TTL;
        const username = `${expiry}:${sessionId}`;
        const credential = crypto
          .createHmac('sha1', this.config.TURN_SHARED_SECRET)
          .update(username)
          .digest('base64');
        servers.push({
          urls: turnUrls,
          username,
          credential
        });
      } else if (this.config.TURN_STATIC_USERNAME && this.config.TURN_STATIC_CREDENTIAL) {
        servers.push({
          urls: turnUrls,
          username: this.config.TURN_STATIC_USERNAME,
          credential: this.config.TURN_STATIC_CREDENTIAL
        });
      }
    }

    return servers;
  }

  private parseUrlList(raw: string): string[] {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
}
