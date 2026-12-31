import { useRef, useState } from 'react';
import { removeBoletoFiles, uploadBoleto } from '../lib/boletoStorage';

type Notify = (message: string, type: 'success' | 'error') => void;

/**
 * Envios de anexo de um formulário aberto. `finish(anexoSalvo)` apaga só o que foi enviado neste
 * formulário e não foi salvo: o arquivo do boleto original nunca entra nessa lista.
 */
export const useBoletoUploads = (storeId: string | undefined, notify: Notify) => {
  const uploads = useRef<string[]>([]);
  const session = useRef(0);
  const [isUploading, setIsUploading] = useState(false);

  const upload = async (file: File, onDone: (path: string) => void) => {
    const current = session.current;
    setIsUploading(true);
    try {
      const path = await uploadBoleto(storeId, file);
      if (current !== session.current) {
        // O formulário foi fechado durante o envio.
        removeBoletoFiles([path]);
        return;
      }
      uploads.current.push(path);
      onDone(path);
      notify('Boleto enviado com sucesso!', 'success');
    } catch (error: any) {
      if (current === session.current) notify(error?.message || 'Erro no upload. Tente novamente.', 'error');
    } finally {
      if (current === session.current) setIsUploading(false);
    }
  };

  const finish = (saved?: string) => {
    session.current += 1;
    setIsUploading(false);
    const unused = uploads.current.filter(path => path !== saved);
    uploads.current = [];
    removeBoletoFiles(unused);
  };

  return { isUploading, upload, finish };
};
