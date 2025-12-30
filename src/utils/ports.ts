import dgram from "node:dgram";

export async function getEvenUdpPort(): Promise<number> {
  while (true) {
    const port = await getEphemeralUdpPort();
    if (port % 2 === 0) {
      return port;
    }
  }
}

function getEphemeralUdpPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    socket.once("error", (err) => {
      socket.close();
      reject(err);
    });
    socket.bind(0, () => {
      const address = socket.address();
      const port = typeof address === "string" ? 0 : address.port;
      socket.close();
      resolve(port);
    });
  });
}
