import { CONFIG } from "../config.js";

export function buildSdp(sessionName = "MockONVIF"): string {
  const host = CONFIG.externalHost;

  return [
    "v=0",
    `o=- 0 0 IN IP4 ${host}`,
    `s=${sessionName}`,
    "t=0 0",
    "a=control:*",
    "m=video 0 RTP/AVP 96",
    "c=IN IP4 0.0.0.0",
    "a=rtpmap:96 H264/90000",
    "a=control:trackID=0",
    "m=audio 0 RTP/AVP 8",
    "c=IN IP4 0.0.0.0",
    "a=rtpmap:8 PCMA/8000/1",
    "a=sendonly",
    "a=control:trackID=1",
    "m=audio 0 RTP/AVP 8",
    "c=IN IP4 0.0.0.0",
    "a=rtpmap:8 PCMA/8000/1",
    "a=recvonly",
    "a=control:trackID=2",
    ""
  ].join("\r\n");
}
