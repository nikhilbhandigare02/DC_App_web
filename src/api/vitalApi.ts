/** Ported from `lib/repository/vital_repository.dart` — backs the Vitals form (`api/Vital/*`). */

import { apiPostEncryptedSession } from '../lib/apiClient';
import { pick, pickString } from '../utils/pick';

export const GET_VITALS_ENDPOINT = 'api/Vital/GetVitals';
export const SAVE_VITALS_ENDPOINT = 'api/Vital/SaveVitals';

/** One question of `tbl_vital_master`. */
export interface VitalItem {
  id: number;
  question: string;
  answer: string;
}

const LOAD_FAILURE = 'Could not load the vitals form. Please try again.';

/** Questions from `tbl_vital_master` — the same list for every appointment, so no id is sent. */
export async function getVitals(): Promise<VitalItem[]> {
  const response = await apiPostEncryptedSession<Record<string, unknown>>(GET_VITALS_ENDPOINT, {});

  if (!response || typeof response !== 'object') throw new Error(LOAD_FAILURE);
  if (pick<boolean>(response, 'Success', 'success') === false) {
    throw new Error(pickString(response, 'Message', 'message') || LOAD_FAILURE);
  }

  const data = pick<unknown[]>(response, 'Data', 'data');
  if (!Array.isArray(data)) return [];
  return data
    .filter((row): row is Record<string, unknown> => !!row && typeof row === 'object')
    .map((row) => ({
      id: Number(pick(row, 'VitalMastId', 'vitalMastId', 'vital_mast_id')) || 0,
      question: pickString(row, 'Question', 'question'),
      answer: '',
    }))
    .filter((item) => item.id > 0);
}

/** `answers` maps a `vital_mast_id` to its answer; an empty answer clears the value saved earlier. */
export async function saveVitals(params: {
  caseId: number;
  appointmentId: number;
  answers: Record<number, string>;
}): Promise<void> {
  const response = await apiPostEncryptedSession<Record<string, unknown>>(SAVE_VITALS_ENDPOINT, {
    CaseId: params.caseId,
    AppointmentId: params.appointmentId,
    Answers: Object.entries(params.answers).map(([id, answer]) => ({ VitalMastId: Number(id), Answer: answer })),
  });

  if (response && typeof response === 'object' && pick<boolean>(response, 'Success', 'success') === false) {
    throw new Error(pickString(response, 'Message', 'message') || 'Could not save the vitals. Please try again.');
  }
}
