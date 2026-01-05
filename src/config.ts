// Centralized configuration (from .env) used by all servers.
export const CONFIG = {
  host: process.env.HOST ?? "0.0.0.0",
  // externalHost is what we advertise to clients (XAddr/SDP); it must be reachable.
  externalHost: process.env.EXTERNAL_HOST ?? "127.0.0.1",
  onvifPort: Number(process.env.ONVIF_PORT ?? 8000),
  logVerbose: (process.env.LOG_VERBOSE ?? "false").toLowerCase() === "true",
  discovery: {
    enabled: (process.env.DISCOVERY_ENABLED ?? "true").toLowerCase() !== "false",
    host: process.env.DISCOVERY_HOST ?? "0.0.0.0",
    port: Number(process.env.DISCOVERY_PORT ?? 3702),
    multicast: process.env.DISCOVERY_MULTICAST ?? "239.255.255.250"
  },
  rtspPort: Number(process.env.RTSP_PORT ?? 8554),
  rtspPath: process.env.RTSP_PATH ?? "/stream",
  video: {
    source: process.env.VIDEO_SOURCE ?? "testsrc",
    width: Number(process.env.VIDEO_WIDTH ?? 1280),
    height: Number(process.env.VIDEO_HEIGHT ?? 720),
    fps: Number(process.env.VIDEO_FPS ?? 25),
    bitrateKbps: Number(process.env.VIDEO_BITRATE_KBPS ?? 1200)
  }
};

export function rtspUrl(): string {
  return `rtsp://${CONFIG.externalHost}:${CONFIG.rtspPort}${CONFIG.rtspPath}`;
}

export function onvifDeviceServiceUrl(): string {
  return `http://${CONFIG.externalHost}:${CONFIG.onvifPort}/onvif/device_service`;
}

export function onvifMediaServiceUrl(): string {
  return `http://${CONFIG.externalHost}:${CONFIG.onvifPort}/onvif/media_service`;
}
