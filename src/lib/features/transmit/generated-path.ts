import { admitTx, type Admission, type AdmissionInput } from '../../safety/admission';
import type { TxPath } from '../../safety/tx-profile';

export type GeneratedTxPath = 'aprs' | 'sstv';
export type GeneratedTxAdmission = AdmissionInput;

export function supportsModemMode(path: GeneratedTxPath, mode: string | undefined): boolean {
  const fm = mode === 'FM' || mode === 'FM-N' || mode === 'DATA-FM';
  if (path === 'aprs') return fm;
  return fm || mode === 'USB' || mode === 'LSB' || mode === 'DATA-U' || mode === 'DATA-L';
}

/** Use the shared live admission policy, including station binding and current radio limits. */
export function admitGeneratedTx(input: GeneratedTxAdmission, path: GeneratedTxPath): Admission {
  const admission = admitTx(input, path satisfies TxPath);
  if (!admission.allowed) return admission;
  if (input.profile?.paths[path]?.audio !== 'generator') return { allowed: false, reason: 'path-unaccepted' };
  return admission;
}
