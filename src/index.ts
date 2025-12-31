import "dotenv/config";
import { OnvifServer } from "./onvif/server.js";
import { OnvifDiscovery } from "./onvif/discovery.js";
import { RtspServer } from "./rtsp/server.js";

const onvif = new OnvifServer();
const discovery = new OnvifDiscovery();
const rtsp = new RtspServer();

onvif.start();
discovery.start();
rtsp.start();

process.on("SIGINT", () => {
  process.stdout.write("\n[main] shutting down\n");
  process.exit(0);
});
