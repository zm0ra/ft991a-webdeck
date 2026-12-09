import { admitRetune, admitTx, type Admission, type AdmissionInput, type DenialReason } from './admission';
import { freshObservation, sameBinding, sameRadioConfiguration, type AudioReadiness, type RadioObservation, type StationBinding, type TxPath, type TxProfile } from './tx-profile';

export type TxPhase = 'disconnected' | 'rx-locked' | 'arming' | 'tx-requested' | 'tx-observed' | 'stopping' | 'stop-unconfirmed';
export interface TxIntent { readonly epoch: string; readonly generation: string; readonly path: TxPath }
export interface RadioReadRequest { epoch: string; queryId: string }
export interface TxCommand { kind: 'on' | 'off'; epoch: string; path: TxPath; intent: TxIntent }
export interface Submission { stage: 'submitted' | 'cancelled-before-submit' | 'refused-before-submit' | 'unknown' }
export interface TxEffects {
  readRadio(request: RadioReadRequest): Promise<RadioObservation | null>;
  /** Must call canSubmit synchronously immediately before the one writer writes. */
  submit(command: TxCommand, canSubmit: () => boolean): Promise<Submission>;
  /** A synchronous local sample gate, not RF proof or a device operation. */
  gate(open: boolean, target: TxIntent | null): void;
}
export interface TxOutcome { status: 'denied' | 'cancelled' | 'submitted' | 'rx-reported' | 'stop-unconfirmed' | 'no-own-target'; reason?: DenialReason | 'submission-unknown' | 'readback-unavailable' }
export interface TxSnapshot {
  phase: TxPhase; epoch: string | null; inhibited: boolean; profileAccepted: boolean;
  intent: TxIntent | null; ownedTarget: TxIntent | null; submitted: TxIntent | null;
  observed: RadioObservation | null; stopUnconfirmed: boolean; gateOpen: boolean; gateFailed: boolean;
  voxPhase: 'unknown' | 'disarmed' | 'arm-requested' | 'armed-rx' | 'triggered-tx' | 'disarming';
}
interface OwnedAttempt { target: TxIntent; admitted: boolean }
interface StopAttempt { revision: bigint; target: TxIntent }

/** One local owner and one owning intent. All device IO is injected.
 *
 * Cancellation retires local permission before awaiting the writer. A transport
 * outcome is never a radio ACK. Only a matching query after OFF and draining all
 * earlier submitted calls can settle this local STOP fence. It is not RF proof.
 */
export class TxMachine {
  private readonly effects: TxEffects;
  private readonly now: () => number;
  private epoch: string | null = null;
  private binding: StationBinding | null = null;
  private owner = false;
  private profile: TxProfile | null = null;
  private confirmedProfile = false;
  private audio: AudioReadiness = { microphone: false, txOutput: false, generator: false };
  private radio: RadioObservation | null = null;
  private phase: TxPhase = 'disconnected';
  private inhibited = false;
  private generation = 0n;
  private revision = 0n;
  private query = 0n;
  private intent: TxIntent | null = null;
  private owned: OwnedAttempt | null = null;
  private submitted: TxIntent | null = null;
  private stopping: StopAttempt | null = null;
  private unknown = false;
  private explicitRecoveryRequired = false;
  private gateOpen = false;
  private gateFailed = false;
  private inFlight = new Set<Promise<Submission>>();

  constructor(options: { effects: TxEffects; now: () => number }) {
    this.effects = options.effects; this.now = options.now;
  }

  connect(epoch: string, binding: StationBinding, ownsPort = false): void {
    if (!epoch || epoch === this.epoch) throw new Error('A new connection epoch is required.');
    const retained = this.unknown || this.owned?.admitted || this.inFlight.size > 0;
    this.closeGate(); this.revision++; this.intent = null;
    this.epoch = epoch; this.binding = { ...binding }; this.owner = ownsPort;
    this.profile = null; this.confirmedProfile = false; this.radio = null;
    this.submitted = null; this.stopping = null;
    this.unknown = !!retained;
    if (!retained) this.owned = null;
    this.phase = this.unknown ? 'stop-unconfirmed' : 'rx-locked';
  }

  /** Explicit current-session operator confirmation, never automatic JSON import. */
  setProfile(profile: TxProfile | null, confirmation?: { origin: 'operator-confirmed'; epoch: string }): boolean {
    this.revision++;
    this.confirmedProfile = !!profile && confirmation?.origin === 'operator-confirmed'
      && confirmation.epoch === this.epoch && this.owner && profile.status === 'accepted'
      && sameBinding(profile.binding, this.binding);
    this.profile = this.confirmedProfile && profile ? structuredClone(profile) : null;
    if (this.owned?.admitted) void this.fault('profile-changed');
    return this.confirmedProfile;
  }

  setAudio(audio: AudioReadiness): void {
    this.audio = { ...audio }; this.revision++;
    const target = this.owned?.target;
    if (target && this.owned?.admitted) {
      const required = this.profile?.paths[target.path]?.audio;
      if ((target.path === 'voice' || required === 'voice') && (!audio.microphone || !audio.txOutput)
          || (target.path === 'aprs' || target.path === 'sstv' || required === 'generator') && (!audio.generator || !audio.txOutput)) void this.fault('audio-unavailable');
    }
  }

  observeRadio(value: RadioObservation): void {
    if (!this.epoch || value.epoch !== this.epoch || !Number.isFinite(value.receivedAtMs)
        || value.receivedAtMs > this.now() || (this.radio && value.receivedAtMs < this.radio.receivedAtMs)) return;
    if (this.radio && !sameRadioConfiguration(this.radio, value)) this.revision++;
    this.radio = { ...value };
    if (this.intent && value.ptt === true) this.phase = 'tx-observed';
  }

  canRetune(maxAgeMs = this.profile?.maxObservationAgeMs ?? 0): Admission {
    return admitRetune(this.input(), maxAgeMs);
  }

  async requestOn(path: TxPath): Promise<TxOutcome> {
    const admitted = admitTx(this.input(), path);
    if (!admitted.allowed) return { status: 'denied', reason: admitted.reason };
    const target: TxIntent = Object.freeze({ epoch: this.epoch!, generation: String(++this.generation), path });
    const initialRadio = this.radio && { ...this.radio };
    const revision = this.revision;
    this.intent = target; this.owned = { target, admitted: false }; this.phase = 'arming';
    const query = this.readRequest(target.epoch);
    const queryStartedAt = this.now();
    let readback: RadioObservation | null;
    try { readback = await this.effects.readRadio(query); } catch { readback = null; }
    if (!this.current(target) || this.revision !== revision) return this.cancelUnsubmitted(target);
    if (!this.matchesQuery(readback, query) || readback!.receivedAtMs < queryStartedAt || !freshObservation(readback, target.epoch, this.now(), this.profile?.maxObservationAgeMs ?? 0) || !sameRadioConfiguration(initialRadio, readback)) return this.cancelUnsubmitted(target, 'radio-unknown');
    this.observeRadio(readback!);
    const current = () => this.current(target) && this.revision === revision && admitTx(this.input(false), path).allowed;
    if (!current()) return this.cancelUnsubmitted(target, 'context-changed');
    const result = await this.submit({ kind: 'on', epoch: target.epoch, path, intent: target }, () => {
      if (!current()) return false;
      this.owned!.admitted = true;
      return true;
    });
    if (!this.current(target)) return { status: 'cancelled' };
    if (result.stage === 'cancelled-before-submit' || result.stage === 'refused-before-submit') {
      if (this.owned) this.owned.admitted = false;
      return this.cancelUnsubmitted(target, undefined, result.stage === 'refused-before-submit');
    }
    if (result.stage === 'unknown' || !this.owned?.admitted) {
      this.owned!.admitted = true; this.explicitRecoveryRequired = true;
      return this.stopTarget(target, true);
    }
    this.submitted = target; this.phase = 'tx-requested';
    const audio = this.profile?.paths[path]?.audio;
    this.gateOpen = audio === 'voice' || audio === 'generator';
    if (this.gateOpen) {
      try { this.effects.gate(true, target); }
      catch { this.gateFailed = true; this.explicitRecoveryRequired = true; return this.stopTarget(target, true); }
    }
    return { status: 'submitted' };
  }

  stop(captured?: TxIntent): Promise<TxOutcome> {
    const target = captured ?? this.owned?.target;
    if (!target) { this.closeGate(); return Promise.resolve({ status: this.unknown || this.gateFailed ? 'stop-unconfirmed' : 'no-own-target' }); }
    if (!this.sameTarget(target, this.owned?.target) || target.epoch !== this.epoch) return Promise.resolve({ status: 'cancelled' });
    return this.stopTarget(target, false);
  }

  async setInhibit(inhibited: boolean): Promise<TxOutcome> {
    if (inhibited === this.inhibited) return { status: this.unknown ? 'stop-unconfirmed' : 'no-own-target' };
    this.inhibited = inhibited; this.revision++;
    if (inhibited) return this.stop();
    return { status: this.unknown ? 'stop-unconfirmed' : 'no-own-target' };
  }

  fault(_reason: string, captured: TxIntent | null = this.owned?.target ?? null): Promise<TxOutcome> {
    if (!captured) return Promise.resolve({ status: 'no-own-target' });
    if (!this.sameTarget(captured, this.owned?.target) || captured.epoch !== this.epoch) return Promise.resolve({ status: 'cancelled' });
    this.explicitRecoveryRequired = true;
    return this.stopTarget(captured, true);
  }

  async disconnect(capturedEpoch = this.epoch): Promise<TxOutcome> {
    if (capturedEpoch !== this.epoch) return { status: 'cancelled' };
    this.owner = false; this.revision++; this.closeGate();
    const result = await this.fault('disconnect');
    if (this.epoch !== capturedEpoch) return result;
    this.closeGate(); this.revision++; this.intent = null;
    this.epoch = null; this.binding = null; this.profile = null; this.confirmedProfile = false; this.radio = null;
    this.phase = this.unknown ? 'stop-unconfirmed' : 'disconnected';
    return result;
  }

  snapshot(): TxSnapshot {
    const r = this.radio;
    const voxPhase = this.stopping ? 'disarming' : this.intent?.path === 'vox'
      ? r?.vox === true ? r.ptt === true ? 'triggered-tx' : 'armed-rx' : 'arm-requested'
      : r?.vox === false && r.ptt === false ? 'disarmed' : 'unknown';
    return Object.freeze({ phase: this.phase, epoch: this.epoch, inhibited: this.inhibited,
      profileAccepted: this.confirmedProfile, intent: this.intent, ownedTarget: this.owned?.target ?? null,
      submitted: this.submitted, observed: r ? Object.freeze({ ...r }) : null,
      stopUnconfirmed: this.unknown || this.gateFailed, gateOpen: this.gateOpen, gateFailed: this.gateFailed, voxPhase });
  }

  private async stopTarget(target: TxIntent, automatic: boolean): Promise<TxOutcome> {
    if (!this.sameTarget(target, this.owned?.target) || target.epoch !== this.epoch) return { status: 'cancelled' };
    this.revision++; this.intent = null; this.closeGate();
    if (!this.owned?.admitted) {
      this.owned = null; this.submitted = null; this.phase = 'rx-locked';
      return { status: 'cancelled' };
    }
    const ticket: StopAttempt = { target, revision: this.revision };
    this.stopping = ticket; this.unknown = true; this.phase = 'stopping';
    const current = () => this.stopping === ticket && this.epoch === target.epoch && this.sameTarget(target, this.owned?.target);
    const result = await this.submit({ kind: 'off', epoch: target.epoch, path: target.path, intent: target }, current);
    if (!current()) return { status: 'cancelled' };
    if (result.stage !== 'submitted') return this.unconfirmed(ticket);
    // OFF priority does not preempt an earlier admitted UART write.
    await Promise.allSettled([...this.inFlight]);
    if (!current()) return { status: 'cancelled' };
    const query = this.readRequest(target.epoch);
    const proofStartedAt = this.now();
    let proof: RadioObservation | null;
    try { proof = await this.effects.readRadio(query); } catch { proof = null; }
    if (!current()) return { status: 'cancelled' };
    if (this.gateFailed || !this.matchesQuery(proof, query) || proof!.receivedAtMs < proofStartedAt || !freshObservation(proof, target.epoch, this.now(), this.profile?.maxObservationAgeMs ?? 0)
        || proof!.ptt !== false || proof!.vox !== false) return this.unconfirmed(ticket);
    this.observeRadio(proof!);
    if (automatic && this.explicitRecoveryRequired) return this.unconfirmed(ticket);
    this.unknown = false; this.explicitRecoveryRequired = false; this.stopping = null;
    this.owned = null; this.submitted = null; this.phase = 'rx-locked';
    return { status: 'rx-reported' };
  }

  private unconfirmed(ticket: StopAttempt): TxOutcome {
    if (this.stopping === ticket) { this.stopping = null; this.unknown = true; this.phase = 'stop-unconfirmed'; }
    return { status: 'stop-unconfirmed', reason: 'readback-unavailable' };
  }
  private cancelUnsubmitted(target: TxIntent, reason?: DenialReason, denied = false): TxOutcome {
    if (this.current(target) && !this.owned?.admitted) { this.intent = null; this.owned = null; this.phase = 'rx-locked'; this.closeGate(); }
    return { status: denied || reason ? 'denied' : 'cancelled', ...(reason ? { reason } : {}) };
  }
  private submit(command: TxCommand, current: () => boolean): Promise<Submission> {
    const work = Promise.resolve().then(() => this.effects.submit(command, current)).catch((): Submission => ({ stage: 'unknown' }));
    this.inFlight.add(work);
    return work.finally(() => { this.inFlight.delete(work); });
  }
  private closeGate(): void {
    this.gateOpen = false;
    try { this.effects.gate(false, this.owned?.target ?? null); this.gateFailed = false; }
    catch { this.gateFailed = true; }
  }
  private current(target: TxIntent): boolean { return this.epoch === target.epoch && this.intent === target && this.sameTarget(target, this.owned?.target); }
  private sameTarget(a: TxIntent | null | undefined, b: TxIntent | null | undefined): boolean { return !!a && !!b && a.epoch === b.epoch && a.generation === b.generation && a.path === b.path; }
  private readRequest(epoch: string): RadioReadRequest { return { epoch, queryId: `tx-query-${++this.query}` }; }
  private matchesQuery(r: RadioObservation | null, q: RadioReadRequest): boolean { return !!r && r.epoch === q.epoch && r.queryId === q.queryId; }
  private input(busy = !!this.owned || !!this.stopping): AdmissionInput {
    return { connected: this.epoch !== null, owner: this.owner, epoch: this.epoch, binding: this.binding,
      profile: this.profile, profileConfirmed: this.confirmedProfile, radio: this.radio, audio: this.audio,
      inhibited: this.inhibited, stopUnconfirmed: this.unknown || this.gateFailed, busy, now: this.now() };
  }
}
