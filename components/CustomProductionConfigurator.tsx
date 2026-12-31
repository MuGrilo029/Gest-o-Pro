import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../contexts/StoreContext';
import { Button, Card, Input, Select, Badge, Modal, alertDialog, confirmDialog } from './UI';
import {
  Plus,
  ChevronDown,
  ChevronRight,
  CheckSquare,
  ArrowUp,
  ArrowDown,
  Trash2,
  Copy,
  Eye,
  Layers,
  FolderTree,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import {
  CustomProductionBlock,
  CustomProductionCategory,
  CustomProductionField,
  CustomProductionFieldType,
  CustomProductionModel,
  applyModelEdit,
  moveItem,
  newCustomProductionId,
  publishModel,
} from '../lib/customProductionModels';
import { fetchStoreModels, saveStoreModels, useCustomProductionModels } from '../lib/useCustomProductionModels';

export interface CustomProductionSubcategory {
  id: string;
  name: string;
  fields: ConfigField[];
  checklist: string[];
}

export type ConfigField = CustomProductionField & {
  placeholder?: string;
  multiline?: boolean;
  min?: string;
  max?: string;
  checklistItems?: string[];
};

export type ConfigCategory = Omit<CustomProductionCategory, 'fields'> & {
  fields: ConfigField[];
  subcategories?: CustomProductionSubcategory[];
};

export type ConfigBlock = Omit<CustomProductionBlock, 'categories' | 'fields'> & {
  /** Campos direto no bloco, sem categoria. Ausente em modelos antigos. */
  fields?: ConfigField[];
  categories: ConfigCategory[];
};

export type ConfigModel = Omit<CustomProductionModel, 'blocks'> & {
  blocks: ConfigBlock[];
};

const FIELD_TYPE_LABEL: Record<CustomProductionFieldType, string> = {
  text: 'Texto',
  number: 'Número',
  measure: 'Medida',
  selection: 'Seleção',
  checklist: 'Checklist',
};

const MEASURE_UNITS = ['cm', 'mm', 'm', 'un'];

export type CustomProductionAnswers = Record<string, string | boolean | string[]>;

export const collectRequiredFields = (model?: ConfigModel): ConfigField[] => {
  if (!model) return [];
  const fields: ConfigField[] = [];
  for (const block of model.blocks) {
    for (const field of block.fields || []) {
      if (field.required) fields.push(field);
    }
    for (const category of block.categories) {
      for (const field of category.fields) {
        if (field.required) fields.push(field);
      }
      for (const sub of category.subcategories || []) {
        for (const field of sub.fields) {
          if (field.required) fields.push(field);
        }
      }
    }
  }
  return fields;
};

/** Itens digitados separados por vírgula. Itens repetidos (ignorando maiúsculas) sinalizam erro: o checklist exige itens distintos. */
export const parseChecklistItemsInput = (raw: string): { items: string[]; hasDuplicate: boolean } => {
  const items = raw.split(',').map(s => s.trim()).filter(Boolean);
  const seen = new Set<string>();
  let hasDuplicate = false;
  for (const item of items) {
    const key = item.toLocaleLowerCase('pt-BR');
    if (seen.has(key)) hasDuplicate = true;
    seen.add(key);
  }
  return { items, hasDuplicate };
};

/** Valida só ao sair do campo: durante a digitação, "Item 10" passa por "Item 1" e não pode ser barrado. */
const ChecklistItemsInput: React.FC<{ items: string[]; onCommit: (items: string[]) => void }> = ({ items, onCommit }) => {
  const saved = items.join(', ');
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);

  const commit = () => {
    if (text === saved) return;
    const parsed = parseChecklistItemsInput(text);
    if (parsed.hasDuplicate) {
      setText(saved);
      alertDialog('Itens do checklist não podem se repetir. A lista anterior foi mantida.');
      return;
    }
    setText(parsed.items.join(', '));
    onCommit(parsed.items);
  };

  return (
    <label className="block space-y-1">
      <span className="text-[11px] text-slate-500 dark:text-slate-400">Itens do checklist (separados por vírgula):</span>
      <input
        className="w-full text-xs px-2 py-1 rounded border border-wine-200 dark:border-slate-600 bg-white dark:bg-slate-700 dark:text-white"
        value={text}
        onChange={e => setText(e.target.value)}
        onBlur={commit}
      />
    </label>
  );
};

export const isAnswerFilled = (field: ConfigField, value: string | boolean | string[] | undefined): boolean => {
  if (field.type === 'checklist') {
    const items = field.checklistItems && field.checklistItems.length > 0 ? [...new Set(field.checklistItems)] : [field.label];
    if (Array.isArray(value)) return items.every(item => value.includes(item));
    return value === true;
  }
  if (typeof value !== 'string') return false;
  return value.trim().length > 0;
};

const MATERIAL_LABEL_TERMS = ['material', 'cor', 'tecido', 'acabamento'];

const formatAnswerValue = (field: ConfigField, value: string | boolean | string[] | undefined): string => {
  if (value === undefined || value === '' || value === false) return '';
  if (field.type === 'measure') return `${value}${field.unit ? ` ${field.unit}` : ''}`;
  if (Array.isArray(value)) return value.join(', ');
  if (value === true) return 'OK';
  return String(value);
};

export interface ModelAnswerSubcategorySection {
  id: string;
  name: string;
  fields: { id: string; label: string; value: string }[];
  checklist: { label: string; checked: boolean }[];
}

export interface ModelAnswerCategorySection {
  id: string;
  name: string;
  fields: { id: string; label: string; value: string }[];
  checklist: { label: string; checked: boolean }[];
  subcategories: ModelAnswerSubcategorySection[];
}

export interface ModelAnswerBlockSection {
  id: string;
  name: string;
  /** Respostas dos campos direto no bloco, sem categoria. */
  fields: { id: string; label: string; value: string }[];
  categories: ModelAnswerCategorySection[];
}

export const buildModelAnswerSections = (
  model: ConfigModel | undefined,
  answers: CustomProductionAnswers | undefined
): ModelAnswerBlockSection[] => {
  if (!model || !answers) return [];
  const blocks: ModelAnswerBlockSection[] = [];

  for (const block of model.blocks) {
    const blockFields = (block.fields || [])
      .map(field => ({ id: field.id, label: field.label, value: formatAnswerValue(field, answers[field.id]) }))
      .filter(item => item.value.length > 0);
    const categories: ModelAnswerCategorySection[] = [];
    for (const category of block.categories) {
      const catFields = category.fields
        .map(field => ({ id: field.id, label: field.label, value: formatAnswerValue(field, answers[field.id]) }))
        .filter(item => item.value.length > 0);
      const catChecklist = category.checklist.map((label, idx) => ({
        label,
        checked: answers[`${category.id}:check:${idx}`] === true,
      }));
      const subcategories: ModelAnswerSubcategorySection[] = [];

      for (const sub of category.subcategories || []) {
        const subFields = sub.fields
          .map(field => ({ id: field.id, label: field.label, value: formatAnswerValue(field, answers[field.id]) }))
          .filter(item => item.value.length > 0);
        const subChecklist = sub.checklist.map((label, idx) => ({
          label,
          checked: answers[`${sub.id}:check:${idx}`] === true,
        }));
        if (subFields.length > 0 || subChecklist.length > 0) {
          subcategories.push({ id: sub.id, name: sub.name, fields: subFields, checklist: subChecklist });
        }
      }

      if (catFields.length > 0 || catChecklist.length > 0 || subcategories.length > 0) {
        categories.push({
          id: category.id,
          name: category.name,
          fields: catFields,
          checklist: catChecklist,
          subcategories,
        });
      }
    }
    if (blockFields.length > 0 || categories.length > 0) {
      blocks.push({ id: block.id, name: block.name, fields: blockFields, categories });
    }
  }

  return blocks;
};

export const buildModelSnapshot = (
  model: ConfigModel,
  answers: CustomProductionAnswers
): ConfigModel => {
  // Copia a definição inteira do campo (obrigatoriedade, opções, unidade, limites): o snapshot precisa
  // reabrir o formulário e validar sem depender do modelo vivo.
  const snapshotField = (field: ConfigField): ConfigField => ({
    ...field,
    ...(field.options ? { options: [...field.options] } : {}),
    ...(field.checklistItems ? { checklistItems: [...field.checklistItems] } : {}),
  });

  const blocks: ConfigBlock[] = [];
  for (const block of model.blocks) {
    const blockFields = (block.fields || [])
      .filter(field => formatAnswerValue(field, answers[field.id]).length > 0)
      .map(snapshotField);
    const categories: ConfigCategory[] = [];
    for (const category of block.categories) {
      const fields = category.fields
        .filter(field => formatAnswerValue(field, answers[field.id]).length > 0)
        .map(snapshotField);
      const checklist = [...category.checklist];
      const subcategories: CustomProductionSubcategory[] = [];

      for (const sub of category.subcategories || []) {
        const subFields = sub.fields
          .filter(field => formatAnswerValue(field, answers[field.id]).length > 0)
          .map(snapshotField);
        const subChecklist = [...sub.checklist];
        if (subFields.length > 0 || subChecklist.length > 0) {
          subcategories.push({
            id: sub.id,
            name: sub.name,
            fields: subFields,
            checklist: subChecklist,
          });
        }
      }

      if (fields.length > 0 || checklist.length > 0 || subcategories.length > 0) {
        categories.push({
          id: category.id,
          name: category.name,
          fields,
          checklist,
          subcategories,
        });
      }
    }

    if (blockFields.length > 0 || categories.length > 0) {
      blocks.push({
        id: block.id,
        name: block.name,
        ...(blockFields.length > 0 ? { fields: blockFields } : {}),
        categories,
      });
    }
  }

  return {
    id: model.id,
    name: model.name,
    description: model.description,
    version: model.version,
    status: model.status,
    blocks,
  };
};

export const formatModelAnswersSummary = (model: ConfigModel, answers: CustomProductionAnswers) => {
  const lines: string[] = [];
  const measures: string[] = [];
  const materials: string[] = [];

  const processField = (field: ConfigField, prefix?: string) => {
    const val = answers[field.id];
    const formatted = formatAnswerValue(field, val);
    if (!formatted) return;

    if (field.type === 'measure') {
      measures.push(`${field.label}: ${formatted}`);
      return;
    }

    if (
      field.type !== 'checklist' &&
      MATERIAL_LABEL_TERMS.some(term => field.label.toLowerCase().includes(term))
    ) {
      materials.push(formatted);
    }

    lines.push(`${prefix ? `${prefix} - ` : ''}${field.label}: ${formatted}`);
  };

  const formatChecklistLine = (items: string[], idPrefix: string, labelPrefix: string) => {
    if (items.length === 0) return;
    const formattedItems = items.map(
      (item, idx) => `${answers[`${idPrefix}:check:${idx}`] === true ? '✓' : '○'} ${item}`
    );
    lines.push(`${labelPrefix} - Checklist: ${formattedItems.join(', ')}`);
  };

  for (const block of model.blocks) {
    for (const field of block.fields || []) {
      processField(field);
    }
    for (const category of block.categories) {
      for (const field of category.fields) {
        processField(field);
      }
      formatChecklistLine(category.checklist, category.id, category.name);
      for (const sub of category.subcategories || []) {
        for (const field of sub.fields) {
          processField(field, sub.name);
        }
        formatChecklistLine(sub.checklist, sub.id, `${category.name} / ${sub.name}`);
      }
    }
  }

  return {
    description: `Modelo: ${model.name} (v${model.version})${lines.length ? '\n' + lines.join('\n') : ''}`,
    measures: measures.join(' · '),
    material: materials.join(' · '),
  };
};

const AnswerFieldsGrid: React.FC<{ fields: { id: string; label: string; value: string }[] }> = ({ fields }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
    {fields.map(f => (
      <p key={f.id}>
        <span className="font-semibold text-slate-600 dark:text-slate-300">{f.label}:</span>{' '}
        <span className="text-slate-800 dark:text-white">{f.value}</span>
      </p>
    ))}
  </div>
);

export const ModelAnswersDetails: React.FC<{
  model?: ConfigModel;
  answers?: CustomProductionAnswers;
}> = ({ model, answers }) => {
  const sections = useMemo(() => buildModelAnswerSections(model, answers), [model, answers]);
  if (sections.length === 0) return null;

  return (
    <div className="space-y-3 pt-1">
      {sections.map(block => (
        <div key={block.id} className="border border-gray-200 dark:border-slate-700 rounded-lg overflow-hidden">
          <div className="bg-gray-50 dark:bg-slate-700 px-3 py-1.5 border-b border-gray-200 dark:border-slate-600 font-bold text-xs uppercase text-slate-700 dark:text-slate-100">
            {block.name}
          </div>
          <div className="p-2.5 space-y-2.5 bg-white dark:bg-slate-800">
            {block.fields.length > 0 && <AnswerFieldsGrid fields={block.fields} />}
            {block.categories.map(category => (
              <div key={category.id} className="space-y-1.5">
                <p className="text-xs font-bold uppercase text-wine-900 dark:text-wine-300">{category.name}</p>
                {category.fields.length > 0 && <AnswerFieldsGrid fields={category.fields} />}
                {category.subcategories.map(sub => (
                  <div key={sub.id} className="pl-2.5 border-l-2 border-wine-100 dark:border-slate-600 space-y-1 mt-1">
                    <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">{sub.name}</p>
                    {sub.fields.length > 0 && <AnswerFieldsGrid fields={sub.fields} />}
                    {sub.checklist.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-0.5">
                        {sub.checklist.map((item, idx) => (
                          <span
                            key={idx}
                            className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded ${
                              item.checked
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
                            }`}
                          >
                            {item.checked ? '✓' : '○'} {item.label}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {category.checklist.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {category.checklist.map((item, idx) => (
                      <span
                        key={idx}
                        className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded ${
                          item.checked
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                            : 'bg-slate-100 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
                        }`}
                      >
                        {item.checked ? '✓' : '○'} {item.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

// --- Renderizador dinâmico de campos no padrão visual da OS ---
const DynamicFieldInput: React.FC<{
  field: ConfigField;
  value: string | boolean | string[] | undefined;
  onChange: (val: string | boolean | string[]) => void;
}> = ({ field, value, onChange }) => {
  const label = `${field.label}${field.required ? ' *' : ''}`;

  if (field.type === 'selection') {
    const options = field.options && field.options.length > 0 ? field.options : ['Opção 1', 'Opção 2'];
    return (
      <Select
        label={label}
        value={String(value || '')}
        onChange={e => onChange(e.target.value)}
      >
        <option value="">Selecione...</option>
        {options.map(opt => (
          <option key={opt} value={opt}>{opt}</option>
        ))}
      </Select>
    );
  }

  if (field.type === 'checklist') {
    const items = field.checklistItems && field.checklistItems.length > 0 ? field.checklistItems : [field.label];
    const checkedList = Array.isArray(value) ? value : value === true ? items : [];
    const toggleItem = (itemLabel: string) => {
      if (checkedList.includes(itemLabel)) {
        onChange(checkedList.filter(i => i !== itemLabel));
      } else {
        onChange([...checkedList, itemLabel]);
      }
    };
    return (
      <div className="space-y-1.5">
        <span className="block text-xs font-semibold text-wine-ink dark:text-wine-300 uppercase tracking-wider">{label}</span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
          {items.map((itemLabel, idx) => (
            <label key={`${field.id}-${idx}`} className="flex items-center gap-2 text-sm text-wine-900 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={checkedList.includes(itemLabel)}
                onChange={() => toggleItem(itemLabel)}
                className="rounded text-wine-900 focus:ring-wine-500"
              />
              {itemLabel}
            </label>
          ))}
        </div>
      </div>
    );
  }

  if (field.type === 'text' && field.multiline) {
    return (
      <div className="space-y-1">
        <label className="text-xs font-semibold text-wine-ink dark:text-wine-300 uppercase tracking-wider">{label}</label>
        <textarea
          className="w-full p-2.5 text-sm border border-wine-200 dark:border-slate-600 rounded-lg h-20 bg-white dark:bg-slate-800 dark:text-white outline-none focus:ring-2 focus:ring-wine-500"
          placeholder={field.placeholder || 'Digite...'}
          value={String(value || '')}
          onChange={e => onChange(e.target.value)}
        />
      </div>
    );
  }

  if (field.type === 'measure') {
    return (
      <div className="space-y-1">
        <label className="text-xs font-semibold text-wine-ink dark:text-wine-300 uppercase tracking-wider">{label}</label>
        <div className="flex items-center gap-2">
          <input
            type="number"
            min={field.min || undefined}
            max={field.max || undefined}
            step="any"
            className="flex-1 p-2 text-sm border border-wine-200 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 dark:text-white outline-none focus:ring-2 focus:ring-wine-500"
            placeholder={field.placeholder || '0'}
            value={String(value || '')}
            onChange={e => onChange(e.target.value)}
          />
          <span className="px-2.5 py-2 text-xs font-bold rounded-lg bg-gray-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border border-gray-200 dark:border-slate-600">
            {field.unit || 'cm'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <Input
      label={label}
      type={field.type === 'number' ? 'number' : 'text'}
      min={field.type === 'number' ? field.min || undefined : undefined}
      max={field.type === 'number' ? field.max || undefined : undefined}
      placeholder={field.placeholder || (field.unit ? `Em ${field.unit}` : undefined)}
      value={String(value || '')}
      onChange={e => onChange(e.target.value)}
    />
  );
};

const FieldInputsGrid: React.FC<{
  fields: ConfigField[];
  answers: CustomProductionAnswers;
  onChange: (key: string, value: string | boolean | string[]) => void;
}> = ({ fields, answers, onChange }) => (
  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
    {fields.map(field => (
      <div key={field.id} className={field.type === 'checklist' || (field.type === 'text' && field.multiline) ? 'md:col-span-2' : ''}>
        <DynamicFieldInput field={field} value={answers[field.id]} onChange={val => onChange(field.id, val)} />
      </div>
    ))}
  </div>
);

// --- Seções do modelo no padrão visual da OS ---
export const ModelFieldsRenderer: React.FC<{
  model: ConfigModel;
  answers: CustomProductionAnswers;
  onChange: (key: string, value: string | boolean | string[]) => void;
}> = ({ model, answers, onChange }) => {
  const [collapsedBlocks, setCollapsedBlocks] = useState<Record<string, boolean>>({});

  return (
    <div className="space-y-4 text-wine-900 dark:text-white">
      {model.blocks.map(block => {
        const isCollapsed = !!collapsedBlocks[block.id];
        return (
          <div key={block.id} className="border border-gray-200 dark:border-slate-700 rounded-lg overflow-hidden">
            <button
              type="button"
              onClick={() => setCollapsedBlocks(prev => ({ ...prev, [block.id]: !prev[block.id] }))}
              className="w-full flex items-center justify-between bg-gray-50 dark:bg-slate-700 px-3 py-2 border-b border-gray-200 dark:border-slate-600 font-bold text-xs uppercase text-left"
            >
              <span>{block.name}</span>
              {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
            </button>

            {!isCollapsed && (
              <div className="p-3 space-y-4 bg-white dark:bg-slate-800">
                {(block.fields || []).length > 0 && (
                  <FieldInputsGrid fields={block.fields || []} answers={answers} onChange={onChange} />
                )}
                {block.categories.map(category => (
                  <div key={category.id} className="border border-wine-100 dark:border-slate-700 rounded-lg overflow-hidden">
                    <div className="bg-wine-50/70 dark:bg-slate-700/60 px-3 py-1.5 border-b border-wine-100 dark:border-slate-600 font-bold text-xs uppercase text-wine-900 dark:text-slate-100">
                      {category.name}
                    </div>
                    <div className="p-3 space-y-3">
                      {category.fields.length > 0 && <FieldInputsGrid fields={category.fields} answers={answers} onChange={onChange} />}

                      {(category.subcategories || []).map(sub => (
                        <div key={sub.id} className="rounded-lg border border-gray-200 dark:border-slate-600 bg-gray-50/60 dark:bg-slate-800/70 p-3 space-y-3">
                          <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">{sub.name}</p>
                          {sub.fields.length > 0 && <FieldInputsGrid fields={sub.fields} answers={answers} onChange={onChange} />}
                          {sub.checklist.length > 0 && (
                            <div className="pt-2 border-t border-dashed border-gray-300 dark:border-slate-600 space-y-1.5">
                              <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">Checklist — {sub.name}</p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {sub.checklist.map((item, idx) => {
                                  const key = `${sub.id}:check:${idx}`;
                                  return (
                                    <label key={key} className="flex items-center gap-2 text-sm cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={answers[key] === true}
                                        onChange={e => onChange(key, e.target.checked)}
                                        className="rounded text-wine-900 focus:ring-wine-500"
                                      />
                                      {item}
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      ))}

                      {category.checklist.length > 0 && (
                        <div className="pt-2 border-t border-dashed border-gray-300 dark:border-slate-600 space-y-1.5">
                          <p className="text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">Checklist da etapa</p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {category.checklist.map((item, idx) => {
                              const key = `${category.id}:check:${idx}`;
                              return (
                                <label key={key} className="flex items-center gap-2 text-sm cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={answers[key] === true}
                                    onChange={e => onChange(key, e.target.checked)}
                                    className="rounded text-wine-900 focus:ring-wine-500"
                                  />
                                  {item}
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {(block.fields || []).length === 0 && block.categories.length === 0 && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">Nenhum campo configurado neste bloco.</p>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

/** Aviso de carregamento ou de falha ao ler os modelos da loja. */
export const ModelsLoadStatus: React.FC<{ loading: boolean; error: string | null; onRetry: () => void }> = ({ loading, error, onRetry }) => {
  if (loading) {
    return (
      <p role="status" className="p-4 flex items-center gap-2 text-sm text-wine-ink dark:text-slate-300">
        <Loader2 size={16} className="animate-spin" /> Carregando modelos...
      </p>
    );
  }
  if (!error) return null;
  return (
    <div role="alert" className="p-4 rounded-lg border border-red-200 bg-red-50 dark:bg-red-900/20 dark:border-red-800 flex flex-wrap items-center gap-3 text-sm text-red-800 dark:text-red-200">
      <AlertCircle size={18} className="shrink-0" />
      <div className="flex-1 min-w-[180px]">
        <p className="font-bold">Não foi possível carregar os modelos</p>
        <p className="text-xs mt-1">{error}</p>
      </div>
      <Button type="button" variant="outline" onClick={onRetry}>Tentar novamente</Button>
    </div>
  );
};

// --- Peças do editor de estrutura: bloco > categoria > subcategoria > campo ---
/** Aplica a edição e diz se ela entrou. `false`: a pessoa cancelou ou não deu para editar; o texto digitado deve ficar. */
type EditList<T> = (fn: (items: T[]) => T[]) => Promise<boolean>;

const SMALL_INPUT =
  'text-sm px-2.5 py-1.5 rounded-md border border-wine-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-wine-500';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Resumo mostrado ao lado do nome, para saber o que há dentro sem expandir. */
const contentSummary = (fields: number, subcategories: number, checklist: number) =>
  [
    plural(fields, 'campo', 'campos'),
    subcategories > 0 ? plural(subcategories, 'subcategoria', 'subcategorias') : '',
    checklist > 0 ? `${checklist} no checklist` : '',
  ].filter(Boolean).join(' · ');

const ToggleHeader: React.FC<{
  open: boolean;
  onToggle: () => void;
  controls: string;
  title: string;
  summary: string;
  icon?: React.ReactNode;
  titleClassName?: string;
}> = ({ open, onToggle, controls, title, summary, icon, titleClassName = 'text-sm font-bold text-wine-900 dark:text-white' }) => (
  <button
    type="button"
    aria-expanded={open}
    aria-controls={controls}
    onClick={onToggle}
    className="flex flex-1 min-w-0 items-center gap-2 py-1 text-left rounded outline-none focus-visible:ring-2 focus-visible:ring-wine-500"
  >
    <ChevronRight size={18} className={`shrink-0 text-wine-900 dark:text-slate-200 transition-transform ${open ? 'rotate-90' : ''}`} />
    {icon}
    <span className="flex flex-1 min-w-0 flex-wrap items-baseline gap-x-3">
      <span className={`min-w-0 break-words ${titleClassName}`}>{title}</span>
      <span className="text-xs text-slate-600 dark:text-slate-300 sm:ml-auto">{summary}</span>
    </span>
  </button>
);

/** Campos de um bloco, categoria ou subcategoria. */
const FieldsEditor: React.FC<{
  name: string;
  fields: ConfigField[];
  onChange: EditList<ConfigField>;
}> = ({ name, fields, onChange }) => {
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<CustomProductionFieldType>('text');

  const patchField = (id: string, patch: (field: ConfigField) => Partial<ConfigField>) =>
    onChange(current => current.map(f => (f.id === id ? { ...f, ...patch(f) } : f)));

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabel.trim();
    if (!trimmed) return;
    const field: ConfigField = {
      id: newCustomProductionId('field'),
      label: trimmed,
      type: newType,
      required: false,
      unit: newType === 'measure' ? 'cm' : undefined,
      options: newType === 'selection' ? ['Opção 1', 'Opção 2'] : undefined,
      checklistItems: newType === 'checklist' ? ['Item 1', 'Item 2'] : undefined,
    };
    if (await onChange(current => [...current, field])) setNewLabel('');
  };

  return (
    <div role="group" aria-label={`Campos — ${name}`} className="space-y-2">
      {fields.map(field => (
        <div key={field.id} className="rounded-md border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 p-2.5 space-y-2 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Nome do campo"
              className={`${SMALL_INPUT} font-semibold basis-full sm:basis-0 sm:flex-1 min-w-0`}
              value={field.label}
              onChange={e => {
                const label = e.target.value;
                patchField(field.id, () => ({ label }));
              }}
            />
            <select
              aria-label={`Tipo do campo ${field.label}`}
              className={`${SMALL_INPUT} w-28`}
              value={field.type}
              onChange={e => {
                const type = e.target.value as CustomProductionFieldType;
                patchField(field.id, f => ({
                  type,
                  unit: type === 'measure' ? f.unit || 'cm' : f.unit,
                  options: type === 'selection' ? f.options || ['Opção 1', 'Opção 2'] : f.options,
                  checklistItems: type === 'checklist' ? f.checklistItems || ['Item 1'] : f.checklistItems,
                }));
              }}
            >
              {Object.entries(FIELD_TYPE_LABEL).map(([val, lbl]) => (
                <option key={val} value={val}>{lbl}</option>
              ))}
            </select>
            <label className="text-xs flex items-center gap-1.5 text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={!!field.required}
                onChange={e => {
                  const required = e.target.checked;
                  patchField(field.id, () => ({ required }));
                }}
              />
              Obrig.
            </label>
            <button
              type="button"
              title="Remover campo"
              onClick={() => onChange(current => current.filter(f => f.id !== field.id))}
              className="p-1.5 ml-auto rounded text-slate-500 dark:text-slate-400 hover:text-red-600"
            >
              <Trash2 size={15} />
            </button>
          </div>

          {/* Opções específicas por tipo */}
          {field.type === 'text' && (
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={!!field.multiline}
                onChange={e => {
                  const multiline = e.target.checked;
                  patchField(field.id, () => ({ multiline }));
                }}
              />
              Texto longo (múltiplas linhas)
            </label>
          )}

          {field.type === 'measure' && (
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              Unidade:
              <select
                className="px-2 py-0.5 rounded border border-wine-200 dark:border-slate-600 bg-white dark:bg-slate-700 dark:text-white"
                value={field.unit || 'cm'}
                onChange={e => {
                  const unit = e.target.value;
                  patchField(field.id, () => ({ unit }));
                }}
              >
                {MEASURE_UNITS.map(u => <option key={u} value={u}>{u}</option>)}
              </select>
            </label>
          )}

          {field.type === 'selection' && (
            <label className="block space-y-1">
              <span className="text-xs text-slate-600 dark:text-slate-300">Opções (separadas por vírgula):</span>
              <input
                className="w-full text-xs px-2 py-1 rounded border border-wine-200 dark:border-slate-600 bg-white dark:bg-slate-700 dark:text-white"
                value={(field.options || []).join(', ')}
                onChange={e => {
                  const options = e.target.value.split(',').map(s => s.trim()).filter(Boolean);
                  patchField(field.id, () => ({ options }));
                }}
              />
            </label>
          )}

          {field.type === 'checklist' && (
            <ChecklistItemsInput
              items={field.checklistItems || []}
              onCommit={checklistItems => patchField(field.id, () => ({ checklistItems }))}
            />
          )}
        </div>
      ))}
      {fields.length === 0 && (
        <p className="text-xs text-slate-600 dark:text-slate-300">Nenhum campo ainda.</p>
      )}

      <form onSubmit={handleAdd} className="flex flex-wrap gap-2">
        <input
          className={`${SMALL_INPUT} basis-full sm:basis-0 sm:flex-1 min-w-0`}
          placeholder="Nome do campo..."
          value={newLabel}
          onChange={e => setNewLabel(e.target.value)}
        />
        <select
          className={`${SMALL_INPUT} w-28`}
          aria-label="Tipo do novo campo"
          value={newType}
          onChange={e => setNewType(e.target.value as CustomProductionFieldType)}
        >
          {Object.entries(FIELD_TYPE_LABEL).map(([val, lbl]) => (
            <option key={val} value={val}>{lbl}</option>
          ))}
        </select>
        <Button type="submit" variant="secondary" className="text-sm !py-1.5">+ Campo</Button>
      </form>
    </div>
  );
};

/** Lista de conferência. Existe só em categoria e subcategoria. */
const ChecklistEditor: React.FC<{
  name: string;
  items: string[];
  onChange: EditList<string>;
}> = ({ name, items, onChange }) => {
  const [newLabel, setNewLabel] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabel.trim();
    if (!trimmed) return;
    if (await onChange(current => [...current, trimmed])) setNewLabel('');
  };

  return (
    <div role="group" aria-label={`Checklist — ${name}`} className="space-y-2 pt-3 border-t border-dashed border-slate-300 dark:border-slate-600">
      <p className="text-xs font-bold text-slate-700 dark:text-slate-200">Checklist de conferência</p>
      {items.map((item, idx) => (
        <div key={`${item}-${idx}`} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-sm text-slate-800 dark:text-slate-200">
          <span className="flex items-center gap-2 min-w-0 break-words">
            <CheckSquare size={15} className="shrink-0 text-emerald-600" />
            {item}
          </span>
          <button
            type="button"
            title={`Remover item ${item}`}
            onClick={() => onChange(current => current.filter((_, i) => i !== idx))}
            className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-red-600"
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <form onSubmit={handleAdd} className="flex gap-2">
        <input
          className={`${SMALL_INPUT} flex-1 min-w-0`}
          placeholder="Novo item de conferência..."
          value={newLabel}
          onChange={e => setNewLabel(e.target.value)}
        />
        <Button type="submit" variant="secondary" className="text-sm !py-1.5">+ Item</Button>
      </form>
    </div>
  );
};

/** Campo de nome com botão, usado para incluir categoria e subcategoria. */
const AddByName: React.FC<{ placeholder: string; buttonLabel: string; onAdd: (name: string) => Promise<boolean> }> = ({ placeholder, buttonLabel, onAdd }) => {
  const [name, setName] = useState('');
  return (
    <form
      onSubmit={async e => {
        e.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return;
        if (await onAdd(trimmed)) setName('');
      }}
      className="flex flex-wrap gap-2"
    >
      <input
        className={`${SMALL_INPUT} basis-full sm:basis-0 sm:flex-1 min-w-0`}
        placeholder={placeholder}
        value={name}
        onChange={e => setName(e.target.value)}
      />
      <Button type="submit" variant="outline" className="text-sm !py-1.5 bg-white dark:bg-transparent">{buttonLabel}</Button>
    </form>
  );
};


// --- Configurador em Configurações > Produção sob medida ---
export const CustomProductionConfigurator: React.FC = () => {
  const { activeStore } = useStore();
  const storeId = activeStore?.id;
  const [models, setModels] = useState<ConfigModel[]>([]);
  // Lista mais recente: a gravação e os avisos são assíncronos e não podem partir de uma lista antiga.
  const modelsRef = useRef<ConfigModel[]>([]);
  const loadedStoreRef = useRef<string | null>(null);
  // Últimos modelos sabidamente iguais aos do banco. Toda edição cria outro objeto: referência diferente = não salvo.
  const savedModelsRef = useRef<ConfigModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pendingSaves, setPendingSaves] = useState(0);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState('');
  // Seções expandidas: id da categoria, da subcategoria ou, para os campos direto no bloco, do bloco.
  const [openSections, setOpenSections] = useState<Set<string>>(new Set());
  const newBlockInputRef = useRef<HTMLInputElement>(null);
  const scrollToBlockRef = useRef<string | null>(null);

  // Inputs inline sem window.prompt
  const [newModelName, setNewModelName] = useState('');
  const [showNewModelForm, setShowNewModelForm] = useState(false);
  const [newBlockName, setNewBlockName] = useState('');
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<CustomProductionAnswers>({});

  const showModels = (next: ConfigModel[]) => {
    modelsRef.current = next;
    setModels(next);
  };

  const openSection = (id: string) => setOpenSections(prev => new Set(prev).add(id));

  const toggleSection = (id: string) =>
    setOpenSections(prev => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  /** Abre o modelo com a primeira categoria expandida e os campos diretos dos blocos que os usam. */
  const selectModel = (target?: ConfigModel) => {
    setSelectedId(target?.id || '');
    const blocks = target?.blocks || [];
    const open = blocks.filter(block => (block.fields || []).length > 0 || block.categories.length === 0).map(block => block.id);
    const firstCategory = blocks.flatMap(block => block.categories)[0];
    setOpenSections(new Set(firstCategory ? [...open, firstCategory.id] : open));
  };

  useEffect(() => {
    let cancelled = false;
    const showLoaded = (loaded: ConfigModel[]) => {
      savedModelsRef.current = loaded;
      showModels(loaded);
      selectModel(loaded[0]);
    };
    showLoaded([]);
    setLoadError(null);
    setSaveError(null);
    setPendingSaves(0);
    setLoading(!!storeId);
    if (storeId) {
      fetchStoreModels(storeId).then(
        loaded => {
          if (cancelled) return;
          showLoaded(loaded as ConfigModel[]);
          loadedStoreRef.current = storeId;
          setLoading(false);
        },
        error => {
          if (cancelled) return;
          setLoadError(error?.message || 'Erro desconhecido.');
          setLoading(false);
        }
      );
    }
    return () => {
      cancelled = true;
      loadedStoreRef.current = null;
    };
  }, [storeId, loadAttempt]);

  const model = models.find(item => item.id === selectedId) || models[0];

  // Bloco novo entra no fim da lista: leva a tela até ele, já que o botão fica no topo.
  useEffect(() => {
    const target = scrollToBlockRef.current && document.getElementById(`bloco-${scrollToBlockRef.current}`);
    if (!target) return;
    scrollToBlockRef.current = null;
    target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [models, openSections]);

  /**
   * Mostra a lista na hora e grava em seguida; a promessa diz se gravou. Falha mantém a edição na tela com aviso.
   * Devolve null, sem mudar nada, se a lista desta loja não foi carregada: gravar por cima apagaria os modelos do banco.
   */
  const persist = (next: ConfigModel[], deletedIds: string[] = []): Promise<boolean> | null => {
    if (!storeId) {
      alertDialog('Selecione uma loja antes de salvar os modelos.');
      return null;
    }
    if (loadedStoreRef.current !== storeId) return null;
    showModels(next);
    setPendingSaves(n => n + 1);
    return saveStoreModels(storeId, next as CustomProductionModel[], deletedIds).then(result => {
      const error = 'error' in result ? result.error : null;
      if (loadedStoreRef.current !== storeId) {
        // A tela já fechou ou trocou de loja: o aviso fixo não apareceria.
        if (error) alertDialog(`As últimas alterações nos modelos não foram salvas. ${error}`);
        return false;
      }
      setPendingSaves(n => Math.max(0, n - 1));
      setSaveError(error);
      if (!error) savedModelsRef.current = next;
      return !error;
    });
  };

  // `fn` roda depois da confirmação: leia e.target antes de chamar, porque o React já terá restaurado o valor antigo do campo.
  // Devolve se a edição entrou na tela; não espera a gravação.
  const updateModel = async (fn: (current: ConfigModel) => ConfigModel): Promise<boolean> => {
    if (!model) return false;
    if (model.status === 'PUBLICADO') {
      const ok = await confirmDialog(
        `Este modelo está publicado (v${model.version}). Editá-lo fará com que ele volte para Rascunho (v${model.version + 1}) antes de salvar. Deseja continuar?`,
        { title: 'Editar modelo publicado', confirmLabel: 'Continuar' }
      );
      if (!ok) return false;
    }
    return persist(modelsRef.current.map(item => (item.id === model.id ? applyModelEdit(item, fn) : item))) !== null;
  };

  /**
   * Volta só o modelo aberto ao que está no banco, sem trocar de modelo nem fechar seções.
   * Edição não salva em outro modelo continua na tela, com o aviso. Exclusão que falhou volta para a lista.
   */
  const handleDiscard = async () => {
    if (!storeId) return;
    const currentId = model?.id;
    setLoading(true);
    let loaded: ConfigModel[];
    try {
      loaded = (await fetchStoreModels(storeId)) as ConfigModel[];
    } catch (error) {
      if (loadedStoreRef.current !== storeId) return;
      setLoading(false);
      alertDialog(`Não foi possível descartar as alterações. ${error instanceof Error ? error.message : 'Erro desconhecido.'}`);
      return;
    }
    if (loadedStoreRef.current !== storeId) return;
    const unsaved = modelsRef.current.filter(item => item.id !== currentId && !savedModelsRef.current.includes(item));
    const next = [
      ...loaded.map(item => unsaved.find(u => u.id === item.id) || item),
      ...unsaved.filter(u => !loaded.some(item => item.id === u.id)),
    ];
    savedModelsRef.current = loaded;
    showModels(next);
    setSaveError(unsaved.length > 0 ? `Ainda há alterações não salvas em: ${unsaved.map(item => item.name).join(', ')}.` : null);
    // Modelo novo que nunca foi gravado some ao descartar.
    if (!next.some(item => item.id === currentId)) selectModel(next[0]);
    setLoading(false);
  };

  const handleCreateModel = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newModelName.trim();
    if (!trimmed) return;
    const created: ConfigModel = {
      id: newCustomProductionId('model'),
      name: trimmed,
      description: '',
      version: 1,
      status: 'RASCUNHO',
      blocks: [],
    };
    if (!persist([...modelsRef.current, created])) return;
    selectModel(created);
    setNewModelName('');
    setShowNewModelForm(false);
  };

  const handleDuplicateModel = (source: ConfigModel) => {
    const cloned: ConfigModel = {
      ...JSON.parse(JSON.stringify(source)),
      id: newCustomProductionId('model'),
      name: `${source.name} (cópia)`,
      version: 1,
      status: 'RASCUNHO',
    };
    if (!persist([...modelsRef.current, cloned])) return;
    selectModel(cloned);
  };

  const handleDeleteModel = async (target: ConfigModel) => {
    const ok = await confirmDialog(`Excluir o modelo "${target.name}"? Pedidos antigos mantêm suas respostas salvas.`, { title: 'Excluir modelo' });
    if (!ok) return;
    const next = modelsRef.current.filter(m => m.id !== target.id);
    if (!persist(next, [target.id])) return;
    selectModel(next[0]);
  };

  const handleAddBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBlockName.trim();
    if (!model) return;
    if (!trimmed) {
      newBlockInputRef.current?.focus();
      return;
    }
    const block: ConfigBlock = { id: newCustomProductionId('block'), name: trimmed, fields: [], categories: [] };
    if (!(await updateModel(current => ({ ...current, blocks: [...current.blocks, block] })))) return;
    setNewBlockName('');
    scrollToBlockRef.current = block.id;
    openSection(block.id);
  };

  const handleDeleteBlock = (blockId: string) => {
    updateModel(current => ({ ...current, blocks: current.blocks.filter(b => b.id !== blockId) }));
  };

  const moveBlock = (index: number, direction: -1 | 1) => {
    if (!model) return;
    const target = index + direction;
    if (target < 0 || target >= model.blocks.length) return;
    updateModel(current => ({ ...current, blocks: moveItem(current.blocks, index, target) }));
  };

  const updateBlock = (blockId: string, fn: (block: ConfigBlock) => ConfigBlock) =>
    updateModel(current => ({ ...current, blocks: current.blocks.map(block => (block.id === blockId ? fn(block) : block)) }));

  const updateCategory = (blockId: string, categoryId: string, fn: (cat: ConfigCategory) => ConfigCategory) =>
    updateBlock(blockId, block => ({ ...block, categories: block.categories.map(cat => (cat.id === categoryId ? fn(cat) : cat)) }));

  const updateSubcategory = (
    blockId: string,
    categoryId: string,
    subId: string,
    fn: (sub: CustomProductionSubcategory) => CustomProductionSubcategory
  ) =>
    updateCategory(blockId, categoryId, cat => ({
      ...cat,
      subcategories: (cat.subcategories || []).map(sub => (sub.id === subId ? fn(sub) : sub)),
    }));

  const handleAddCategory = async (blockId: string, name: string) => {
    const created: ConfigCategory = { id: newCustomProductionId('category'), name, fields: [], checklist: [], subcategories: [] };
    const added = await updateBlock(blockId, block => ({ ...block, categories: [...block.categories, created] }));
    if (added) openSection(created.id);
    return added;
  };

  const handleDeleteCategory = (blockId: string, categoryId: string) =>
    updateBlock(blockId, block => ({ ...block, categories: block.categories.filter(c => c.id !== categoryId) }));

  const handleAddSubcategory = async (blockId: string, categoryId: string, name: string) => {
    const sub: CustomProductionSubcategory = { id: newCustomProductionId('sub'), name, fields: [], checklist: [] };
    const added = await updateCategory(blockId, categoryId, cat => ({ ...cat, subcategories: [...(cat.subcategories || []), sub] }));
    if (added) openSection(sub.id);
    return added;
  };

  const handleDeleteSubcategory = (blockId: string, categoryId: string, subId: string) =>
    updateCategory(blockId, categoryId, cat => ({ ...cat, subcategories: (cat.subcategories || []).filter(s => s.id !== subId) }));

  const handlePublish = async () => {
    if (!model) return;
    if (model.status === 'PUBLICADO') {
      alertDialog(`O modelo "${model.name}" já está publicado na versão ${model.version}.`);
      return;
    }
    const result = publishModel(model);
    if ('problems' in result) {
      alertDialog(result.problems[0]);
      return;
    }
    if (!(await persist(modelsRef.current.map(item => (item.id === model.id ? result.model : item))))) return;
    alertDialog(`Modelo "${result.model.name}" publicado com sucesso!`);
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-wine-900 dark:text-white">Modelos de produção sob medida</h3>
          <p className="text-sm text-wine-ink dark:text-slate-400">
            Configure os modelos da loja em blocos e campos. Categorias, subcategorias e checklists são opcionais.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span role="status" className="text-xs text-wine-ink dark:text-slate-400">{pendingSaves > 0 ? 'Salvando...' : ''}</span>
          <Button onClick={() => setShowNewModelForm(v => !v)} disabled={loading || !!loadError} className="gap-2 disabled:opacity-50">
            <Plus size={16} /> Novo modelo
          </Button>
        </div>
      </div>

      {saveError && (
        <div role="alert" className="p-4 rounded-lg border border-red-200 bg-red-50 dark:bg-red-900/20 dark:border-red-800 flex flex-wrap items-center gap-3 text-sm text-red-800 dark:text-red-200">
          <AlertCircle size={18} className="shrink-0" />
          <div className="flex-1 min-w-[180px]">
            <p className="font-bold">As alterações na tela não foram salvas</p>
            <p className="text-xs mt-1">{saveError}</p>
          </div>
          {/* Cópia da lista: a fila reaproveita o resultado quando recebe a mesma lista. */}
          <Button type="button" onClick={() => persist([...modelsRef.current])} disabled={loading || pendingSaves > 0}>Salvar de novo</Button>
          <Button type="button" variant="outline" onClick={handleDiscard} disabled={loading || pendingSaves > 0}>Descartar alterações</Button>
        </div>
      )}

      {showNewModelForm && !loading && !loadError && (
        <form onSubmit={handleCreateModel} className="flex flex-col sm:flex-row gap-2 p-3 rounded-lg border border-wine-200 dark:border-slate-600 bg-wine-50/60 dark:bg-slate-700/40">
          <div className="flex-1">
            <Input
              label="Nome do novo modelo"
              placeholder="Ex.: Sofá sob medida, Cozinha planejada..."
              value={newModelName}
              onChange={e => setNewModelName(e.target.value)}
              autoFocus
            />
          </div>
          <div className="flex items-end gap-2">
            <Button type="submit">Criar modelo</Button>
            <Button type="button" variant="outline" onClick={() => setShowNewModelForm(false)}>Cancelar</Button>
          </div>
        </form>
      )}

      {loading || loadError ? (
        <ModelsLoadStatus loading={loading} error={loadError} onRetry={() => setLoadAttempt(n => n + 1)} />
      ) : !model ? (
        <Card className="text-center py-8">
          <p className="text-sm font-semibold text-wine-900 dark:text-white">Nenhum modelo cadastrado.</p>
          <p className="text-xs text-wine-ink dark:text-slate-400 mt-1">Clique em &ldquo;Novo modelo&rdquo; para criar o primeiro roteiro da loja.</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[270px_1fr] gap-4">
          {/* Lista de modelos */}
          <Card className="h-fit space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-sm text-wine-900 dark:text-white">Modelos da loja</h4>
              <Badge color="blue">{models.length}</Badge>
            </div>
            <div className="space-y-2">
              {models.map(item => (
                <div
                  key={item.id}
                  className={`rounded-lg border p-2.5 transition-colors ${
                    item.id === model.id
                      ? 'border-wine-700 bg-wine-50 dark:bg-slate-700 dark:border-wine-500'
                      : 'border-wine-100 dark:border-slate-700 hover:bg-wine-50/50 dark:hover:bg-slate-700/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectModel(item)}
                    className="w-full text-left"
                  >
                    <span className="block text-sm font-semibold text-wine-900 dark:text-white">{item.name}</span>
                    <span className="text-[11px] text-wine-ink dark:text-slate-400">
                      v{item.version} · {item.status === 'PUBLICADO' ? 'Publicado' : 'Rascunho'} · {item.blocks.length} bloco(s)
                    </span>
                  </button>
                  <div className="flex gap-2 mt-2 pt-1.5 border-t border-wine-100/80 dark:border-slate-600/60">
                    <button
                      type="button"
                      onClick={() => handleDuplicateModel(item)}
                      className="text-[11px] text-wine-700 dark:text-slate-300 hover:underline flex items-center gap-1"
                    >
                      <Copy size={11} /> Duplicar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteModel(item)}
                      className="text-[11px] text-red-600 dark:text-red-400 hover:underline flex items-center gap-1 ml-auto"
                    >
                      <Trash2 size={11} /> Excluir
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Editor do modelo */}
          <Card className="space-y-5">
            <div className="flex flex-col 2xl:flex-row 2xl:items-end justify-between gap-3 border-b border-wine-100 dark:border-slate-700 pb-4">
              <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-3">
                <Input
                  label="Nome do modelo"
                  value={model.name}
                  onChange={e => {
                    const name = e.target.value;
                    updateModel(current => ({ ...current, name }));
                  }}
                />
                <Input
                  label="Descrição (opcional)"
                  placeholder="Orientação rápida para vendedores e produção"
                  value={model.description}
                  onChange={e => {
                    const description = e.target.value;
                    updateModel(current => ({ ...current, description }));
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge color={model.status === 'PUBLICADO' ? 'green' : 'yellow'}>
                  {model.status === 'PUBLICADO' ? `Publicado v${model.version}` : `Rascunho v${model.version}`}
                </Badge>
                <Button variant="outline" size="sm" onClick={() => { setPreviewAnswers({}); setShowPreviewModal(true); }} className="gap-1">
                  <Eye size={14} /> Pré-visualizar
                </Button>
                <Button size="sm" onClick={handlePublish} className="gap-1">
                  <CheckCircle2 size={14} /> Publicar versão
                </Button>
              </div>
            </div>

            {/* Novo bloco: ação principal, acima da estrutura */}
            <form
              onSubmit={handleAddBlock}
              className="mt-5 flex flex-col sm:flex-row gap-2 p-3 rounded-lg border-2 border-dashed border-wine-300 dark:border-slate-500 bg-wine-50 dark:bg-slate-700/50"
            >
              <input
                ref={newBlockInputRef}
                className={`${SMALL_INPUT} flex-1 min-w-0 !py-2.5`}
                placeholder="Nome do novo bloco (ex.: Briefing, Medidas, Acabamento)..."
                value={newBlockName}
                onChange={e => setNewBlockName(e.target.value)}
              />
              <Button type="submit" className="!px-6 !py-2.5 font-bold">
                <Plus size={18} /> Novo bloco
              </Button>
            </form>

            {/* Estrutura: cada nível fica dentro do anterior */}
            <div className="mt-6 space-y-5">
              <h4 className="text-sm font-bold text-wine-900 dark:text-white flex items-center gap-1.5">
                <Layers size={15} /> Estrutura do modelo
              </h4>

              {model.blocks.length === 0 && (
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Nenhum bloco ainda. Escreva um nome acima e clique em &ldquo;Novo bloco&rdquo;.
                </p>
              )}

              {model.blocks.map((block, index) => {
                const blockFields = block.fields || [];
                const blockOpen = openSections.has(block.id);
                return (
                  <section
                    key={block.id}
                    id={`bloco-${block.id}`}
                    aria-label={`Bloco ${block.name}`}
                    className="rounded-xl border-2 border-wine-900 dark:border-slate-500 overflow-hidden"
                  >
                    <div className="flex items-center gap-1 bg-wine-900 dark:bg-wine-solid text-white px-3 py-2">
                      <Layers size={17} className="shrink-0 mr-1" />
                      <input
                        aria-label="Nome do bloco"
                        className="flex-1 min-w-0 px-1.5 py-1 rounded font-bold text-base bg-transparent text-white outline-none hover:bg-white/10 focus:bg-white/10 focus:ring-2 focus:ring-white/70"
                        value={block.name}
                        onChange={e => {
                          const name = e.target.value;
                          updateBlock(block.id, b => ({ ...b, name }));
                        }}
                      />
                      <button type="button" title="Mover bloco para cima" disabled={index === 0} onClick={() => moveBlock(index, -1)} className="p-1.5 rounded hover:bg-white/20 disabled:opacity-40">
                        <ArrowUp size={16} />
                      </button>
                      <button type="button" title="Mover bloco para baixo" disabled={index === model.blocks.length - 1} onClick={() => moveBlock(index, 1)} className="p-1.5 rounded hover:bg-white/20 disabled:opacity-40">
                        <ArrowDown size={16} />
                      </button>
                      <button type="button" title="Excluir bloco" onClick={() => handleDeleteBlock(block.id)} className="p-1.5 rounded hover:bg-white/20">
                        <Trash2 size={16} />
                      </button>
                    </div>

                    <div className="p-3 sm:p-4 sm:pl-6 space-y-3 bg-white dark:bg-slate-800">
                      <div className="rounded-lg border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/30">
                        <div className="flex items-center px-3 py-1.5">
                          <ToggleHeader
                            open={blockOpen}
                            onToggle={() => toggleSection(block.id)}
                            controls={`secao-${block.id}`}
                            title="Campos do bloco"
                            titleClassName="text-sm font-semibold text-slate-800 dark:text-slate-100"
                            summary={`${contentSummary(blockFields.length, 0, 0)} sem categoria`}
                          />
                        </div>
                        <div id={`secao-${block.id}`} hidden={!blockOpen} className="px-3 pb-3 sm:pl-9">
                          {blockOpen && (
                            <FieldsEditor
                              name={block.name}
                              fields={blockFields}
                              onChange={fn => updateBlock(block.id, b => ({ ...b, fields: fn(b.fields || []) }))}
                            />
                          )}
                        </div>
                      </div>

                      {block.categories.map(cat => {
                        const subcategories = cat.subcategories || [];
                        const catOpen = openSections.has(cat.id);
                        return (
                          <div key={cat.id} className="rounded-lg border border-wine-200 dark:border-slate-600 border-l-4 border-l-wine-600 dark:border-l-wine-400 overflow-hidden">
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-wine-100 dark:bg-slate-700">
                              <ToggleHeader
                                open={catOpen}
                                onToggle={() => toggleSection(cat.id)}
                                controls={`secao-${cat.id}`}
                                title={cat.name}
                                summary={contentSummary(cat.fields.length, subcategories.length, cat.checklist.length)}
                              />
                              <button
                                type="button"
                                title="Excluir categoria"
                                onClick={() => handleDeleteCategory(block.id, cat.id)}
                                className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:text-red-600"
                              >
                                <Trash2 size={15} />
                              </button>
                            </div>

                            <div id={`secao-${cat.id}`} hidden={!catOpen} className="p-3 sm:pl-9 space-y-4 bg-wine-50/40 dark:bg-slate-800">
                              {catOpen && (
                                <>
                                  <FieldsEditor
                                    name={cat.name}
                                    fields={cat.fields}
                                    onChange={fn => updateCategory(block.id, cat.id, c => ({ ...c, fields: fn(c.fields) }))}
                                  />

                                  <div className="space-y-2 pt-3 border-t border-dashed border-slate-300 dark:border-slate-600">
                                    <p className="text-xs font-bold text-slate-700 dark:text-slate-200">Subcategorias</p>
                                    {subcategories.map(sub => {
                                      const subOpen = openSections.has(sub.id);
                                      return (
                                        <div key={sub.id} className="rounded-lg border border-slate-300 dark:border-slate-600 border-l-4 border-l-slate-400 dark:border-l-slate-400 overflow-hidden">
                                          <div className="flex items-center gap-2 px-3 py-1 bg-slate-100 dark:bg-slate-700/60">
                                            <ToggleHeader
                                              open={subOpen}
                                              onToggle={() => toggleSection(sub.id)}
                                              controls={`secao-${sub.id}`}
                                              title={sub.name}
                                              titleClassName="text-sm font-semibold text-slate-800 dark:text-slate-100"
                                              summary={contentSummary(sub.fields.length, 0, sub.checklist.length)}
                                              icon={<FolderTree size={14} className="shrink-0 text-slate-600 dark:text-slate-300" />}
                                            />
                                            <button
                                              type="button"
                                              title={`Excluir subcategoria ${sub.name}`}
                                              onClick={() => handleDeleteSubcategory(block.id, cat.id, sub.id)}
                                              className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:text-red-600"
                                            >
                                              <Trash2 size={15} />
                                            </button>
                                          </div>
                                          <div id={`secao-${sub.id}`} hidden={!subOpen} className="p-3 sm:pl-9 space-y-4 bg-white dark:bg-slate-800">
                                            {subOpen && (
                                              <>
                                                <FieldsEditor
                                                  name={sub.name}
                                                  fields={sub.fields}
                                                  onChange={fn => updateSubcategory(block.id, cat.id, sub.id, s => ({ ...s, fields: fn(s.fields) }))}
                                                />
                                                <ChecklistEditor
                                                  name={sub.name}
                                                  items={sub.checklist}
                                                  onChange={fn => updateSubcategory(block.id, cat.id, sub.id, s => ({ ...s, checklist: fn(s.checklist) }))}
                                                />
                                              </>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                    <AddByName
                                      placeholder="Nova subcategoria (ex.: Braço, Assento, Encosto)..."
                                      buttonLabel="+ Subcategoria"
                                      onAdd={name => handleAddSubcategory(block.id, cat.id, name)}
                                    />
                                  </div>

                                  <ChecklistEditor
                                    name={cat.name}
                                    items={cat.checklist}
                                    onChange={fn => updateCategory(block.id, cat.id, c => ({ ...c, checklist: fn(c.checklist) }))}
                                  />
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      <AddByName
                        placeholder="Nova categoria neste bloco (opcional)..."
                        buttonLabel="+ Categoria"
                        onAdd={name => handleAddCategory(block.id, name)}
                      />
                    </div>
                  </section>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      {/* Preview no padrão visual da Ordem de Serviço */}
      <Modal isOpen={showPreviewModal} onClose={() => setShowPreviewModal(false)} title={model ? `Pré-visualização: ${model.name}` : 'Pré-visualização'}>
        {model && (
          <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
            <ModelFieldsRenderer
              model={model}
              answers={previewAnswers}
              onChange={(key, val) => setPreviewAnswers(prev => ({ ...prev, [key]: val }))}
            />
            <div className="flex justify-end pt-2 border-t border-wine-100 dark:border-slate-700">
              <Button onClick={() => setShowPreviewModal(false)}>Fechar pré-visualização</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

// --- Fluxo de Nova produção (Produção sob medida) ---
type CustomProductionFlowProps = {
  customers: { id: string; name: string; phone?: string }[];
  saving?: boolean;
  onCancel: () => void;
  onSubmit: (payload: {
    customerName: string;
    customerPhone: string;
    itemName: string;
    deadline: string;
    totalValue: string;
    downPayment: string;
    model: ConfigModel;
    answers: CustomProductionAnswers;
    files: File[];
  }) => Promise<void>;
};

export const CustomProductionFlow: React.FC<CustomProductionFlowProps> = ({ customers, saving = false, onCancel, onSubmit }) => {
  const { activeStore } = useStore();
  const { models: storeModels, loading, error: loadError, reload } = useCustomProductionModels(activeStore?.id);
  const models = useMemo(() => (storeModels as ConfigModel[]).filter(item => item.status === 'PUBLICADO'), [storeModels]);
  const [modelId, setModelId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [itemName, setItemName] = useState('');
  const [deadline, setDeadline] = useState('');
  const [totalValue, setTotalValue] = useState('');
  const [downPayment, setDownPayment] = useState('');
  const [answers, setAnswers] = useState<CustomProductionAnswers>({});
  const [files, setFiles] = useState<File[]>([]);

  useEffect(() => {
    setModelId('');
    setAnswers({});
    setFiles([]);
  }, [activeStore?.id]);

  const model = models.find(item => item.id === modelId);
  const requiredFields = useMemo(() => collectRequiredFields(model), [model]);
  const canSubmit =
    !!model &&
    !!customerName.trim() &&
    !!itemName.trim() &&
    requiredFields.every(field => isAnswerFilled(field, answers[field.id]));

  if (!model) {
    return (
      <div className="space-y-4">
        <div className="p-3 rounded-lg bg-wine-50 dark:bg-slate-700/50 border border-wine-100 dark:border-slate-600">
          <p className="font-bold text-wine-900 dark:text-white">1. Escolha um modelo da loja</p>
          <p className="text-xs text-wine-ink dark:text-slate-300 mt-1">
            Os blocos, campos e checklists serão carregados a partir do modelo publicado.
          </p>
        </div>

        <div className="grid gap-3">
          {models.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setModelId(item.id);
                setAnswers({});
              }}
              className="text-left p-4 rounded-lg border border-wine-100 dark:border-slate-600 hover:border-wine-600 hover:bg-wine-50 dark:hover:bg-slate-700 transition-colors"
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-wine-900 dark:text-white">{item.name}</span>
                <Badge color="green">v{item.version}</Badge>
              </div>
              {item.description && <p className="text-xs text-wine-ink dark:text-slate-300 mt-1">{item.description}</p>}
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1">{item.blocks.length} bloco(s)</span>
            </button>
          ))}

          <ModelsLoadStatus loading={loading} error={loadError} onRetry={reload} />
          {!loading && !loadError && models.length === 0 && (
            <div className="p-4 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-800 flex items-start gap-3">
              <AlertCircle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-sm text-amber-900 dark:text-amber-200">
                <p className="font-bold">Ainda não há modelos disponíveis</p>
                <p className="text-xs mt-1">Crie e publique um modelo em Configurações &gt; Produção sob medida antes de iniciar uma nova produção.</p>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <Button variant="outline" onClick={onCancel}>Cancelar</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-h-[78vh] overflow-y-auto pr-1 custom-scrollbar">
      <div className="flex items-center justify-between p-3 rounded-lg bg-wine-50 dark:bg-slate-700/50 border border-wine-100 dark:border-slate-600">
        <div>
          <p className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">Modelo selecionado</p>
          <p className="font-bold text-wine-900 dark:text-white">
            {model.name} <span className="text-xs font-normal text-slate-500">v{model.version}</span>
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setModelId('')}>Trocar modelo</Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <Input
            label="Cliente *"
            list="custom-flow-customers"
            value={customerName}
            onChange={e => {
              setCustomerName(e.target.value);
              const found = customers.find(item => item.name === e.target.value);
              if (found) setCustomerPhone(found.phone || '');
            }}
          />
          <datalist id="custom-flow-customers">
            {customers.map(item => <option key={item.id} value={item.name} />)}
          </datalist>
        </div>
        <Input label="Telefone" value={customerPhone} onChange={e => setCustomerPhone(e.target.value)} />
        <Input label="Item sob medida *" value={itemName} onChange={e => setItemName(e.target.value)} placeholder="Ex.: Cozinha da Casa Oliveira" />
        <Input label="Prazo" type="date" value={deadline} onChange={e => setDeadline(e.target.value)} />
        <Input label="Valor total (R$)" inputMode="decimal" value={totalValue} onChange={e => setTotalValue(e.target.value)} />
        <Input label="Sinal pago (R$)" inputMode="decimal" value={downPayment} onChange={e => setDownPayment(e.target.value)} />
      </div>

      <ModelFieldsRenderer
        model={model}
        answers={answers}
        onChange={(key, val) => setAnswers(prev => ({ ...prev, [key]: val }))}
      />

      <div>
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">Fotos e anexos</label>
        <input
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={e => setFiles(Array.from(e.target.files || []))}
          className="text-sm"
        />
      </div>

      <div className="flex justify-end gap-2 pt-2 border-t border-wine-100 dark:border-slate-700">
        <Button variant="outline" onClick={onCancel} disabled={saving}>Cancelar</Button>
        <Button
          disabled={!canSubmit || saving}
          onClick={() => {
            if (saving) return;
            onSubmit({ customerName, customerPhone, itemName, deadline, totalValue, downPayment, model, answers, files });
          }}
        >
          {saving ? 'Criando...' : 'Criar ordem'}
        </Button>
      </div>
    </div>
  );
};
