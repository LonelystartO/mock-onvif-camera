# Mock ONVIF 双向语音摄像头

这是一个 Node.js + TypeScript 的模拟摄像头项目，提供最小可用的 ONVIF Device/Media 服务，以及自建 RTSP Server（H264 视频 + PCMA 音频，并支持回传 RTP）。

## 快速开始

```bash
npm install
npm run dev
```

配置从 `.env` 读取（会自动加载）。请根据你的主机修改 `.env`。

macOS 示例 `.env`：
```
HOST=0.0.0.0
EXTERNAL_HOST=192.168.50.74
ONVIF_PORT=8000
DISCOVERY_ENABLED=true
DISCOVERY_HOST=0.0.0.0
DISCOVERY_PORT=3702
DISCOVERY_MULTICAST=239.255.255.250
RTSP_PORT=8554
RTSP_PATH=/stream
VIDEO_SOURCE=testsrc
VIDEO_WIDTH=640
VIDEO_HEIGHT=360
VIDEO_FPS=15
VIDEO_BITRATE_KBPS=600
TALKBACK_PLAYBACK=false
```

环境变量说明：
- `HOST`（默认 `0.0.0.0`）：监听地址
- `EXTERNAL_HOST`（默认 `127.0.0.1`）：用于 ONVIF/RTSP 返回的可达 IP
- `ONVIF_PORT`（默认 `8000`）
- `DISCOVERY_ENABLED`（默认 `true`）
- `DISCOVERY_HOST`（默认 `0.0.0.0`）
- `DISCOVERY_PORT`（默认 `3702`）
- `DISCOVERY_MULTICAST`（默认 `239.255.255.250`）
- `RTSP_PORT`（默认 `8554`）
- `RTSP_PATH`（默认 `/stream`）
- `VIDEO_SOURCE`（默认 `testsrc`）
  - `testsrc`（lavfi）
  - `v4l2:/dev/video0`（Linux）
  - `avfoundation:0`（macOS，查看设备列表：`ffmpeg -f avfoundation -list_devices true -i ""`）
- `VIDEO_WIDTH`、`VIDEO_HEIGHT`、`VIDEO_FPS`、`VIDEO_BITRATE_KBPS`
- `TALKBACK_PLAYBACK`（默认 `false`）：开启后会把对讲回传音频在本机扬声器播放（需 `ffplay`）
- `TALKBACK_LOG_STDERR`（默认 `false`）：打印 `ffplay` 的 stderr，方便排查播放失败原因
- `TALKBACK_DUMP_PATH`（默认空）：写入原始 PCMA 数据（.alaw），用于离线回放

RTSP 地址：`rtsp://EXTERNAL_HOST:RTSP_PORT/stream`

ONVIF 接口：
- Device: `http://EXTERNAL_HOST:ONVIF_PORT/onvif/device_service`
- Media: `http://EXTERNAL_HOST:ONVIF_PORT/onvif/media_service`

注意事项：
- 支持 RTSP over TCP interleaved 与 UDP。VLC 如需强制 UDP，可关闭 “RTP over RTSP (TCP)”。
- 如果在 go2rtc 中显式指定 UDP，可使用查询参数：`rtsp://<ip>:8554/stream?transport=udp`。
- 如果想在 Frigate/HA 中显示双向对讲，需要 go2rtc 开启回传：`rtsp://<ip>:8554/stream?backchannel=1`。如需同时指定 UDP，可写成 `rtsp://<ip>:8554/stream?transport=udp&backchannel=1`。
- SDP 中有两条音频轨道：`trackID=1`（sendonly）和 `trackID=2`（recvonly backchannel）。
- 如果画面是黑的并且 `ffmpeg` 报 `Error opening input file 0:none`，请设为 `VIDEO_SOURCE=testsrc` 或检查 `avfoundation` 权限。
- 对于 `avfoundation`，请确保 `VIDEO_WIDTH`、`VIDEO_HEIGHT`、`VIDEO_FPS` 是设备支持的组合。如果出现 `Selected framerate ... is not supported`，从设备列表中选一个支持的帧率（例如 `VIDEO_FPS=30`）。
- 如果播放卡顿，可以降低分辨率/帧率/码率（例如 `640x360@15fps`、`VIDEO_BITRATE_KBPS=600`），优先保证对讲通畅。
- 如需本机听到对讲音频，把 `.env` 里的 `TALKBACK_PLAYBACK=true`，服务会用 `ffplay` 播放回传音频。
- 如果出现 `[talkback] ffplay exited code=1`，请设置 `TALKBACK_LOG_STDERR=true` 查看具体错误。
- 可选：设置 `TALKBACK_DUMP_PATH=./talkback.alaw`，再用 `ffplay -f alaw -ar 8000 talkback.alaw` 验证音频内容。
- WS-Discovery 使用 UDP 3702 组播；如果 discover 工具找不到设备，请确认防火墙允许 UDP 入站。
- Discovery 返回的 `XAddrs` 使用 `EXTERNAL_HOST`，请设置为客户端可达的地址。
- Frigate/FFmpeg 接入时可选 UDP（例如 `input_args: preset-rtsp-udp`），TCP interleaved 也已支持。

## 测试

1) 启动服务：
```
npm run dev
```

2) RTSP 播放测试（UDP）：
```
ffplay -rtsp_transport udp rtsp://127.0.0.1:8554/stream
```
VLC 里请关闭 “RTP over RTSP (TCP)”。

3) 检查 RTSP 日志：
应看到 `[rtsp][rx] OPTIONS/DESCRIBE/SETUP/PLAY` 以及 `[rtsp][tx] SDP`。

4) 对讲回传测试（可选）：
在日志中找到音频 **backchannel**（`trackID=2`）的 `server_port`，然后执行：
```
ffmpeg -re -f lavfi -i sine=frequency=1000:sample_rate=8000 -ac 1 -c:a pcm_alaw -f rtp rtp://127.0.0.1:PORT
```
服务端应输出 `talkback packets=...`。

5) ONVIF 验证（SOAP over HTTP）：
```
curl -s -X POST http://127.0.0.1:8000/onvif/device_service \
  -H 'Content-Type: application/soap+xml; charset=utf-8' \
  -d '<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:tds="http://www.onvif.org/ver10/device/wsdl">
  <s:Body>
    <tds:GetCapabilities>
      <tds:Category>All</tds:Category>
    </tds:GetCapabilities>
  </s:Body>
</s:Envelope>'
```
响应中应包含 `<tt:TwoWayAudio>true</tt:TwoWayAudio>`。

```
curl -s -X POST http://127.0.0.1:8000/onvif/media_service \
  -H 'Content-Type: application/soap+xml; charset=utf-8' \
  -d '<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:trt="http://www.onvif.org/ver10/media/wsdl">
  <s:Body>
    <trt:GetProfiles />
  </s:Body>
</s:Envelope>'
```
响应中应包含 PCMA 和 `SampleRate` 8000。

```
curl -s -X POST http://127.0.0.1:8000/onvif/media_service \
  -H 'Content-Type: application/soap+xml; charset=utf-8' \
  -d '<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:trt="http://www.onvif.org/ver10/media/wsdl" xmlns:tt="http://www.onvif.org/ver10/schema">
  <s:Body>
    <trt:GetStreamUri>
      <trt:StreamSetup>
        <tt:Stream>RTP-Unicast</tt:Stream>
        <tt:Transport>
          <tt:Protocol>RTSP</tt:Protocol>
        </tt:Transport>
      </trt:StreamSetup>
      <trt:ProfileToken>profile_1</trt:ProfileToken>
    </trt:GetStreamUri>
  </s:Body>
</s:Envelope>'
```
响应中的 `Uri` 应为 `rtsp://EXTERNAL_HOST:RTSP_PORT/stream`。

6) WS-Discovery（可选）：
在局域网运行 discovery 工具，日志应出现：
`[wsd] probe from <client-ip>:<port>`。

7) ONVIF SDK 兼容性（GetVideoSources/GetAudioSources/GetServiceCapabilities）：
```
curl -s -X POST http://127.0.0.1:8000/onvif/media_service \
  -H 'Content-Type: application/soap+xml; charset=utf-8' \
  -d '<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:trt="http://www.onvif.org/ver10/media/wsdl">
  <s:Body>
    <trt:GetVideoSources />
  </s:Body>
</s:Envelope>'
```
响应中应包含 `VideoSources`，并包含 `Resolution` 与 `Framerate`。

```
curl -s -X POST http://127.0.0.1:8000/onvif/media_service \
  -H 'Content-Type: application/soap+xml; charset=utf-8' \
  -d '<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:trt="http://www.onvif.org/ver10/media/wsdl">
  <s:Body>
    <trt:GetAudioSources />
  </s:Body>
</s:Envelope>'
```
响应中应包含 `AudioSources` 与 `Channels`。

```
curl -s -X POST http://127.0.0.1:8000/onvif/media_service \
  -H 'Content-Type: application/soap+xml; charset=utf-8' \
  -d '<?xml version="1.0" encoding="UTF-8"?>
<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:trt="http://www.onvif.org/ver10/media/wsdl">
  <s:Body>
    <trt:GetServiceCapabilities />
  </s:Body>
</s:Envelope>'
```
响应中应包含 `Capabilities`。
