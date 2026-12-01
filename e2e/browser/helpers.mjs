// Shared helpers for browser E2E scenarios: API client and Mailpit access.
export function createApi(baseUrl) {
  return {
    async login(email, password) {
      const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) throw new Error(`login failed: ${res.status}`);
      const cookie = res.headers.get('set-cookie').split(';')[0];
      const body = await res.json();
      return { cookie, csrf: body.csrfToken, user: body.user };
    },
    async call(auth, method, path, body) {
      const headers = { cookie: auth.cookie, 'x-csrf-token': auth.csrf };
      if (body !== undefined) headers['content-type'] = 'application/json';
      const res = await fetch(`${baseUrl}/api/v1${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status} ${text.slice(0, 200)}`);
      return text ? JSON.parse(text) : null;
    },
  };
}

export async function waitMailpitMessage(mailpitUrl, toEmail, timeoutMs = 90000) {
  const startedAt = Date.now();
  for (;;) {
    const res = await fetch(`${mailpitUrl}/api/v1/messages?limit=20`);
    const data = await res.json();
    const message = (data.messages ?? []).find((item) =>
      (item.To ?? []).some((to) => to.Address === toEmail),
    );
    if (message) {
      const full = await fetch(`${mailpitUrl}/api/v1/message/${message.ID}`);
      return await full.json();
    }
    if (Date.now() - startedAt > timeoutMs) throw new Error(`no mailpit message for ${toEmail}`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

// Invitation/reset emails send quoted-printable bodies; the token can be split by soft line breaks.
export function extractToken(messageBody) {
  const decoded = messageBody
    .replace(/=\r?\n/g, '')
    .replace(/=3D/g, '=')
    .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
  const match = decoded.match(/token=([A-Za-z0-9_-]{32,128})/);
  return match?.[1] ?? null;
}

export async function writeTestPng(filePath) {
  const { default: zlib } = await import('node:zlib');
  const { default: fs } = await import('node:fs');
  const sig = Buffer.from('89504e470d0a1a0a', 'hex');
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crcTable = [];
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
    let crc = 0xffffffff;
    for (const byte of body) crc = (crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0;
    crc = (crc ^ 0xffffffff) >>> 0;
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc);
    return Buffer.concat([len, body, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.from([0, 0, 0, 0]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
}
