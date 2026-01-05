import dgram from "node:dgram";
import net from "node:net";
import { writeInterleaved } from "./interleaved.js";

// Bridges UDP RTP into TCP interleaved when clients request RTP/AVP/TCP.
export class RtpUdpForwarder {
  private socket = dgram.createSocket("udp4");
  private closed = false;

  constructor(
    private readonly localPort: number,
    private readonly rtspSocket: net.Socket,
    private readonly channel: number
  ) {
    this.socket.on("message", (msg) => {
      // Forward UDP RTP into RTSP TCP interleaved channel.
      writeInterleaved(this.rtspSocket, this.channel, msg);
    });
    this.socket.on("close", () => {
      this.closed = true;
    });
  }

  async bind(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.once("error", reject);
      this.socket.bind(this.localPort, () => {
        this.socket.off("error", reject);
        resolve();
      });
    });
  }

  stop(): void {
    if (!this.closed) {
      this.socket.close();
    }
  }
}
