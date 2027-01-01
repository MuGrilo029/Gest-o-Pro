import React, { useEffect, useState } from 'react';
import { useStore } from '../contexts/StoreContext';
import { ProductionOrder, Delivery, FurnitureSpecs } from '../types';
import { Badge } from './UI';
import { getUUID, formatCurrency } from '../lib/utils';
import { supabase } from '../lib/supabase';
import { useCustomProductionModels } from '../lib/useCustomProductionModels';
import { Paperclip, Calendar } from 'lucide-react';
import {
  ConfigModel,
  CustomProductionAnswers,
  ModelAnswersDetails,
  ModelsLoadStatus,
  buildModelSnapshot,
  buildModelAnswerSections,
  cleanLegacyChecklistText,
  formatModelAnswersSummary,
} from './CustomProductionConfigurator';

/** Há seções de respostas para exibir? Snapshot sem respostas não tem nada para mostrar. */
export const shouldShowModelAnswers = (
  model: ConfigModel | undefined,
  answers: CustomProductionAnswers | undefined
): boolean => buildModelAnswerSections(model, answers).length > 0;

// --- Produção sob medida ---
// Usa a mesma tabela de OS (production_orders) e o mesmo quadro da Produção.
// Os detalhes sob medida ficam em `specs` (JSON com custom: true); este arquivo lê, resume e exibe esses dados.

export interface CustomSpecs {
  custom: true;
  // Resumo gravado só pelo formulário antigo; as OS vindas do ServiceConfigForm trazem modelSnapshot + answers.
  description?: string;
  measures?: string;
  material?: string;
  visualReference?: string;
  observations?: string;
  modelId?: string;
  modelName?: string;
  modelVersion?: number;
  modelSnapshot?: ConfigModel;
  answers?: CustomProductionAnswers;
}

export const buildCustomSpecs = (model: ConfigModel, answers: CustomProductionAnswers): CustomSpecs => {
  const modelSnapshot = buildModelSnapshot(model, answers);
  const summary = formatModelAnswersSummary(modelSnapshot, answers);
  return {
    custom: true,
    modelId: model.id,
    modelName: model.name,
    modelVersion: model.version,
    modelSnapshot,
    answers,
    description: summary.description,
    measures: summary.measures,
    material: summary.material,
  };
};

export const resolveOrderDetailModel = (
  spec: CustomSpecs | null,
  storeModels: ConfigModel[]
): ConfigModel | undefined => {
  if (!spec) return undefined;
  if (spec.modelSnapshot) return spec.modelSnapshot;
  if (!spec.modelId) return undefined;
  // Sem snapshot, o modelo vivo só serve se for exatamente a versão usada no pedido.
  // Se ele mudou, o chamador cai no spec.description gravado na OS.
  const live = storeModels.find(m => m.id === spec.modelId);
  if (!live || live.version !== spec.modelVersion) return undefined;
  return live;
};

export const resolveFallbackDescription = (spec: CustomSpecs | null): string => {
  if (!spec) return '-';
  if (spec.modelSnapshot && spec.answers) {
    return formatModelAnswersSummary(spec.modelSnapshot, spec.answers).description;
  }
  return cleanLegacyChecklistText(spec.description || '') || '-';
};

/** Medidas e material: do snapshot quando houver, senão do resumo gravado na OS. */
export const resolveMeasuresAndMaterial = (spec: CustomSpecs): { measures: string; material: string } => {
  const summary = spec.modelSnapshot && spec.answers ? formatModelAnswersSummary(spec.modelSnapshot, spec.answers) : null;
  return { measures: spec.measures || summary?.measures || '', material: spec.material || summary?.material || '' };
};

/** "Mesa v2": nome e versão do modelo usado na OS. */
export const modelLabel = (spec: CustomSpecs): string =>
  spec.modelName ? `${spec.modelName}${spec.modelVersion ? ` v${spec.modelVersion}` : ''}` : '';

export const parseCustomSpecs = (specs: string): CustomSpecs | null => {
  try {
    const parsed = JSON.parse(specs);
    return parsed && parsed.custom === true ? (parsed as CustomSpecs) : null;
  } catch {
    return null;
  }
};

/**
 * "Obs" do item no orçamento impresso: só opções marcadas e campos preenchidos, um por linha. Vazio = sem linha.
 * Texto livre volta como foi digitado; o JSON gravado não muda.
 */
export const printableSpecs = (specs?: string): string => {
  const raw = (specs || '').trim();
  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return raw;

  const lines: string[] = [];
  const add = (label: string, value?: string) => { if (value?.trim()) lines.push(`${label}: ${value.trim()}`); };
  if (parsed.custom === true) {
    const spec = parsed as CustomSpecs;
    if (spec.modelSnapshot && spec.answers) {
      // Campo só com espaços conta como vazio.
      const answers = Object.fromEntries(Object.entries(spec.answers).map(([id, v]) => [id, typeof v === 'string' ? v.trim() : v]));
      const summary = formatModelAnswersSummary(spec.modelSnapshot, answers);
      lines.push(...summary.description.split('\n').slice(1)); // a primeira linha é o nome do modelo
      add('Medidas', summary.measures);
    } else {
      // Orçamento antigo, sem snapshot: vale o resumo gravado.
      const description = cleanLegacyChecklistText(spec.description || '').trim();
      if (description) lines.push(description);
      else add('Modelo', modelLabel(spec));
      add('Medidas', spec.measures);
      add('Material', spec.material);
    }
  } else {
    // Ficha antiga de estofado.
    const furniture = parsed as FurnitureSpecs;
    const part = (p?: FurnitureSpecs['seatConfig']) =>
      [...(p?.types || []), p?.ponto && 'Com ponto', p?.berola?.has && `Berola${p.berola.size ? `: ${p.berola.size}cm` : ''}`].filter(Boolean).join(', ');
    add('Modelo', furniture.model);
    add('Espuma', furniture.foam?.join(', '));
    add('Braço', part(furniture.arm));
    add('Assento', part(furniture.seatConfig));
    add('Encosto', part(furniture.backrestConfig));
    add('Módulos', furniture.modules?.join(' + '));
    add('Qtd. Assentos', furniture.seatsCount?.join(', '));
  }
  add('Observações', parsed.observations);
  return lines.join('\n');
};

/** Foto de referência anexada na configuração do serviço (ficha sob medida ou antiga). */
export const specsPhoto = (specs?: string): string | undefined => {
  try {
    const photo = JSON.parse(specs || '')?.visualReference;
    return typeof photo === 'string' && photo ? photo : undefined;
  } catch {
    return undefined; // texto livre
  }
};

const money = (n?: number) => formatCurrency(n || 0);

const isDelivered = (o: ProductionOrder, deliveries: Delivery[]) =>
  o.status === 'COMPLETED' && deliveries.some(d => d.productionOrderId === o.id && d.status === 'DELIVERED');

// Bucket privado de anexos da produção sob medida (public=false, 10 MB, jpeg/png/webp/pdf).
// Caminho obrigatório: <store_id>/<uuid>-<nome>; sem a pasta da loja o envio é bloqueado.
export const CUSTOM_ATTACHMENTS_BUCKET = 'producao-anexos';
const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const ATTACHMENT_ACCEPT = ATTACHMENT_TYPES.join(',');
const SIGNED_URL_TTL_SECONDS = 3600;

// Grava em <store_id>/<uuid>-<nome> e guarda só o caminho (não URL pública)
export const uploadAttachment = async (file: File, storeId: string): Promise<string> => {
  if (!ATTACHMENT_TYPES.includes(file.type)) throw new Error(`Tipo de arquivo não aceito: ${file.name}`);
  if (file.size > ATTACHMENT_MAX_BYTES) throw new Error(`Arquivo acima de 10 MB: ${file.name}`);
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `${storeId}/${getUUID()}-${safeName}`;
  const { error } = await supabase.storage.from(CUSTOM_ATTACHMENTS_BUCKET).upload(path, file);
  if (error) throw error;
  return path;
};

// Exibe com URL assinada (temporária). Anexos antigos com URL http(s) seguem como estão.
const resolveAttachmentUrl = async (ref: string): Promise<string | null> => {
  if (/^https?:\/\//.test(ref)) return ref;
  const { data, error } = await supabase.storage.from(CUSTOM_ATTACHMENTS_BUCKET).createSignedUrl(ref, SIGNED_URL_TTL_SECONDS);
  if (error) return null;
  return data.signedUrl;
};

const formatDeadline = (deadline: string) => new Date(deadline + 'T00:00:00').toLocaleDateString('pt-BR');

/** Prazo, valores e anexos no card do quadro. Não mostra nada quando a OS não tem esses dados. */
export const OrderCardExtras: React.FC<{ order: ProductionOrder; deliveries: Delivery[] }> = ({ order, deliveries }) => {
  const delivered = isDelivered(order, deliveries);
  const total = order.totalValue || 0;
  const missing = Math.max(0, total - (order.downPayment || 0));
  const lateMs = order.deadline && !delivered ? Date.now() - new Date(order.deadline + 'T23:59:59').getTime() : 0;
  const daysLate = lateMs > 0 ? Math.ceil(lateMs / 86400000) : 0;
  const dueToday = !delivered && order.deadline === new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const noDownPayment = order.status !== 'PENDING' && total > 0 && (order.downPayment || 0) <= 0;
  const attachments = order.attachments?.length || 0;
  if (!order.deadline && !attachments && total <= 0 && !delivered) return null;
  return (
    <div className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
      <div className="flex flex-wrap items-center gap-2">
        {order.deadline && <span className="flex items-center gap-1 font-semibold"><Calendar size={12} /> Prazo {formatDeadline(order.deadline)}</span>}
        {attachments > 0 && <span className="flex items-center gap-1"><Paperclip size={12} /> {attachments}</span>}
        {daysLate > 0 && <Badge color="red">Atrasado há {daysLate} {daysLate === 1 ? 'dia' : 'dias'}</Badge>}
        {daysLate === 0 && dueToday && <Badge color="yellow">Entrega hoje</Badge>}
        {noDownPayment && <Badge color="yellow">Sinal não recebido</Badge>}
        {delivered && <Badge color="green">Entregue</Badge>}
      </div>
      {total > 0 && (
        <div className="flex items-center justify-between">
          <span>Total {money(total)}</span>
          <span className={missing > 0 ? 'font-bold text-wine-700 dark:text-wine-300' : 'font-semibold text-emerald-700 dark:text-emerald-400'}>
            {missing > 0 ? `Falta ${money(missing)}` : 'Quitado'}
          </span>
        </div>
      )}
    </div>
  );
};

/** Prazo, valores e anexos (com URL assinada) na OS completa. */
export const OrderDetailExtras: React.FC<{ order: ProductionOrder }> = ({ order }) => {
  const [attachmentUrls, setAttachmentUrls] = useState<Record<number, string | null>>({});
  const attachments = order.attachments || [];
  const attachmentsKey = attachments.join('|');

  useEffect(() => {
    setAttachmentUrls({});
    if (attachments.length === 0) return;
    let cancelled = false;
    Promise.all(attachments.map(resolveAttachmentUrl)).then(urls => {
      if (!cancelled) setAttachmentUrls(Object.fromEntries(urls.map((u, i) => [i, u])));
    });
    return () => { cancelled = true; };
  }, [order.id, attachmentsKey]);

  const total = order.totalValue || 0;
  if (!order.deadline && attachments.length === 0 && total <= 0) return null;
  return (
    <div className="mt-6 space-y-2 text-sm text-wine-800 dark:text-slate-200">
      {order.deadline && <p><span className="font-semibold">Prazo:</span> {formatDeadline(order.deadline)}</p>}
      {total > 0 && (
        <p>
          <span className="font-semibold">Total:</span> {money(total)} · <span className="font-semibold">Sinal:</span> {money(order.downPayment)} · <span className="font-semibold">Saldo:</span> {money(total - (order.downPayment || 0))}
        </p>
      )}
      {attachments.length > 0 && (
        <div>
          <p className="font-semibold mb-1">Anexos</p>
          <ul className="list-disc pl-5 space-y-1">
            {attachments.map((ref, i) => {
              const url = attachmentUrls[i];
              return (
                <li key={ref}>
                  {url ? <a className="text-wine-700 dark:text-wine-300 underline" href={url} target="_blank" rel="noreferrer">Anexo {i + 1}</a>
                    : `Anexo ${i + 1} (${url === null ? 'indisponível' : 'carregando…'})`}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};

/** Modelo, medidas, material, respostas e observações da OS sob medida. */
export const CustomSpecsDetails: React.FC<{ spec: CustomSpecs }> = ({ spec }) => {
  const { activeStore } = useStore();
  // Só o pedido antigo, com respostas e sem snapshot, depende dos modelos atuais da loja.
  const needsStoreModels = !!spec.modelId && !!spec.answers && !spec.modelSnapshot;
  const { models, loading, error, reload } = useCustomProductionModels(needsStoreModels ? activeStore?.id : undefined);
  const model = resolveOrderDetailModel(spec, models as ConfigModel[]);
  const { measures, material } = resolveMeasuresAndMaterial(spec);
  const label = modelLabel(spec);
  return (
    <div className="space-y-3 text-sm text-wine-800 dark:text-slate-200">
      {label && <p><span className="font-semibold">Modelo:</span> <Badge color="blue">{label}</Badge></p>}
      {material && <p><span className="font-semibold">Material:</span> {material}</p>}
      {measures && <p><span className="font-semibold">Medidas:</span> {measures}</p>}
      {/* Snapshot vazio (sem respostas) não gera seções: cai na descrição gravada. */}
      {model && spec.answers && shouldShowModelAnswers(model, spec.answers) ? (
        <ModelAnswersDetails model={model} answers={spec.answers} />
      ) : (
        <p className="whitespace-pre-wrap"><span className="font-semibold">Descrição:</span> {resolveFallbackDescription(spec)}</p>
      )}
      <ModelsLoadStatus loading={loading} error={error} onRetry={reload} />
      {spec.observations && <p className="whitespace-pre-wrap"><span className="font-semibold">Observações:</span> {spec.observations}</p>}
    </div>
  );
};
