/**
 * The Vercel entry point. Vercel runs `npm run build` first, so dist/ is ready.
 * The app is built once per server and reused by every request that server handles.
 */
let ready;

module.exports = async (req, res) => {
  ready ??= start();
  let handle;
  try {
    handle = await ready;
  } catch (e) {
    ready = undefined; // let the next request try again
    console.error('Could not start:', e.message);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ message: 'The server could not start. Check the environment variables and logs.' }));
  }
  return handle(req, res);
};

async function start() {
  const { createApp } = require('../dist/src/main.js');
  const app = await createApp();
  await app.init();
  return app.getHttpAdapter().getInstance();
}
