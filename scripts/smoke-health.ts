/** Starts the app on a free port, calls /api/health once and exits. */
import { createApp } from '../server/src/app';

const server = createApp().listen(0, async () => {
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    const res = await fetch(`http://localhost:${port}/api/health`);
    console.log(res.status, await res.text());
    process.exit(res.ok ? 0 : 1);
  } catch (e) {
    console.error(e);
    process.exit(1);
  }
});
