import net from "node:net";
import { CONFIG } from "../config.js";
import { normalizeAddress } from "../utils/net.js";
import { buildSdp } from "./sdp.js";
import { RtspSession } from "./session.js";

const CRLF = "\r\n";

type RtspHeaders = Record<string, string>;

type RtspRequest = {
  method: string;
  uri: string;
  version: string;
  headers: RtspHeaders;
  body: string;
};

type ConnectionContext = {
  buffer: string;
  session?: RtspSession;
  statsTimer?: NodeJS.Timeout;
};

export class RtspServer {
  private server?: net.Server;

  start(): void {
    this.server = net.createServer((socket) => {
      const ctx: ConnectionContext = { buffer: "" };
      const clientAddress = normalizeAddress(socket.remoteAddress ?? "127.0.0.1");

      socket.on("data", (chunk) => {
        ctx.buffer += chunk.toString();
        this.consumeBuffer(socket, ctx, clientAddress).catch((err) => {
          process.stderr.write(`[rtsp] error: ${String(err)}\n`);
        });
      });

      socket.on("error", (err) => {
        const code = (err as NodeJS.ErrnoException).code ?? "UNKNOWN";
        if (code === "ECONNRESET" || code === "EPIPE") {
          this.logConn(`client disconnected (${code})`);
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
      const separatorIndex = ctx.buffer.indexOf("\r\n\r\n");
      if (separatorIndex === -1) {
        return;
      }

      const raw = ctx.buffer.slice(0, separatorIndex + 4);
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
    this.logRx(`${request.method} ${request.uri} CSeq=${cseq}`);

    switch (request.method) {
      case "OPTIONS": {
        this.writeResponse(socket, 200, "OK", cseq, {
          Public: "OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN"
        });
        this.logTxResponse(200, "OK", cseq);
        return;
      }
      case "DESCRIBE": {
        const sdp = buildSdp();
        this.logTxBlock("SDP", sdp);
        this.writeResponse(socket, 200, "OK", cseq, {
          "Content-Base": `rtsp://${CONFIG.externalHost}:${CONFIG.rtspPort}${CONFIG.rtspPath}/`,
          "Content-Type": "application/sdp",
          "Content-Length": Buffer.byteLength(sdp).toString()
        }, sdp);
        this.logTxResponse(200, "OK", cseq);
        return;
      }
      case "SETUP": {
        const trackId = parseTrackId(request.uri);
        const transport = request.headers["transport"] ?? "";
        if (transport) {
          this.logRx(`Transport: ${transport}`);
        } else {
          this.logRx("Transport: (missing)");
        }

        if (isInterleavedTransport(transport)) {
          this.writeResponse(socket, 461, "Unsupported Transport", cseq);
          this.logTxResponse(461, "Unsupported Transport", cseq);
          return;
        }

        const ports = parseClientPorts(transport);

        if (!trackId && trackId !== 0) {
          this.writeResponse(socket, 454, "Session Not Found", cseq);
          this.logTxResponse(454, "Session Not Found", cseq);
          return;
        }

        if (!ports) {
          this.writeResponse(socket, 400, "Bad Request", cseq);
          this.logTxResponse(400, "Bad Request", cseq);
          return;
        }

        if (!ctx.session) {
          ctx.session = new RtspSession(createSessionId(), clientAddress);
        }

        const session = ctx.session;
        const transportPorts =
          trackId === 0
            ? await session.setupVideo(ports.rtp, ports.rtcp)
            : await session.setupAudio(ports.rtp, ports.rtcp);

        const transportHeader = [
          "RTP/AVP",
          "unicast",
          `client_port=${transportPorts.clientRtpPort}-${transportPorts.clientRtcpPort}`,
          `server_port=${transportPorts.serverRtpPort}-${transportPorts.serverRtcpPort}`
        ].join(";");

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
        this.logTx(`Transport: ${transportHeader}`);
        this.logTxResponse(200, "OK", cseq);
        return;
      }
      case "PLAY": {
        const sessionHeader = request.headers["session"];
        if (!ctx.session || (sessionHeader && sessionHeader !== ctx.session.id)) {
          this.writeResponse(socket, 454, "Session Not Found", cseq);
          this.logTxResponse(454, "Session Not Found", cseq);
          return;
        }

        ctx.session.start();

        if (!ctx.statsTimer) {
          ctx.statsTimer = setInterval(() => {
            const stats = ctx.session?.getAudioStats();
            if (stats && stats.packetsReceived > 0) {
              process.stdout.write(
                `[rtsp] talkback packets=${stats.packetsReceived} bytes=${stats.bytesReceived}\n`
              );
            }
          }, 5000);
        }

        this.writeResponse(socket, 200, "OK", cseq, {
          Session: ctx.session.id,
          "RTP-Info": `url=rtsp://${CONFIG.externalHost}:${CONFIG.rtspPort}${CONFIG.rtspPath}/trackID=0`
        });
        this.logTxResponse(200, "OK", cseq);
        return;
      }
      case "TEARDOWN": {
        ctx.session?.stop();
        this.writeResponse(socket, 200, "OK", cseq, {
          Session: ctx.session?.id ?? ""
        });
        this.logTxResponse(200, "OK", cseq);
        return;
      }
      default: {
        this.writeResponse(socket, 501, "Not Implemented", cseq);
        this.logTxResponse(501, "Not Implemented", cseq);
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
    const lines = [`RTSP/1.0 ${statusCode} ${statusText}`, `CSeq: ${cseq}`];
    for (const [key, value] of Object.entries(headers)) {
      lines.push(`${key}: ${value}`);
    }
    lines.push(CRLF);

    const response = lines.join(CRLF) + (body ?? "");
    socket.write(response);
  }

  private logRx(message: string): void {
    process.stdout.write(`[rtsp][rx] ${message}\n`);
  }

  private logTx(message: string): void {
    process.stdout.write(`[rtsp][tx] ${message}\n`);
  }

  private logConn(message: string): void {
    process.stdout.write(`[rtsp][conn] ${message}\n`);
  }

  private logTxResponse(statusCode: number, statusText: string, cseq: string): void {
    this.logTx(`${statusCode} ${statusText} CSeq=${cseq}`);
  }

  private logTxBlock(label: string, block: string): void {
    this.logTx(`${label}:`);
    for (const line of block.replace(/\r\n/g, "\n").split("\n")) {
      if (line.trim().length === 0) {
        continue;
      }
      this.logTx(`  ${line}`);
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
