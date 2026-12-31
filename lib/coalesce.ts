/**
 * Junta vários avisos em uma execução só: espera uma pausa de `wait` ms, sem passar de `maxWait` desde o primeiro.
 * Aviso que chega durante a execução vira mais uma, no fim.
 */
export const createCoalescer = (run: () => Promise<unknown> | unknown, wait = 400, maxWait = 2000) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let first = 0;
  let running = false;
  let again = false;
  let stopped = false;

  const fire = async () => {
    timer = null;
    first = 0;
    running = true;
    try {
      await run();
    } catch (error) {
      console.error('Falha ao recarregar os dados:', error);
    } finally {
      running = false;
      if (again && !stopped) { again = false; trigger(); }
    }
  };

  const trigger = () => {
    if (stopped) return;
    if (running) { again = true; return; }
    const now = Date.now();
    if (!first) first = now;
    if (timer) clearTimeout(timer);
    timer = setTimeout(fire, Math.max(0, Math.min(wait, first + maxWait - now)));
  };

  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };

  return { trigger, stop };
};
