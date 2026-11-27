const lt = require('localtunnel');
(async () => {
  try {
    const tunnel = await lt({ port: 3001, subdomain: 'familychat-morne' });
    console.log('TUNNEL_URL:' + tunnel.url);
    tunnel.on('error', (err) => console.error('tunnel error:', err));
    tunnel.on('close', () => console.log('tunnel closed'));
    // Keep alive
    process.stdin.resume();
  } catch (e) {
    // subdomain taken, try without
    const tunnel = await lt({ port: 3001 });
    console.log('TUNNEL_URL:' + tunnel.url);
    tunnel.on('error', (err) => console.error('tunnel error:', err));
    process.stdin.resume();
  }
})();
