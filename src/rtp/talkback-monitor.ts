import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";

// Optional local playback/debugging of talkback RTP payloads (PCMA).
export class TalkbackMonitor {
  private process?: ChildProcessWithoutNullStreams;
  private enabled = (process.env.TALKBACK_PLAYBACK ?? "false").toLowerCase() === "true";
  private logAllStderr = (process.env.TALKBACK_LOG_STDERR ?? "false").toLowerCase() === "true";
  private dumpPath = process.env.TALKBACK_DUMP_PATH ?? "";
  private dumpStream?: fs.WriteStream;

  start(): void {
    if (!this.enabled || this.process) {
      return;
    }

    if (this.dumpPath && !this.dumpStream) {
      this.dumpStream = fs.createWriteStream(this.dumpPath, { flags: "a" });
      this.dumpStream.on("error", (err) => {
        process.stderr.write(`[talkback] dump file error: ${String(err)}\n`);
        this.dumpStream = undefined;
      });
    }

    this.process = spawn(
      "ffplay",
      ["-nodisp", "-loglevel", "warning", "-f", "alaw", "-ar", "8000", "-i", "-"],
      { stdio: ["pipe", "ignore", "pipe"] }
    );
    process.stderr.write(`[talkback] ffplay started pid=${this.process.pid ?? "unknown"}\n`);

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
      if (this.logAllStderr) {
        process.stderr.write(`[talkback] ${text}`);
      } else if (text.toLowerCase().includes("error")) {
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
    this.dumpStream?.end();
    this.dumpStream = undefined;
  }

  handleRtpPacket(packet: Buffer): void {
    if (!this.enabled) {
      return;
    }

    // Lazy-start ffplay on first RTP packet.
    this.start();
    const payload = extractRtpPayload(packet);
    if (!payload || payload.length === 0) {
      return;
    }

    if (this.dumpStream?.writable) {
      this.dumpStream.write(payload);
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
