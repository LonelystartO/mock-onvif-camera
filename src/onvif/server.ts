import http from "node:http";
import { CONFIG, onvifDeviceServiceUrl, onvifMediaServiceUrl, rtspUrl } from "../config.js";
import { getSoapAction, soapEnvelope } from "./soap.js";

// Minimal ONVIF Device + Media services (SOAP over HTTP).
export class OnvifServer {
  private server?: http.Server;

  start(): void {
    // Minimal ONVIF SOAP endpoint: Device + Media services over HTTP POST.
    this.server = http.createServer((req, res) => {
      if (req.method !== "POST") {
        if (CONFIG.logVerbose) {
          process.stdout.write(`[onvif][rx] ${req.method} ${req.url ?? ""} -> 404\n`);
        }
        res.statusCode = 404;
        res.end();
        return;
      }

      let body = "";
      req.on("data", (chunk) => {
        body += chunk.toString();
      });
      req.on("end", () => {
        const headers = normalizeHeaders(req.headers);
        const action = getSoapAction(headers, body);
        const path = req.url ?? "";
        const clientTag = `${req.socket.remoteAddress ?? "?"}:${req.socket.remotePort ?? "?"}`;

        if (CONFIG.logVerbose) {
          process.stdout.write(
            `[onvif][rx][${clientTag}] SOAP action=${action ?? "unknown"} path=${path}\n`
          );
        }

        // Dispatch based on SOAP action + endpoint path.
        const response = handleSoapRequest(path, action);
        if (!response) {
          process.stderr.write(
            `[onvif][tx][${clientTag}] no handler for action=${action ?? "unknown"} path=${path}\n`
          );
          res.statusCode = 500;
          res.end();
          return;
        }

        res.statusCode = 200;
        res.setHeader("Content-Type", "application/soap+xml; charset=utf-8");
        res.end(response);

        if (CONFIG.logVerbose) {
          process.stdout.write(
            `[onvif][tx][${clientTag}] 200 OK action=${action ?? "unknown"}\n`
          );
        }
      });
    });

    this.server.listen(CONFIG.onvifPort, CONFIG.host, () => {
      process.stdout.write(`[onvif] listening on ${CONFIG.host}:${CONFIG.onvifPort}\n`);
    });
  }
}

function handleSoapRequest(path: string, action: string | null): string | null {
  const deviceService = path.includes("/onvif/device_service");
  const mediaService = path.includes("/onvif/media_service");

  if (deviceService) {
    return handleDeviceService(action);
  }

  if (mediaService) {
    return handleMediaService(action);
  }

  return null;
}

function handleDeviceService(action: string | null): string {
  switch (action) {
    case "GetCapabilities":
      return soapEnvelope(getCapabilitiesResponse());
    case "GetServices":
      return soapEnvelope(getServicesResponse());
    case "GetDeviceInformation":
      return soapEnvelope(getDeviceInformationResponse());
    case "GetSystemDateAndTime":
      return soapEnvelope(getSystemDateAndTimeResponse());
    case "GetServiceCapabilities":
      return soapEnvelope(getDeviceServiceCapabilitiesResponse());
    default:
      return soapEnvelope(getDeviceInformationResponse());
  }
}

function handleMediaService(action: string | null): string {
  switch (action) {
    case "GetProfiles":
      return soapEnvelope(getProfilesResponse());
    case "GetServiceCapabilities":
      return soapEnvelope(getMediaServiceCapabilitiesResponse());
    case "GetStreamUri":
      return soapEnvelope(getStreamUriResponse());
    case "GetVideoSources":
      return soapEnvelope(getVideoSourcesResponse());
    case "GetAudioSources":
      return soapEnvelope(getAudioSourcesResponse());
    case "GetVideoEncoderConfigurations":
      return soapEnvelope(getVideoEncoderConfigurationsResponse());
    case "GetAudioEncoderConfigurations":
      return soapEnvelope(getAudioEncoderConfigurationsResponse());
    default:
      return soapEnvelope(getProfilesResponse());
  }
}

function getCapabilitiesResponse(): string {
  return `    <tds:GetCapabilitiesResponse>
      <tds:Capabilities>
        <tt:Device>
          <tt:XAddr>${onvifDeviceServiceUrl()}</tt:XAddr>
        </tt:Device>
        <tt:Media>
          <tt:XAddr>${onvifMediaServiceUrl()}</tt:XAddr>
          <tt:StreamingCapabilities>
            <tt:RTPMulticast>false</tt:RTPMulticast>
            <tt:RTP_TCP>false</tt:RTP_TCP>
            <tt:RTP_RTSP_TCP>false</tt:RTP_RTSP_TCP>
            <tt:RTSPWebSocket>false</tt:RTSPWebSocket>
            <!-- Two-way audio flag drives HA/go2rtc behavior. -->
            <tt:TwoWayAudio>true</tt:TwoWayAudio>
          </tt:StreamingCapabilities>
        </tt:Media>
      </tds:Capabilities>
    </tds:GetCapabilitiesResponse>`;
}

function getServicesResponse(): string {
  return `    <tds:GetServicesResponse>
      <tds:Service>
        <tds:Namespace>http://www.onvif.org/ver10/device/wsdl</tds:Namespace>
        <tds:XAddr>${onvifDeviceServiceUrl()}</tds:XAddr>
        <tds:Version>
          <tt:Major>2</tt:Major>
          <tt:Minor>6</tt:Minor>
        </tds:Version>
      </tds:Service>
      <tds:Service>
        <tds:Namespace>http://www.onvif.org/ver10/media/wsdl</tds:Namespace>
        <tds:XAddr>${onvifMediaServiceUrl()}</tds:XAddr>
        <tds:Version>
          <tt:Major>2</tt:Major>
          <tt:Minor>6</tt:Minor>
        </tds:Version>
      </tds:Service>
    </tds:GetServicesResponse>`;
}

function getDeviceInformationResponse(): string {
  return `    <tds:GetDeviceInformationResponse>
      <tds:Manufacturer>MockCam</tds:Manufacturer>
      <tds:Model>Reolink-Style</tds:Model>
      <tds:FirmwareVersion>0.1.0</tds:FirmwareVersion>
      <tds:SerialNumber>MOCK-0001</tds:SerialNumber>
      <tds:HardwareId>MOCK-HW</tds:HardwareId>
    </tds:GetDeviceInformationResponse>`;
}

function getSystemDateAndTimeResponse(): string {
  const now = new Date();
  const date = now.toISOString().split("T")[0] ?? "1970-01-01";
  const time = now.toISOString().split("T")[1]?.replace("Z", "") ?? "00:00:00";
  const [year, month, day] = date.split("-");
  const [hour, minute, second] = time.split(":");

  return `    <tds:GetSystemDateAndTimeResponse>
      <tds:SystemDateAndTime>
        <tt:DateTimeType>NTP</tt:DateTimeType>
        <tt:DaylightSavings>false</tt:DaylightSavings>
        <tt:UTCDateTime>
          <tt:Time>
            <tt:Hour>${hour}</tt:Hour>
            <tt:Minute>${minute}</tt:Minute>
            <tt:Second>${second?.split(".")[0] ?? "00"}</tt:Second>
          </tt:Time>
          <tt:Date>
            <tt:Year>${year}</tt:Year>
            <tt:Month>${month}</tt:Month>
            <tt:Day>${day}</tt:Day>
          </tt:Date>
        </tt:UTCDateTime>
      </tds:SystemDateAndTime>
    </tds:GetSystemDateAndTimeResponse>`;
}

function getDeviceServiceCapabilitiesResponse(): string {
  return `    <tds:GetServiceCapabilitiesResponse>
      <tds:Capabilities />
    </tds:GetServiceCapabilitiesResponse>`;
}

function getProfilesResponse(): string {
  return `    <trt:GetProfilesResponse>
      <trt:Profiles token="profile_1" fixed="true">
        <tt:Name>MainStream</tt:Name>
        <tt:VideoSourceConfiguration token="video_source_cfg">
          <tt:Name>VideoSource</tt:Name>
          <tt:SourceToken>video_source_1</tt:SourceToken>
          <tt:Bounds width="${CONFIG.video.width}" height="${CONFIG.video.height}" x="0" y="0" />
        </tt:VideoSourceConfiguration>
        <tt:VideoEncoderConfiguration token="video_enc_cfg">
          <tt:Name>H264</tt:Name>
          <tt:Encoding>H264</tt:Encoding>
          <tt:Resolution>
            <tt:Width>${CONFIG.video.width}</tt:Width>
            <tt:Height>${CONFIG.video.height}</tt:Height>
          </tt:Resolution>
          <tt:Quality>5</tt:Quality>
          <tt:RateControl>
            <tt:FrameRateLimit>${CONFIG.video.fps}</tt:FrameRateLimit>
            <tt:BitrateLimit>2048</tt:BitrateLimit>
          </tt:RateControl>
          <tt:H264>
            <tt:GovLength>${CONFIG.video.fps * 2}</tt:GovLength>
            <tt:H264Profile>Baseline</tt:H264Profile>
          </tt:H264>
        </tt:VideoEncoderConfiguration>
        <tt:AudioSourceConfiguration token="audio_source_cfg">
          <tt:Name>AudioSource</tt:Name>
          <tt:SourceToken>audio_source_1</tt:SourceToken>
        </tt:AudioSourceConfiguration>
        <tt:AudioEncoderConfiguration token="audio_enc_cfg">
          <tt:Name>PCMA</tt:Name>
          <tt:Encoding>PCMA</tt:Encoding>
          <tt:SampleRate>8000</tt:SampleRate>
          <tt:Bitrate>64</tt:Bitrate>
        </tt:AudioEncoderConfiguration>
      </trt:Profiles>
    </trt:GetProfilesResponse>`;
}

function getMediaServiceCapabilitiesResponse(): string {
  return `    <trt:GetServiceCapabilitiesResponse>
      <trt:Capabilities>
        <tt:ProfileCapabilities>
          <tt:MaximumNumberOfProfiles>1</tt:MaximumNumberOfProfiles>
        </tt:ProfileCapabilities>
        <tt:StreamingCapabilities>
          <tt:RTPMulticast>false</tt:RTPMulticast>
          <tt:RTP_TCP>false</tt:RTP_TCP>
          <tt:RTP_RTSP_TCP>false</tt:RTP_RTSP_TCP>
          <tt:RTSPWebSocket>false</tt:RTSPWebSocket>
        </tt:StreamingCapabilities>
      </trt:Capabilities>
    </trt:GetServiceCapabilitiesResponse>`;
}

function getVideoSourcesResponse(): string {
  return `    <trt:GetVideoSourcesResponse>
      <trt:VideoSources token="video_source_1">
        <tt:Framerate>${CONFIG.video.fps}</tt:Framerate>
        <tt:Resolution>
          <tt:Width>${CONFIG.video.width}</tt:Width>
          <tt:Height>${CONFIG.video.height}</tt:Height>
        </tt:Resolution>
      </trt:VideoSources>
    </trt:GetVideoSourcesResponse>`;
}

function getAudioSourcesResponse(): string {
  return `    <trt:GetAudioSourcesResponse>
      <trt:AudioSources token="audio_source_1">
        <tt:Channels>1</tt:Channels>
      </trt:AudioSources>
    </trt:GetAudioSourcesResponse>`;
}

function getStreamUriResponse(): string {
  return `    <trt:GetStreamUriResponse>
      <trt:MediaUri>
        <tt:Uri>${rtspUrl()}</tt:Uri>
        <tt:InvalidAfterConnect>false</tt:InvalidAfterConnect>
        <tt:InvalidAfterReboot>false</tt:InvalidAfterReboot>
        <tt:Timeout>PT60S</tt:Timeout>
      </trt:MediaUri>
    </trt:GetStreamUriResponse>`;
}

function getVideoEncoderConfigurationsResponse(): string {
  return `    <trt:GetVideoEncoderConfigurationsResponse>
      <trt:Configurations token="video_enc_cfg">
        <tt:Name>H264</tt:Name>
        <tt:Encoding>H264</tt:Encoding>
        <tt:Resolution>
          <tt:Width>${CONFIG.video.width}</tt:Width>
          <tt:Height>${CONFIG.video.height}</tt:Height>
        </tt:Resolution>
        <tt:Quality>5</tt:Quality>
        <tt:RateControl>
          <tt:FrameRateLimit>${CONFIG.video.fps}</tt:FrameRateLimit>
          <tt:BitrateLimit>2048</tt:BitrateLimit>
        </tt:RateControl>
        <tt:H264>
          <tt:GovLength>${CONFIG.video.fps * 2}</tt:GovLength>
          <tt:H264Profile>Baseline</tt:H264Profile>
        </tt:H264>
      </trt:Configurations>
    </trt:GetVideoEncoderConfigurationsResponse>`;
}

function getAudioEncoderConfigurationsResponse(): string {
  return `    <trt:GetAudioEncoderConfigurationsResponse>
      <trt:Configurations token="audio_enc_cfg">
        <tt:Name>PCMA</tt:Name>
        <tt:Encoding>PCMA</tt:Encoding>
        <tt:SampleRate>8000</tt:SampleRate>
        <tt:Bitrate>64</tt:Bitrate>
      </trt:Configurations>
    </trt:GetAudioEncoderConfigurationsResponse>`;
}

function normalizeHeaders(headers: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (!value) {
      continue;
    }
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(",") : value;
  }
  return out;
}
