// Fila de cadastros públicos (migração 090). O banco confere admin e regras em cada chamada.
import { supabase } from './supabase';
import { friendlyDbError, isMissingFunction } from './adminApi';

export type SignupStatus = 'pending' | 'approved' | 'refused';

export interface SignupRequestRow {
  id: string;
  fullName: string | null;
  email: string;
  storeName: string;
  createdAt: Date;
  /** A conta já participa de outra loja (ex.: vendedor): aprovar pede confirmação extra. */
  memberElsewhere: boolean;
}

export interface MySignupRequest { status: SignupStatus; storeName: string; createdAt: Date }

export interface ApproveSignupInput {
  plan: string;
  mode: 'trial' | 'paid';
  days?: number;
  confirmMember?: boolean;
}

const fail = (error: any): never => { throw new Error(friendlyDbError(String(error?.message || 'Falha ao falar com o servidor.'))); };

/** Pendentes, mais antigos primeiro. null = banco ainda sem a migração 090. */
export async function listSignupRequests(): Promise<SignupRequestRow[] | null> {
  const { data, error } = await supabase.rpc('admin_list_signup_requests');
  if (error) return isMissingFunction(error) ? null : fail(error);
  return (data || []).map((r: any) => ({
    id: r.id,
    fullName: r.full_name ?? null,
    email: r.email,
    storeName: r.store_name,
    createdAt: new Date(r.created_at),
    memberElsewhere: !!r.member_elsewhere,
  }));
}

export async function approveSignup(id: string, input: ApproveSignupInput): Promise<string> {
  const { data, error } = await supabase.rpc('admin_approve_signup', {
    p_request: id,
    p_plan: input.plan,
    p_mode: input.mode,
    p_days: input.mode === 'paid' ? input.days ?? null : null,
    p_confirm_member: !!input.confirmMember,
  });
  if (error) fail(error);
  return (data as any)?.store_id;
}

export async function refuseSignup(id: string): Promise<void> {
  const { error } = await supabase.rpc('admin_refuse_signup', { p_request: id });
  if (error) fail(error);
}

/** Novo pedido da própria conta depois de recusada (migração 092 libera o pedido). */
export async function sendSignupAgain(storeName: string): Promise<void> {
  const { error } = await supabase.rpc('start_self_trial', { p_name: storeName });
  if (error) fail(error);
}

/** Pedido da própria conta (tela de espera). null = sem pedido ou banco sem a 090. */
export async function mySignupRequest(): Promise<MySignupRequest | null> {
  const { data, error } = await supabase.rpc('my_signup_request');
  if (error) return null;
  const r = Array.isArray(data) ? data[0] : data;
  return r ? { status: r.status, storeName: r.store_name, createdAt: new Date(r.created_at) } : null;
}
