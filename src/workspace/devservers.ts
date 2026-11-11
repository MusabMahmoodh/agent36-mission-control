import * as http from 'http';

/** Local dev servers that answer on common ports (checked from the extension host, so it works in WSL / remote). */
const PORTS = [3000, 3001, 3002, 4000, 4200, 4321, 5000, 5173, 5174, 5500, 6006, 8000, 8001, 8080, 8081, 8443, 8888, 9000, 9090];

function probe(port: number): Promise<{ url: string; title?: string } | undefined> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 600 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => {
        body += c;
        if (body.length > 6000) res.destroy();
      });
      const done = () => resolve({ url: `http://localhost:${port}`, title: body.match(/<title[^>]*>([^<]{1,80})<\/title>/i)?.[1]?.trim() });
      res.on('end', done);
      res.on('close', done);
    });
    req.on('timeout', () => (req.destroy(), resolve(undefined)));
    req.on('error', () => resolve(undefined));
  });
}

export async function scanDevServers(): Promise<{ url: string; title?: string }[]> {
  const hits = await Promise.all(PORTS.map(probe));
  return hits.filter((x): x is { url: string; title?: string } => !!x);
}
