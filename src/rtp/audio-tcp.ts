import net from "node:net";
import { randomBytes } from "node:crypto";
import { writeInterleaved } from "./interleaved.js";

// RTP audio sender over RTSP TCP interleaved channels.
export class RtpAudioInterleavedSender {
  private sequence = Math.floor(Math.random() * 0xffff);
  private timestamp = Math.floor(Math.random() * 0xffffffff);
  private ssrc = randomBytes(4).readUInt32BE(0);
  private interval?: NodeJS.Timeout;
  // 20ms of PCMA (G.711 A-law) silence at 8kHz => 160 samples.
  private payload = Buffer.alloc(160, 0xd5);

  constructor(private readonly rtspSocket: net.Socket, private readonly channel: number) {}

  start(): void {
    if (this.interval) {
      return;
    }
    // 20ms per packet to match 8kHz PCMA timing.
    this.interval = setInterval(() => this.sendRtpPacket(), 20);
  }

  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
  }

  private sendRtpPacket(): void {
    // RTP header + PCMA payload, then wrap in RTSP interleaved framing.
    const header = Buffer.alloc(12);
    header[0] = 0x80;
    header[1] = 8; // PCMA payload type
    header.writeUInt16BE(this.sequence, 2);
    header.writeUInt32BE(this.timestamp, 4);
    header.writeUInt32BE(this.ssrc, 8);

    const packet = Buffer.concat([header, this.payload]);
    writeInterleaved(this.rtspSocket, this.channel, packet);

    this.sequence = (this.sequence + 1) & 0xffff;
    this.timestamp = (this.timestamp + 160) >>> 0;
  }
}
