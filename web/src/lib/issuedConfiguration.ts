/** A client configuration the router hands out exactly once. It lives in memory on the WireGuard page until dismissal or navigation. */
export type IssuedConfiguration = { peerId: string; publicKey?: string; revision: number; name: string; config: string; qr?: string };

export async function readIssued(response: Response, revision: number): Promise<IssuedConfiguration> {
  const body = await response.json().catch(() => null);
  if (!body?.peer?.id || typeof body.peer.name !== "string" || typeof body.client_config !== "string" || !body.client_config.trim()) {
    throw new Error("The router did not return a usable configuration. Check the device list before trying again.");
  }
  return { peerId: body.peer.id, publicKey: body.peer.public_key, revision, name: body.peer.name, config: body.client_config, qr: body.qr_code_data };
}

export function downloadIssued({ name, config }: IssuedConfiguration) {
  const url = URL.createObjectURL(new Blob([config], { type: "text/plain" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${name.replace(/[^a-zA-Z0-9]/g, "_")}.conf`;
  anchor.click();
  URL.revokeObjectURL(url);
}
