import "dotenv/config";
import { OnvifServer } from "./onvif/server.js";
import { RtspServer } from "./rtsp/server.js";

const onvif = new OnvifServer();
const rtsp = new RtspServer();

onvif.start();
rtsp.start();

process.on("SIGINT", () => {
  process.stdout.write("\n[main] shutting down\n");
  process.exit(0);
});
