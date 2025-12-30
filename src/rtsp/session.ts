import { FfmpegSession } from "../ffmpeg/manager.js";
import { RtpAudioChannel } from "../rtp/audio.js";
import { getEvenUdpPort } from "../utils/ports.js";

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
  private audioPorts?: TransportPorts;
  private audioChannel?: RtpAudioChannel;
  private ffmpeg = new FfmpegSession();

  constructor(id: string, clientAddress: string) {
    this.id = id;
    this.clientAddress = clientAddress;
  }

  async setupVideo(clientRtpPort: number, clientRtcpPort?: number): Promise<TransportPorts> {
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

  async setupAudio(clientRtpPort: number, clientRtcpPort?: number): Promise<TransportPorts> {
    if (this.audioPorts) {
      return this.audioPorts;
    }

    const serverRtpPort = await getEvenUdpPort();
    const serverRtcpPort = serverRtpPort + 1;

    this.audioPorts = {
      clientRtpPort,
      clientRtcpPort: clientRtcpPort ?? clientRtpPort + 1,
      serverRtpPort,
      serverRtcpPort
    };

    this.audioChannel = new RtpAudioChannel(
      serverRtpPort,
      this.clientAddress,
      clientRtpPort
    );
    await this.audioChannel.bind();

    return this.audioPorts;
  }

  start(): void {
    if (this.videoPorts) {
      this.ffmpeg.start({
        clientAddress: this.clientAddress,
        clientVideoPort: this.videoPorts.clientRtpPort,
        serverVideoPort: this.videoPorts.serverRtpPort
      });
    }

    if (this.audioChannel) {
      this.audioChannel.start();
    }
  }

  stop(): void {
    this.ffmpeg.stop();
    this.audioChannel?.stop();
  }

  getAudioStats(): { packetsReceived: number; bytesReceived: number } | undefined {
    return this.audioChannel?.getStats();
  }
}
