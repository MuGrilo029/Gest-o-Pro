import { useEffect, useState } from 'react';
import { todayInBrazil } from '../lib/recurringDates';

/** Dia de hoje que acompanha a virada com a tela aberta. O celular suspende o timer em segundo plano, então confere também ao voltar. */
export const useToday = () => {
  const [today, setToday] = useState(() => todayInBrazil());
  useEffect(() => {
    const check = () => setToday(todayInBrazil());
    const timer = setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);
  return today;
};
