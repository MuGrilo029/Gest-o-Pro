import { useRef, useState } from 'react';

/**
 * Uma gravação por vez: chamadas feitas enquanto a primeira não termina são ignoradas.
 * A trava é um ref porque o estado só muda no próximo render, tarde demais para dois cliques seguidos.
 */
export const useSingleRun = () => {
  const running = useRef(false);
  const [isRunning, setIsRunning] = useState(false);

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setIsRunning(true);
    try {
      await action();
    } finally {
      running.current = false;
      setIsRunning(false);
    }
  };

  return [isRunning, run] as const;
};
