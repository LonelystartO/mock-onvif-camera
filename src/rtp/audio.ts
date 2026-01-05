import dgram from "node:dgram";
import { randomBytes } from "node:crypto";

// UDP RTP audio channel for PCMA (payload type 8).
export type RtpAudioStats = {
  packetsReceived: number;
  bytesReceived: number;
};

export class RtpAudioChannel {
  private socket = dgram.createSocket("udp4");
  private sequence = Math.floor(Math.random() * 0xffff);
  private timestamp = Math.floor(Math.random() * 0xffffffff);
  private ssrc = randomBytes(4).readUInt32BE(0);
  private interval?: NodeJS.Timeout;
  private closed = false;
  // 20ms of PCMA (G.711 A-law) silence at 8kHz => 160 samples.
  private payload = Buffer.alloc(160, 0xd5);
  private stats: RtpAudioStats = { packetsReceived: 0, bytesReceived: 0 };
  private sendEnabled: boolean;
  private onRtpPacket?: (packet: Buffer) => void;

  constructor(
    public readonly serverPort: number,
    private readonly clientAddress: string,
    private readonly clientPort: number,
    options?: { sendEnabled?: boolean; onRtpPacket?: (packet: Buffer) => void }
  ) {
    this.sendEnabled = options?.sendEnabled ?? true;
    this.onRtpPacket = options?.onRtpPacket;
    this.socket.on("message", (msg) => {
      // Incoming RTP from client (used for backchannel/talkback).
      this.stats.packetsReceived += 1;
      this.stats.bytesReceived += msg.length;
      this.onRtpPacket?.(msg);
    });
    this.socket.on("close", () => {
      this.closed = true;
    });
  }

  async bind(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.once("error", reject);
      this.socket.bind(this.serverPort, () => {
        this.socket.off("error", reject);
        resolve();
      });
    });
  }

  start(): void {
    if (!this.sendEnabled || this.interval) {
      return;
    }
    // 50 packets per second => 20ms per RTP packet.
    this.interval = setInterval(() => this.sendRtpPacket(), 20);
  }

  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
    if (!this.closed) {
      this.socket.close();
    }
  }

  getStats(): RtpAudioStats {
    return { ...this.stats };
  }

  private sendRtpPacket(): void {
    // Build a minimal RTP header for PCMA payload type 8.
    const header = Buffer.alloc(12);
    header[0] = 0x80;
    header[1] = 8; // PCMA payload type
    header.writeUInt16BE(this.sequence, 2);
    header.writeUInt32BE(this.timestamp, 4);
    header.writeUInt32BE(this.ssrc, 8);

    const packet = Buffer.concat([header, this.payload]);
    this.socket.send(packet, this.clientPort, this.clientAddress);

    this.sequence = (this.sequence + 1) & 0xffff;
    this.timestamp = (this.timestamp + 160) >>> 0;
  }
}
