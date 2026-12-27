// Runs work again and again, never twice at once. work returns the pause until the next run in ms. Returns a function that stops it.
export function startLoop(name, work, pauseAfterError) {
  let timer;
  let stopped = false;
  const run = async () => {
    const pause = await work().catch((err) => {
      console.error(`${name}:`, err.code || err.message);
      return pauseAfterError;
    });
    if (!stopped) timer = setTimeout(run, pause);
  };
  run();
  return () => { stopped = true; clearTimeout(timer); };
}
