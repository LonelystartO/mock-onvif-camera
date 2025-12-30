export const CONFIG = {
  host: process.env.HOST ?? "0.0.0.0",
  externalHost: process.env.EXTERNAL_HOST ?? "127.0.0.1",
  onvifPort: Number(process.env.ONVIF_PORT ?? 8000),
  rtspPort: Number(process.env.RTSP_PORT ?? 8554),
  rtspPath: process.env.RTSP_PATH ?? "/stream",
  video: {
    source: process.env.VIDEO_SOURCE ?? "testsrc",
    width: Number(process.env.VIDEO_WIDTH ?? 1280),
    height: Number(process.env.VIDEO_HEIGHT ?? 720),
    fps: Number(process.env.VIDEO_FPS ?? 25)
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
