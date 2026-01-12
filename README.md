# Mock ONVIF 双向语音摄像头

这是一个 Node.js + TypeScript 的模拟摄像头项目，提供最小可用的 ONVIF Device/Media 服务，以及自建 RTSP Server（H264 视频 + PCMA 音频，并支持回传 RTP）。

## 快速开始

```bash
npm install
npm run dev
```

配置从 `.env` 读取（会自动加载）。可从 `.env.example` 复制一份再按需修改。

macOS 示例 `.env`：
```
HOST=0.0.0.0
EXTERNAL_HOST=192.168.1.100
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
- `LOG_VERBOSE`（默认 `false`）：输出更详细的协议日志（RTSP/ONVIF）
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

## 实现概览（给不熟 RTSP/FFmpeg 的同学）

- ONVIF（SOAP）：设备发现与能力声明。Frigate/go2rtc 会用它判断是否支持双向对讲。
- RTSP 控制通道：客户端先 `DESCRIBE` 拿到 SDP，再 `SETUP` 每个 track，然后 `PLAY`/`RECORD`。
- RTP 传输通道：真正的音视频包。视频由 `ffmpeg` 产生并通过 RTP 发送；回传音频由客户端通过 backchannel 轨道发给服务端。
- `ffmpeg` 在本项目里只负责“生成视频”，RTSP/SDP/回传音频都是 Node.js 自己处理。

## 代码导航（建议从这里看源码）

- `src/index.ts`：启动入口，依次启动 ONVIF、WS-Discovery、RTSP。
- `src/config.ts`：环境变量统一入口（`EXTERNAL_HOST` 很关键）。
- `src/onvif/server.ts`：ONVIF SOAP 服务（Device/Media），声明 TwoWayAudio。
- `src/onvif/discovery.ts`：WS-Discovery UDP 3702 Probe/ProbeMatches。
- `src/rtsp/server.ts`：RTSP 控制通道（OPTIONS/DESCRIBE/SETUP/PLAY/RECORD）。
- `src/rtsp/sdp.ts`：生成 SDP，定义 3 个 track（视频/下行音频/回传音频）。
- `src/rtsp/session.ts`：管理单个 RTSP 会话的端口、ffmpeg、回传统计。
- `src/ffmpeg/manager.ts`：启动 ffmpeg，把视频编码成 H264 并以 RTP 推出。
- `src/rtp/*`：RTP 发送/接收与 TCP interleaved 封装。

## 协议流程速览（便于看日志）

RTSP 是“有状态”的控制协议，基本流程如下：

1) `OPTIONS`：探测服务支持的指令。
2) `DESCRIBE`：获取 SDP，里面描述了音视频轨道（track）。
3) `SETUP`：为每个 track 建立传输通道（UDP 端口或 TCP interleaved 通道号）。
4) `PLAY`：开始推流（视频 + 服务器发送的音频）。
5) `RECORD`：可选，用于客户端回传音频（对讲）。
6) `TEARDOWN`：关闭会话。

本项目里 track 约定：
- `trackID=0`：视频（H264）
- `trackID=1`：摄像头下行音频（PCMA，sendonly）
- `trackID=2`：回传音频（PCMA，recvonly，backchannel）

看日志时，可以按以下关键词理解：
- `[rtsp][rx]`：客户端请求
- `[rtsp][tx]`：服务端响应
- `Transport: ...`：传输方式（UDP 或 TCP interleaved）
- `talkback packets=...`：收到回传音频的包统计
- `[ffmpeg]`：视频源推流进程（testsrc/摄像头 -> RTP）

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
