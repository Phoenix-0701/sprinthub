import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { once } from 'node:events';
import { join } from 'node:path';
import { Decoder } from '../decoder/decoder.mjs';
import { createDecoderServer } from '../decoder/tcp.mjs';
import { controlHandler } from './http.mjs';
import { stations } from '../stations.mjs';

export async function startControlRoom({ dataDir, bridgeDb = join(dataDir, 'bridge.sqlite'), webPort = 3080, tcpPorts = [3601, 3602, 3603], clock = () => new Date() }) {
  mkdirSync(dataDir, { recursive: true });
  const devices = new Map();
  const servers = [];
  const sockets = new Set();

  async function listen(server, port) {
    servers.push(server);
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
  }

  async function close() {
    const closing = servers.splice(0).filter((server) => server.listening).map(
      (server) => new Promise((resolve) => server.close(resolve)),
    );
    for (const socket of sockets) socket.destroy();
    await Promise.all(closing);
    for (const { decoder } of devices.values()) decoder.close();
    devices.clear();
  }

  try {
    for (const [i, station] of stations.entries()) {
      const decoder = new Decoder(join(dataDir, station.file), () => clock(station.id), station.boxId);
      const clients = new Set();
      const device = {
        ...station, decoder, port: null, lanConnected: true,
        setLan(connected) {
          this.lanConnected = connected;
          if (!connected) for (const socket of clients) socket.destroy();
        },
      };
      devices.set(station.id, device);
      const tcp = createDecoderServer(decoder, (socket) => {
        if (!device.lanConnected) return false;
        clients.add(socket);
        socket.once('close', () => clients.delete(socket));
        return true;
      });
      device.port = await listen(tcp, tcpPorts[i]);
    }
    const port = await listen(createServer(controlHandler(devices, bridgeDb)), webPort);
    return { url: 'http://127.0.0.1:' + port, close };
  } catch (error) {
    await close();
    throw error;
  }
}
