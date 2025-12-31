const ACTION_REGEX = /<(?:[\w-]+:)?(GetCapabilities|GetServices|GetDeviceInformation|GetSystemDateAndTime|GetServiceCapabilities|GetProfiles|GetStreamUri|GetVideoSources|GetAudioSources|GetVideoEncoderConfigurations|GetAudioEncoderConfigurations)\b/;

export function getSoapAction(headers: Record<string, string>, body: string): string | null {
  const soapAction = headers["soapaction"]?.replace(/"/g, "").trim();
  if (soapAction) {
    const short = soapAction.split("/").pop();
    return short ?? soapAction;
  }

  const contentType = headers["content-type"] ?? "";
  const actionMatch = contentType.match(/action="([^"]+)"/i);
  if (actionMatch) {
    return actionMatch[1].split("/").pop() ?? actionMatch[1];
  }

  const bodyMatch = body.match(ACTION_REGEX);
  if (bodyMatch) {
    return bodyMatch[1];
  }

  return null;
}

export function soapEnvelope(body: string): string {
  return [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<s:Envelope",
    "  xmlns:s=\"http://www.w3.org/2003/05/soap-envelope\"",
    "  xmlns:tds=\"http://www.onvif.org/ver10/device/wsdl\"",
    "  xmlns:trt=\"http://www.onvif.org/ver10/media/wsdl\"",
    "  xmlns:tt=\"http://www.onvif.org/ver10/schema\"",
    ">",
    "  <s:Body>",
    body,
    "  </s:Body>",
    "</s:Envelope>",
    ""
  ].join("\n");
}
