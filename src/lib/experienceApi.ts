import type { FeedbackInput, FeedbackRow, FeedbackSummary, MyFeedback } from '../shared/experienceFeedback';
import type { AccountType } from '../shared/onboarding';
import { adminApi } from './adminApi';
import { downloadAsAdmin } from './orgApplicationApi';
import { api } from './storageService';

let mine: Promise<MyFeedback> | null = null;
export const experienceApi = {
  /** Shared by every place that may ask, so one visit makes one request. */
  mine: (fresh = false) => {
    if (fresh || !mine) {
      mine = api<MyFeedback>('/experience');
      mine.catch(() => (mine = null));
    }
    return mine;
  },
  send: async (body: Partial<FeedbackInput>) => {
    const r = await api<{ id: string }>('/experience', { method: 'POST', body });
    mine = null;
    return r;
  },
  result: (body: { verificationId: string; helpful: boolean; comment?: string }) => {
    mine = null;
    return api('/experience/result', { method: 'POST', body });
  },
  resultAsked: () => {
    mine = null;
    return api('/experience/result/asked', { method: 'POST' }).catch(() => {}); // asked again later, no harm
  },
  prompt: (action: 'shown' | 'dismissed') => api<{ show: boolean }>('/experience/prompt', { method: 'POST', body: { action } }),
};

export type AdminExperience = FeedbackRow & { id: string; status: 'new' | 'reviewed'; email: string | null };
export interface ResultFeedbackTotals { yes: number; no: number; comments: Array<{ helpful: boolean; comment: string; type: string; createdAtIso: string }> }
export interface PromptTotals {
  eligible: number; displays: number; shown: number; dismissed: number; submitted: number; averageHours: number | null;
  byType: Array<{ accountType: AccountType; eligible: number; shown: number; submitted: number }>;
}
const qs = (q: Record<string, string | number>) => new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)])).toString();

export const adminExperienceApi = {
  list: (q: Record<string, string | number>) => adminApi<{ feedback: AdminExperience[]; total: number; limit: number; offset: number }>(`/experience?${qs(q)}`),
  summary: (q: Record<string, string | number>) => adminApi<{ summary: FeedbackSummary; matching: number; results: ResultFeedbackTotals; prompts: PromptTotals }>(`/experience/summary?${qs(q)}`),
  setStatus: (id: string, status: 'new' | 'reviewed') => adminApi(`/experience/${id}`, { method: 'PATCH', body: { status } }),
  export: (q: Record<string, string | number>) => downloadAsAdmin(`/api/admin/experience/export?${qs(q)}`, 'chekueit-feedback.csv'),
};
