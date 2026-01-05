import net from "node:net";
import { FfmpegSession } from "../ffmpeg/manager.js";
import { RtpAudioChannel, RtpAudioStats } from "../rtp/audio.js";
import { RtpAudioInterleavedSender } from "../rtp/audio-tcp.js";
import { TalkbackMonitor } from "../rtp/talkback-monitor.js";
import { RtpUdpForwarder } from "../rtp/udp-forwarder.js";
import { getEvenUdpPort } from "../utils/ports.js";

// One RTSP session owns transport ports, ffmpeg video output, and backchannel stats.
export type TransportPorts = {
  clientRtpPort: number;
  clientRtcpPort: number;
  serverRtpPort: number;
  serverRtcpPort: number;
};

export class RtspSession {
  readonly id: string;
  readonly clientAddress: string;
  private videoPorts?: TransportPorts;
  private audioOutPorts?: TransportPorts;
  private audioOutChannel?: RtpAudioChannel;
  private backchannelPorts?: TransportPorts;
  private backchannelChannel?: RtpAudioChannel;
  private videoInterleaved?: { rtpChannel: number; rtcpChannel: number };
  private audioOutInterleaved?: { rtpChannel: number; rtcpChannel: number };
  private backchannelInterleaved?: { rtpChannel: number; rtcpChannel: number };
  private interleavedSocket?: net.Socket;
  private videoForwarder?: RtpUdpForwarder;
  private audioOutTcp?: RtpAudioInterleavedSender;
  private backchannelTcpStats: RtpAudioStats = { packetsReceived: 0, bytesReceived: 0 };
  private talkbackMonitor = new TalkbackMonitor();
  private backchannelDebugCount = 0;
  private ffmpeg = new FfmpegSession();
  private stopped = false;

  constructor(id: string, clientAddress: string) {
    this.id = id;
    this.clientAddress = clientAddress;
  }

  setInterleavedSocket(socket: net.Socket): void {
    this.interleavedSocket = socket;
  }

  async setupVideo(clientRtpPort: number, clientRtcpPort?: number): Promise<TransportPorts> {
    // UDP video: we will send RTP to clientRtpPort.
    if (this.videoPorts) {
      return this.videoPorts;
    }

    const serverRtpPort = await getEvenUdpPort();
    const serverRtcpPort = serverRtpPort + 1;

    this.videoPorts = {
      clientRtpPort,
      clientRtcpPort: clientRtcpPort ?? clientRtpPort + 1,
      serverRtpPort,
      serverRtcpPort
    };

    return this.videoPorts;
  }

  async setupVideoTcp(rtpChannel: number, rtcpChannel: number): Promise<{ rtpChannel: number; rtcpChannel: number }> {
    // TCP interleaved video: ffmpeg sends RTP to a local UDP port, then we forward it
    // into the RTSP TCP connection as interleaved frames.
    if (this.videoInterleaved) {
      return this.videoInterleaved;
    }

    const serverRtpPort = await getEvenUdpPort();
    this.videoInterleaved = { rtpChannel, rtcpChannel };
    if (!this.interleavedSocket) {
      throw new Error("RTSP socket not available for interleaved video");
    }
    this.videoForwarder = new RtpUdpForwarder(serverRtpPort, this.interleavedSocket, rtpChannel);
    await this.videoForwarder.bind();
    this.videoPorts = {
      clientRtpPort: serverRtpPort,
      clientRtcpPort: serverRtpPort + 1,
      serverRtpPort,
      serverRtcpPort: serverRtpPort + 1
    };

    return this.videoInterleaved;
  }

  async setupAudioSend(clientRtpPort: number, clientRtcpPort?: number): Promise<TransportPorts> {
    // Audio out (camera -> client). We send silent PCMA frames by default.
    if (this.audioOutPorts) {
      return this.audioOutPorts;
    }

    const serverRtpPort = await getEvenUdpPort();
    const serverRtcpPort = serverRtpPort + 1;

    this.audioOutPorts = {
      clientRtpPort,
      clientRtcpPort: clientRtcpPort ?? clientRtpPort + 1,
      serverRtpPort,
      serverRtcpPort
    };

    this.audioOutChannel = new RtpAudioChannel(
      serverRtpPort,
      this.clientAddress,
      clientRtpPort,
      { sendEnabled: true, onRtpPacket: (packet) => this.talkbackMonitor.handleRtpPacket(packet) }
    );
    await this.audioOutChannel.bind();

    return this.audioOutPorts;
  }

  async setupAudioSendTcp(rtpChannel: number, rtcpChannel: number): Promise<{ rtpChannel: number; rtcpChannel: number }> {
    // Audio out over TCP interleaved (RTP on the RTSP socket).
    if (this.audioOutInterleaved) {
      return this.audioOutInterleaved;
    }
    if (!this.interleavedSocket) {
      throw new Error("RTSP socket not available for interleaved audio");
    }
    this.audioOutInterleaved = { rtpChannel, rtcpChannel };
    this.audioOutTcp = new RtpAudioInterleavedSender(this.interleavedSocket, rtpChannel);
    return this.audioOutInterleaved;
  }

  async setupBackchannel(clientRtpPort: number, clientRtcpPort?: number): Promise<TransportPorts> {
    // Backchannel (talkback) over UDP: client sends RTP to serverRtpPort.
    if (this.backchannelPorts) {
      return this.backchannelPorts;
    }

    const serverRtpPort = await getEvenUdpPort();
    const serverRtcpPort = serverRtpPort + 1;

    this.backchannelPorts = {
      clientRtpPort,
      clientRtcpPort: clientRtcpPort ?? clientRtpPort + 1,
      serverRtpPort,
      serverRtcpPort
    };

    this.backchannelChannel = new RtpAudioChannel(
      serverRtpPort,
      this.clientAddress,
      clientRtpPort,
      { sendEnabled: false, onRtpPacket: (packet) => this.talkbackMonitor.handleRtpPacket(packet) }
    );
    await this.backchannelChannel.bind();
    this.talkbackMonitor.start();

    return this.backchannelPorts;
  }

  async setupBackchannelTcp(rtpChannel: number, rtcpChannel: number): Promise<{ rtpChannel: number; rtcpChannel: number }> {
    // Backchannel over TCP interleaved: RTP arrives on the RTSP socket.
    if (this.backchannelInterleaved) {
      return this.backchannelInterleaved;
    }
    this.backchannelInterleaved = { rtpChannel, rtcpChannel };
    this.talkbackMonitor.start();
    return this.backchannelInterleaved;
  }

  start(): void {
    process.stdout.write(
      `[rtsp][info] session=${this.id} start video=${Boolean(this.videoPorts)} audioOut=${Boolean(this.audioOutPorts)} backchannel=${Boolean(this.backchannelPorts)}\n`
    );
    if (this.videoInterleaved && this.videoPorts) {
      // For TCP interleaved, ffmpeg sends to localhost and we forward into the TCP socket.
      this.ffmpeg.start({
        clientAddress: "127.0.0.1",
        clientVideoPort: this.videoPorts.serverRtpPort
      });
    } else if (this.videoPorts) {
      this.ffmpeg.start({
        clientAddress: this.clientAddress,
        clientVideoPort: this.videoPorts.clientRtpPort,
        serverVideoPort: this.videoPorts.serverRtpPort
      });
    }

    this.audioOutChannel?.start();
    this.audioOutTcp?.start();
    this.backchannelChannel?.start();
  }

  stop(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    process.stdout.write(`[rtsp][info] session=${this.id} stop\n`);
    this.ffmpeg.stop();
    this.audioOutChannel?.stop();
    this.backchannelChannel?.stop();
    this.audioOutTcp?.stop();
    this.videoForwarder?.stop();
    this.talkbackMonitor.stop();
  }

  getAudioStats(): { packetsReceived: number; bytesReceived: number } | undefined {
    if (this.backchannelTcpStats.packetsReceived > 0) {
      return { ...this.backchannelTcpStats };
    }
    return this.backchannelChannel?.getStats();
  }

  handleInterleaved(channel: number, payload: Buffer): void {
    // Only backchannel/audio RTP is processed here; video is forwarded by RtpUdpForwarder.
    if (!this.isBackchannelChannel(channel)) {
      return;
    }

    if (!isRtpPacket(payload)) {
      this.logBackchannelDebug(channel, payload, "rtcp/unknown");
      return;
    }

    this.backchannelTcpStats.packetsReceived += 1;
    this.backchannelTcpStats.bytesReceived += payload.length;
    this.logBackchannelDebug(channel, payload, `rtp pt=${payload[1] & 0x7f}`);
    this.talkbackMonitor.handleRtpPacket(payload);
  }

  private isBackchannelChannel(channel: number): boolean {
    const matchesBackchannel = this.backchannelInterleaved
      ? this.backchannelInterleaved.rtpChannel === channel ||
        this.backchannelInterleaved.rtcpChannel === channel
      : false;

    const matchesAudioOut = this.audioOutInterleaved
      ? this.audioOutInterleaved.rtpChannel === channel ||
        this.audioOutInterleaved.rtcpChannel === channel
      : false;

    return matchesBackchannel || matchesAudioOut;
  }

  private logBackchannelDebug(channel: number, payload: Buffer, label: string): void {
    if (this.backchannelDebugCount >= 5) {
      return;
    }
    this.backchannelDebugCount += 1;
    const firstByte = payload.length > 0 ? payload[0] : 0;
    process.stdout.write(
      `[rtsp][info] backchannel packet channel=${channel} len=${payload.length} first=${formatHex(firstByte)} ${label}\n`
    );
  }
}

function isRtpPacket(packet: Buffer): boolean {
  if (packet.length < 12) {
    return false;
  }
  const version = packet[0] >> 6;
  if (version !== 2) {
    return false;
  }
  const payloadType = packet[1];
  if (payloadType >= 200) {
    return false;
  }
  return true;
}

function formatHex(value: number): string {
  return `0x${value.toString(16).padStart(2, "0")}`;
}
