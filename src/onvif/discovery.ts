import dgram from "node:dgram";
import { randomUUID } from "node:crypto";
import { CONFIG, onvifDeviceServiceUrl } from "../config.js";

// WS-Discovery responder to let ONVIF tools find the device via UDP multicast.
const PROBE_ACTIONS = [
  "http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe",
  "http://schemas.xmlsoap.org/ws/2004/09/discovery/Probe",
  "http://docs.oasis-open.org/ws-dd/ns/discovery/2009/01/Probe"
];

export class OnvifDiscovery {
  private socket?: dgram.Socket;

  start(): void {
    if (!CONFIG.discovery.enabled) {
      return;
    }

    // WS-Discovery: listen on UDP 3702 multicast and reply to Probe.
    this.socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    this.socket.on("error", (err) => {
      process.stderr.write(`[wsd] socket error: ${String(err)}\n`);
    });

    this.socket.on("message", (msg, rinfo) => {
      const text = msg.toString("utf8");
      if (!isProbe(text)) {
        return;
      }

      const relatesTo = extractTag(text, "MessageID") ?? "";
      const response = buildProbeMatches(relatesTo);
      process.stdout.write(`[wsd] probe from ${rinfo.address}:${rinfo.port}\n`);
      this.socket?.send(response, rinfo.port, rinfo.address);
      if (CONFIG.logVerbose) {
        process.stdout.write(`[wsd] reply XAddr=${onvifDeviceServiceUrl()}\n`);
      }
    });

    this.socket.bind(CONFIG.discovery.port, CONFIG.discovery.host, () => {
      try {
        this.socket?.addMembership(CONFIG.discovery.multicast);
      } catch (err) {
        process.stderr.write(`[wsd] multicast join failed: ${String(err)}\n`);
      }
      this.socket?.setMulticastTTL(1);
      this.socket?.setMulticastLoopback(true);
      process.stdout.write(
        `[wsd] listening on ${CONFIG.discovery.host}:${CONFIG.discovery.port} (${CONFIG.discovery.multicast})\n`
      );
    });
  }
}

function isProbe(text: string): boolean {
  for (const action of PROBE_ACTIONS) {
    if (text.includes(action)) {
      return true;
    }
  }
  return /<[^>]*Probe\b/.test(text);
}

function extractTag(text: string, tag: string): string | null {
  const regex = new RegExp(`<[^>]*${tag}[^>]*>([^<]+)</[^>]*${tag}>`, "i");
  const match = text.match(regex);
  return match ? match[1].trim() : null;
}

function buildProbeMatches(relatesTo: string): Buffer {
  const messageId = `uuid:${randomUUID()}`;
  const endpointId = `urn:uuid:${randomUUID()}`;
  const xaddr = onvifDeviceServiceUrl();

  const xml = [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<s:Envelope",
    "  xmlns:s=\"http://www.w3.org/2003/05/soap-envelope\"",
    "  xmlns:a=\"http://schemas.xmlsoap.org/ws/2004/08/addressing\"",
    "  xmlns:d=\"http://schemas.xmlsoap.org/ws/2005/04/discovery\"",
    "  xmlns:dn=\"http://www.onvif.org/ver10/network/wsdl\"",
    ">",
    "  <s:Header>",
    "    <a:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/ProbeMatches</a:Action>",
    `    <a:MessageID>${messageId}</a:MessageID>`,
    `    <a:RelatesTo>${relatesTo}</a:RelatesTo>`,
    "    <a:To>http://schemas.xmlsoap.org/ws/2004/08/addressing/role/anonymous</a:To>",
    "    <d:AppSequence InstanceId=\"1\" MessageNumber=\"1\" />",
    "  </s:Header>",
    "  <s:Body>",
    "    <d:ProbeMatches>",
    "      <d:ProbeMatch>",
    "        <a:EndpointReference>",
    `          <a:Address>${endpointId}</a:Address>`,
    "        </a:EndpointReference>",
    "        <d:Types>dn:NetworkVideoTransmitter</d:Types>",
    "        <d:Scopes>onvif://www.onvif.org/Profile/Streaming</d:Scopes>",
    `        <d:XAddrs>${xaddr}</d:XAddrs>`,
    "        <d:MetadataVersion>1</d:MetadataVersion>",
    "      </d:ProbeMatch>",
    "    </d:ProbeMatches>",
    "  </s:Body>",
    "</s:Envelope>",
    ""
  ].join("\r\n");

  return Buffer.from(xml, "utf8");
}
