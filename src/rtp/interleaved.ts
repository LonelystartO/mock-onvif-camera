import net from "node:net";

// Helper to wrap RTP as RTSP interleaved ($) frames.
export function writeInterleaved(
  socket: net.Socket,
  channel: number,
  payload: Buffer
): void {
  if (!socket.writable) {
    return;
  }
  // RTSP interleaved framing: '$' + channel + length + RTP payload.
  const header = Buffer.alloc(4);
  header[0] = 0x24;
  header[1] = channel & 0xff;
  header.writeUInt16BE(payload.length, 2);
  socket.write(Buffer.concat([header, payload]));
}
