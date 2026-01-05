import { CONFIG } from "../config.js";

// SDP describes available tracks so RTSP clients can SETUP each one.
export function buildSdp(sessionName = "MockONVIF"): string {
  const host = CONFIG.externalHost;

  return [
    "v=0",
    `o=- 0 0 IN IP4 ${host}`,
    `s=${sessionName}`,
    "t=0 0",
    "a=control:*",
    // Track 0: H264 video.
    "m=video 0 RTP/AVP 96",
    "c=IN IP4 0.0.0.0",
    "a=rtpmap:96 H264/90000",
    "a=control:trackID=0",
    // Track 1: camera audio out (PCMA).
    "m=audio 0 RTP/AVP 8",
    "c=IN IP4 0.0.0.0",
    "a=rtpmap:8 PCMA/8000/1",
    "a=sendonly",
    "a=control:trackID=1",
    // Backchannel (talkback): client sends RTP to the server on this track.
    "m=audio 0 RTP/AVP 8",
    "c=IN IP4 0.0.0.0",
    "a=rtpmap:8 PCMA/8000/1",
    "a=recvonly",
    "a=control:trackID=2",
    ""
  ].join("\r\n");
}
