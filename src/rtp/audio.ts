import dgram from "node:dgram";
import { randomBytes } from "node:crypto";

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
  // 20ms of PCMA (G.711 A-law) silence at 8kHz => 160 samples.
  private payload = Buffer.alloc(160, 0xd5);
  private stats: RtpAudioStats = { packetsReceived: 0, bytesReceived: 0 };

  constructor(
    public readonly serverPort: number,
    private readonly clientAddress: string,
    private readonly clientPort: number
  ) {
    this.socket.on("message", (msg) => {
      this.stats.packetsReceived += 1;
      this.stats.bytesReceived += msg.length;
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
    if (this.interval) {
      return;
    }
    this.interval = setInterval(() => this.sendRtpPacket(), 20);
  }

  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
    this.socket.close();
  }

  getStats(): RtpAudioStats {
    return { ...this.stats };
  }

  private sendRtpPacket(): void {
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
