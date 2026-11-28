import { config } from './config';
import { createApp } from './app';
import { migrate } from './db/migrate';

async function main() {
  await migrate();
  const app = createApp();
  app.listen(config.port, '0.0.0.0', () => {
    console.log(`[api] listening on 0.0.0.0:${config.port}`);
  });
}

main().catch((error) => {
  console.error('[api] failed to start', error);
  process.exit(1);
});
