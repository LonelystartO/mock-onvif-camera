import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { CONFIG } from "../config.js";

// ffmpeg is only used to generate H264 video and push RTP to the RTSP client.
export type FfmpegOptions = {
  clientAddress: string;
  clientVideoPort: number;
  serverVideoPort?: number;
};

export class FfmpegSession {
  private process?: ChildProcessWithoutNullStreams;

  start(options: FfmpegOptions): void {
    if (this.process) {
      return;
    }

    const args = buildFfmpegArgs(options);
    process.stdout.write(`[ffmpeg] start: ffmpeg ${args.join(" ")}\n`);
    this.process = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    this.process.stderr?.on("data", (chunk) => {
      const text = chunk.toString();
      if (text.toLowerCase().includes("error")) {
        process.stderr.write(`[ffmpeg] ${text}`);
      }
    });
    this.process.once("exit", (code) => {
      this.process = undefined;
      if (code !== 0 && code !== null) {
        process.stderr.write(`[ffmpeg] exited with code ${code}\n`);
      }
    });
  }

  stop(): void {
    if (!this.process) {
      return;
    }
    this.process.kill("SIGTERM");
    this.process = undefined;
  }
}

function buildFfmpegArgs(options: FfmpegOptions): string[] {
  const inputArgs = buildInputArgs();
  // ffmpeg generates H264 video and pushes RTP to the client's RTP port.
  const query = new URLSearchParams({ pkt_size: "1200" });
  if (options.serverVideoPort !== undefined) {
    query.set("localport", String(options.serverVideoPort));
  }
  const outputUrl = `rtp://${options.clientAddress}:${options.clientVideoPort}?${query.toString()}`;

  return [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-re",
    ...inputArgs,
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-tune",
    "zerolatency",
    "-pix_fmt",
    "yuv420p",
    "-profile:v",
    "baseline",
    "-level",
    "3.1",
    "-b:v",
    `${CONFIG.video.bitrateKbps}k`,
    "-maxrate",
    `${CONFIG.video.bitrateKbps}k`,
    "-bufsize",
    `${CONFIG.video.bitrateKbps * 2}k`,
    "-g",
    String(CONFIG.video.fps * 2),
    "-f",
    "rtp",
    outputUrl
  ];
}

function buildInputArgs(): string[] {
  if (CONFIG.video.source === "testsrc") {
    // Synthetic test source (color bars).
    const size = `${CONFIG.video.width}x${CONFIG.video.height}`;
    const rate = String(CONFIG.video.fps);
    return [
      "-f",
      "lavfi",
      "-i",
      `testsrc=size=${size}:rate=${rate}`
    ];
  }

  if (CONFIG.video.source.startsWith("v4l2:")) {
    // Linux camera input.
    const device = CONFIG.video.source.replace("v4l2:", "");
    return [
      "-f",
      "v4l2",
      "-framerate",
      String(CONFIG.video.fps),
      "-video_size",
      `${CONFIG.video.width}x${CONFIG.video.height}`,
      "-i",
      device
    ];
  }

  if (CONFIG.video.source.startsWith("avfoundation:")) {
    // macOS camera input.
    const device = CONFIG.video.source.replace("avfoundation:", "");
    return [
      "-f",
      "avfoundation",
      "-framerate",
      String(CONFIG.video.fps),
      "-video_size",
      `${CONFIG.video.width}x${CONFIG.video.height}`,
      "-i",
      `${device}:none`
    ];
  }

  return ["-i", CONFIG.video.source];
}
