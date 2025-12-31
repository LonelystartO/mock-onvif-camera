import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";

export class TalkbackMonitor {
  private process?: ChildProcessWithoutNullStreams;
  private enabled = (process.env.TALKBACK_PLAYBACK ?? "false").toLowerCase() === "true";

  start(): void {
    if (!this.enabled || this.process) {
      return;
    }

    this.process = spawn(
      "ffplay",
      [
        "-nodisp",
        "-loglevel",
        "warning",
        "-fflags",
        "nobuffer",
        "-flags",
        "low_delay",
        "-probesize",
        "32",
        "-analyzeduration",
        "0",
        "-f",
        "alaw",
        "-ar",
        "8000",
        "-ac",
        "1",
        "-i",
        "pipe:0"
      ],
      { stdio: ["pipe", "ignore", "pipe"] }
    );

    this.process.on("error", (err) => {
      process.stderr.write(`[talkback] ffplay failed: ${String(err)}\n`);
      this.process = undefined;
    });

    this.process.stdin?.on("error", (err) => {
      const code = (err as NodeJS.ErrnoException).code ?? "UNKNOWN";
      if (code !== "EPIPE") {
        process.stderr.write(`[talkback] ffplay stdin error: ${String(err)}\n`);
      }
      this.process = undefined;
    });

    this.process.stderr?.on("data", (chunk) => {
      const text = chunk.toString();
      if (text.toLowerCase().includes("error")) {
        process.stderr.write(`[talkback] ${text}`);
      }
    });

    this.process.once("exit", (code, signal) => {
      process.stderr.write(
        `[talkback] ffplay exited code=${code ?? "null"} signal=${signal ?? "null"}\n`
      );
      this.process = undefined;
    });
  }

  stop(): void {
    if (!this.process) {
      return;
    }
    this.process.kill("SIGTERM");
    this.process = undefined;
  }

  handleRtpPacket(packet: Buffer): void {
    if (!this.enabled) {
      return;
    }

    this.start();
    const payload = extractRtpPayload(packet);
    if (!payload || payload.length === 0) {
      return;
    }

    const stdin = this.process?.stdin;
    if (!stdin || !stdin.writable) {
      return;
    }
    stdin.write(payload);
  }
}

function extractRtpPayload(packet: Buffer): Buffer | null {
  if (packet.length < 12) {
    return null;
  }

  const first = packet[0];
  const cc = first & 0x0f;
  const hasExtension = (first & 0x10) !== 0;
  const hasPadding = (first & 0x20) !== 0;

  let offset = 12 + cc * 4;
  if (packet.length < offset) {
    return null;
  }

  if (hasExtension) {
    if (packet.length < offset + 4) {
      return null;
    }
    const extLenWords = packet.readUInt16BE(offset + 2);
    offset += 4 + extLenWords * 4;
    if (packet.length < offset) {
      return null;
    }
  }

  let end = packet.length;
  if (hasPadding) {
    const padding = packet[packet.length - 1];
    end = Math.max(offset, packet.length - padding);
  }

  return packet.subarray(offset, end);
}
