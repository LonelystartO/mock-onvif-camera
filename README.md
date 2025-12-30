# Mock ONVIF Two-Way Audio Camera

Node.js + TypeScript mock camera that exposes minimal ONVIF Device/Media services and a custom RTSP server with H264 video + PCMA audio and backchannel RTP receive.

## Quick Start

```bash
npm install
npm run dev
```

Configuration is read from `.env` (loaded automatically). Edit `.env` to match your host.

Example `.env` (macOS):
```
HOST=0.0.0.0
EXTERNAL_HOST=192.168.50.74
ONVIF_PORT=8000
RTSP_PORT=8554
RTSP_PATH=/stream
VIDEO_SOURCE=testsrc
VIDEO_WIDTH=1280
VIDEO_HEIGHT=720
VIDEO_FPS=25
```

Environment variables:
- `HOST` (default `0.0.0.0`): bind address
- `EXTERNAL_HOST` (default `127.0.0.1`): IP used in ONVIF/RTSP URLs
- `ONVIF_PORT` (default `8000`)
- `RTSP_PORT` (default `8554`)
- `RTSP_PATH` (default `/stream`)
- `VIDEO_SOURCE` (default `testsrc`)
  - `testsrc` (lavfi)
  - `v4l2:/dev/video0` (Linux)
  - `avfoundation:0` (macOS). List devices with: `ffmpeg -f avfoundation -list_devices true -i ""`
- `VIDEO_WIDTH`, `VIDEO_HEIGHT`, `VIDEO_FPS`

RTSP URL: `rtsp://EXTERNAL_HOST:RTSP_PORT/stream`

ONVIF endpoints:
- Device: `http://EXTERNAL_HOST:ONVIF_PORT/onvif/device_service`
- Media: `http://EXTERNAL_HOST:ONVIF_PORT/onvif/media_service`

Notes:
- RTSP over TCP interleaved is not supported. In VLC, disable "RTP over RTSP (TCP)" to force UDP.
