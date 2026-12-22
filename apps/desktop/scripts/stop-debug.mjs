/** Ends the app that `pnpm debug` started, when the debugger in VS Code stops. Does nothing if it is gone already. */
try {
  const [target] = await (await fetch('http://127.0.0.1:9229/json/list')).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const closed = new Promise((resolve) => (socket.onclose = socket.onerror = resolve));
  socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'process.exit()' } }));
  await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 3_000))]);
} catch {
  // Not running.
}
process.exit();
