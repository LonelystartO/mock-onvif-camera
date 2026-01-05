import net from "node:net";
import { CONFIG } from "../config.js";
import { normalizeAddress } from "../utils/net.js";
import { buildSdp } from "./sdp.js";
import { RtspSession } from "./session.js";

// RTSP control server: parses requests and manages session setup/play/teardown.
const CRLF = "\r\n";
const BACKCHANNEL_TOKEN = "www.onvif.org/ver20/backchannel";

type RtspHeaders = Record<string, string>;

type RtspRequest = {
  method: string;
  uri: string;
  version: string;
  headers: RtspHeaders;
  body: string;
};

type ConnectionContext = {
  buffer: Buffer;
  session?: RtspSession;
  statsTimer?: NodeJS.Timeout;
  clientTag?: string;
};

export class RtspServer {
  private server?: net.Server;

  start(): void {
    this.server = net.createServer((socket) => {
      const ctx: ConnectionContext = { buffer: Buffer.alloc(0) };
      const clientAddress = normalizeAddress(socket.remoteAddress ?? "127.0.0.1");
      ctx.clientTag = `${clientAddress}:${socket.remotePort ?? "?"}`;

      socket.on("data", (chunk) => {
        ctx.buffer = Buffer.concat([ctx.buffer, chunk]);
        this.consumeBuffer(socket, ctx, clientAddress).catch((err) => {
          process.stderr.write(`[rtsp] error: ${String(err)}\n`);
        });
      });

      socket.on("error", (err) => {
        const code = (err as NodeJS.ErrnoException).code ?? "UNKNOWN";
        if (code === "ECONNRESET" || code === "EPIPE") {
          this.logConn(ctx, `client disconnected (${code})`);
          return;
        }
        process.stderr.write(`[rtsp] socket error: ${String(err)}\n`);
      });

      socket.on("close", () => {
        ctx.session?.stop();
        if (ctx.statsTimer) {
          clearInterval(ctx.statsTimer);
        }
      });
    });

    this.server.listen(CONFIG.rtspPort, CONFIG.host, () => {
      process.stdout.write(`[rtsp] listening on ${CONFIG.host}:${CONFIG.rtspPort}\n`);
    });
  }

  private async consumeBuffer(
    socket: net.Socket,
    ctx: ConnectionContext,
    clientAddress: string
  ): Promise<void> {
    while (true) {
      if (ctx.buffer.length === 0) {
        return;
      }

      // RTSP interleaved RTP starts with '$' and includes channel + length.
      if (ctx.buffer[0] === 0x24) {
        if (ctx.buffer.length < 4) {
          return;
        }
        const channel = ctx.buffer[1];
        const length = ctx.buffer.readUInt16BE(2);
        if (ctx.buffer.length < 4 + length) {
          return;
        }
        const payload = ctx.buffer.slice(4, 4 + length);
        ctx.buffer = ctx.buffer.slice(4 + length);
        ctx.session?.handleInterleaved(channel, payload);
        continue;
      }

      // Otherwise this is a normal RTSP request (text headers).
      const separatorIndex = ctx.buffer.indexOf(CRLF + CRLF);
      if (separatorIndex === -1) {
        return;
      }

      const raw = ctx.buffer.slice(0, separatorIndex + 4).toString("utf8");
      ctx.buffer = ctx.buffer.slice(separatorIndex + 4);

      const request = parseRtspRequest(raw);
      if (!request) {
        continue;
      }

      await this.handleRequest(socket, ctx, clientAddress, request);
    }
  }

  private async handleRequest(
    socket: net.Socket,
    ctx: ConnectionContext,
    clientAddress: string,
    request: RtspRequest
  ): Promise<void> {
    const cseq = request.headers["cseq"] ?? "0";
    this.logRx(ctx, `${request.method} ${request.uri} CSeq=${cseq}`);
    if (CONFIG.logVerbose) {
      this.logHeaders(ctx, request.headers);
    }

    switch (request.method) {
      case "OPTIONS": {
        this.writeResponse(socket, 200, "OK", cseq, {
          Public: "OPTIONS, DESCRIBE, SETUP, PLAY, RECORD, TEARDOWN",
          Supported: BACKCHANNEL_TOKEN
        });
        this.logTxResponse(ctx, 200, "OK", cseq);
        return;
      }
      case "DESCRIBE": {
        const sdp = buildSdp();
        this.logTxBlock(ctx, "SDP", sdp);
        this.writeResponse(socket, 200, "OK", cseq, {
          "Content-Base": `rtsp://${CONFIG.externalHost}:${CONFIG.rtspPort}${CONFIG.rtspPath}/`,
          "Content-Type": "application/sdp",
          "Content-Length": Buffer.byteLength(sdp).toString(),
          Supported: BACKCHANNEL_TOKEN
        }, sdp);
        this.logTxResponse(ctx, 200, "OK", cseq);
        return;
      }
      case "SETUP": {
        const trackId = parseTrackId(request.uri);
        const transport = request.headers["transport"] ?? "";
        if (transport) {
          this.logRx(ctx, `Transport: ${transport}`);
        } else {
          this.logRx(ctx, "Transport: (missing)");
        }

        const transportProfileRaw = parseTransportProfile(transport);
        const isTcp = isInterleavedTransport(transport);
        const transportProfile = isTcp && transportProfileRaw.toUpperCase() === "RTP/AVP"
          ? "RTP/AVP/TCP"
          : transportProfileRaw;
        const transportMode = parseTransportMode(transport);
        const interleaved = isTcp ? parseInterleavedChannels(transport) : null;
        const ports = isTcp ? null : parseClientPorts(transport);
        if (!trackId && trackId !== 0) {
          this.writeResponse(socket, 454, "Session Not Found", cseq);
          this.logTxResponse(ctx, 454, "Session Not Found", cseq);
          return;
        }

        if (![0, 1, 2].includes(trackId)) {
          this.writeResponse(socket, 404, "Not Found", cseq);
          this.logTxResponse(ctx, 404, "Not Found", cseq);
          return;
        }

        if (isTcp && !interleaved) {
          this.writeResponse(socket, 400, "Bad Request", cseq);
          this.logTxResponse(ctx, 400, "Bad Request", cseq);
          return;
        }

        if (!isTcp && !ports) {
          this.writeResponse(socket, 400, "Bad Request", cseq);
          this.logTxResponse(ctx, 400, "Bad Request", cseq);
          return;
        }

        if (!ctx.session) {
          ctx.session = new RtspSession(createSessionId(), clientAddress);
          this.logInfo(ctx, `session created id=${ctx.session.id}`);
        }
        ctx.session.setInterleavedSocket(socket);

        const session = ctx.session;
        let transportHeader = "";
        // trackID=0 video, trackID=1 audio out, trackID=2 backchannel (talkback).
        const trackName = trackId === 0 ? "video" : trackId === 1 ? "audio" : "backchannel";
        if (isTcp && interleaved) {
          if (trackId === 0) {
            await session.setupVideoTcp(interleaved.rtp, interleaved.rtcp);
          } else if (trackId === 1) {
            await session.setupAudioSendTcp(interleaved.rtp, interleaved.rtcp);
          } else {
            await session.setupBackchannelTcp(interleaved.rtp, interleaved.rtcp);
          }
          transportHeader = [transportProfile, "unicast", `interleaved=${interleaved.rtp}-${interleaved.rtcp}`].join(";");
          this.logInfo(ctx, `SETUP track=${trackName} transport=tcp interleaved=${interleaved.rtp}-${interleaved.rtcp}`);
        } else if (ports) {
          const transportPorts =
            trackId === 0
              ? await session.setupVideo(ports.rtp, ports.rtcp)
              : trackId === 1
                ? await session.setupAudioSend(ports.rtp, ports.rtcp)
                : await session.setupBackchannel(ports.rtp, ports.rtcp);
          transportHeader = [
            transportProfile,
            "unicast",
            `client_port=${transportPorts.clientRtpPort}-${transportPorts.clientRtcpPort}`,
            `server_port=${transportPorts.serverRtpPort}-${transportPorts.serverRtcpPort}`
          ].join(";");
          this.logInfo(
            ctx,
            `SETUP track=${trackName} transport=udp client=${transportPorts.clientRtpPort}-${transportPorts.clientRtcpPort} server=${transportPorts.serverRtpPort}-${transportPorts.serverRtcpPort}`
          );
        }
        if (transportMode) {
          transportHeader = `${transportHeader};mode=${transportMode}`;
        } else if (trackId === 2) {
          transportHeader = `${transportHeader};mode=record`;
        }

        this.writeResponse(
          socket,
          200,
          "OK",
          cseq,
          {
            Transport: transportHeader,
            Session: session.id
          }
        );
        this.logTx(ctx, `Transport: ${transportHeader}`);
        this.logTxResponse(ctx, 200, "OK", cseq);
        return;
      }
      case "PLAY": {
        const sessionHeader = request.headers["session"];
        if (!ctx.session || (sessionHeader && sessionHeader !== ctx.session.id)) {
          this.writeResponse(socket, 454, "Session Not Found", cseq);
          this.logTxResponse(ctx, 454, "Session Not Found", cseq);
          return;
        }

        ctx.session.start();

        if (!ctx.statsTimer) {
          ctx.statsTimer = setInterval(() => {
            const stats = ctx.session?.getAudioStats();
            if (stats && stats.packetsReceived > 0) {
              this.logInfo(
                ctx,
                `talkback packets=${stats.packetsReceived} bytes=${stats.bytesReceived}`
              );
            }
          }, 5000);
        }

        this.writeResponse(socket, 200, "OK", cseq, {
          Session: ctx.session.id,
          "RTP-Info": `url=rtsp://${CONFIG.externalHost}:${CONFIG.rtspPort}${CONFIG.rtspPath}/trackID=0`
        });
        this.logTxResponse(ctx, 200, "OK", cseq);
        return;
      }
      case "RECORD": {
        const sessionHeader = request.headers["session"];
        if (!ctx.session || (sessionHeader && sessionHeader !== ctx.session.id)) {
          this.writeResponse(socket, 454, "Session Not Found", cseq);
          this.logTxResponse(ctx, 454, "Session Not Found", cseq);
          return;
        }

        ctx.session.start();
        this.writeResponse(socket, 200, "OK", cseq, {
          Session: ctx.session.id
        });
        this.logTxResponse(ctx, 200, "OK", cseq);
        return;
      }
      case "TEARDOWN": {
        ctx.session?.stop();
        this.writeResponse(socket, 200, "OK", cseq, {
          Session: ctx.session?.id ?? ""
        });
        this.logTxResponse(ctx, 200, "OK", cseq);
        return;
      }
      default: {
        this.writeResponse(socket, 501, "Not Implemented", cseq);
        this.logTxResponse(ctx, 501, "Not Implemented", cseq);
      }
    }
  }

  private writeResponse(
    socket: net.Socket,
    statusCode: number,
    statusText: string,
    cseq: string,
    headers: Record<string, string> = {},
    body?: string
  ): void {
    // RTSP response is plain text with CRLF separators.
    const lines = [`RTSP/1.0 ${statusCode} ${statusText}`, `CSeq: ${cseq}`];
    for (const [key, value] of Object.entries(headers)) {
      lines.push(`${key}: ${value}`);
    }
    lines.push(CRLF);

    const response = lines.join(CRLF) + (body ?? "");
    socket.write(response);
  }

  private logRx(ctx: ConnectionContext, message: string): void {
    process.stdout.write(`[rtsp][rx][${ctx.clientTag ?? "unknown"}] ${message}\n`);
  }

  private logTx(ctx: ConnectionContext, message: string): void {
    process.stdout.write(`[rtsp][tx][${ctx.clientTag ?? "unknown"}] ${message}\n`);
  }

  private logConn(ctx: ConnectionContext, message: string): void {
    process.stdout.write(`[rtsp][conn][${ctx.clientTag ?? "unknown"}] ${message}\n`);
  }

  private logInfo(ctx: ConnectionContext, message: string): void {
    process.stdout.write(`[rtsp][info][${ctx.clientTag ?? "unknown"}] ${message}\n`);
  }

  private logTxResponse(
    ctx: ConnectionContext,
    statusCode: number,
    statusText: string,
    cseq: string
  ): void {
    this.logTx(ctx, `${statusCode} ${statusText} CSeq=${cseq}`);
  }

  private logTxBlock(ctx: ConnectionContext, label: string, block: string): void {
    this.logTx(ctx, `${label}:`);
    for (const line of block.replace(/\r\n/g, "\n").split("\n")) {
      if (line.trim().length === 0) {
        continue;
      }
      this.logTx(ctx, `  ${line}`);
    }
  }

  private logHeaders(ctx: ConnectionContext, headers: RtspHeaders): void {
    const entries = Object.entries(headers);
    if (entries.length === 0) {
      return;
    }
    this.logRx(ctx, "headers:");
    for (const [key, value] of entries) {
      this.logRx(ctx, `  ${key}: ${value}`);
    }
  }
}

function parseRtspRequest(raw: string): RtspRequest | null {
  const lines = raw.split(CRLF);
  const requestLine = lines.shift();
  if (!requestLine) {
    return null;
  }

  const [method, uri, version] = requestLine.split(" ");
  if (!method || !uri || !version) {
    return null;
  }

  const headers: RtspHeaders = {};
  for (const line of lines) {
    if (!line) {
      continue;
    }
    const index = line.indexOf(":");
    if (index === -1) {
      continue;
    }
    const key = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();
    headers[key] = value;
  }

  return {
    method,
    uri,
    version,
    headers,
    body: ""
  };
}

function parseTrackId(uri: string): number | null {
  const match = uri.match(/trackID=(\d+)/i);
  if (!match) {
    return null;
  }
  return Number(match[1]);
}

function parseClientPorts(transport: string): { rtp: number; rtcp: number } | null {
  const match = transport.match(/client_port=(\d+)(?:-(\d+))?/i);
  if (!match) {
    return null;
  }
  const rtp = Number(match[1]);
  const rtcp = match[2] ? Number(match[2]) : rtp + 1;
  return { rtp, rtcp };
}

function parseTransportProfile(transport: string): string {
  if (!transport) {
    return "RTP/AVP";
  }
  const token = transport.split(";")[0]?.trim();
  if (!token) {
    return "RTP/AVP";
  }
  return token;
}

function parseTransportMode(transport: string): string | null {
  if (!transport) {
    return null;
  }
  const match = transport.match(/mode=\"?([a-zA-Z]+)\"?/i);
  if (!match) {
    return null;
  }
  return match[1].toLowerCase();
}

function parseInterleavedChannels(transport: string): { rtp: number; rtcp: number } | null {
  const match = transport.match(/interleaved=(\d+)-(\d+)/i);
  if (!match) {
    return null;
  }
  return { rtp: Number(match[1]), rtcp: Number(match[2]) };
}

function isInterleavedTransport(transport: string): boolean {
  if (!transport) {
    return false;
  }
  return (
    transport.toLowerCase().includes("rtp/avp/tcp") ||
    transport.toLowerCase().includes("interleaved=")
  );
}

function createSessionId(): string {
  return Math.floor(Math.random() * 1e9).toString();
}
