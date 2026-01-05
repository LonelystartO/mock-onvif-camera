import "dotenv/config";
import { OnvifServer } from "./onvif/server.js";
import { OnvifDiscovery } from "./onvif/discovery.js";
import { RtspServer } from "./rtsp/server.js";

// Entry point: start minimal ONVIF (SOAP), WS-Discovery, then RTSP control/data services.
const onvif = new OnvifServer();
const discovery = new OnvifDiscovery();
const rtsp = new RtspServer();

// Boot order: ONVIF/WS-Discovery first, then RTSP.
onvif.start();
discovery.start();
rtsp.start();

process.on("SIGINT", () => {
  process.stdout.write("\n[main] shutting down\n");
  process.exit(0);
});
