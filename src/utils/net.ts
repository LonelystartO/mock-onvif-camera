import net from "node:net";

export function normalizeAddress(address: string): string {
  if (net.isIPv4(address)) {
    return address;
  }
  if (address.startsWith("::ffff:")) {
    return address.replace("::ffff:", "");
  }
  if (address === "::1") {
    return "127.0.0.1";
  }
  return address;
}
