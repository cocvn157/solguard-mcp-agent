import type {
  AuditLedgerEntry,
  LedgerEntryType,
  LedgerVerificationResult,
  PolicyEvaluationResult,
} from '../types/solguard.ts';
import { canonicalStringify, sha256Hex } from '../utils/crypto.ts';

export const LEDGER_GENESIS_HASH = 'GENESIS';

export class PolicyExecutionBlockedError extends Error {
  public readonly violationCodes: string[];
  public readonly policyDecisionHash: string;

  constructor(evaluation: PolicyEvaluationResult) {
    super(
      `Execution commit rejected by SolGuard fail-closed guardrail (${evaluation.violationCodes.join(', ') || 'DENY'})`,
    );
    this.name = 'PolicyExecutionBlockedError';
    this.violationCodes = evaluation.violationCodes;
    this.policyDecisionHash = evaluation.policyDecisionHash;
  }
}

function buildEntryHashPreimage(entry: Omit<AuditLedgerEntry, 'entryHash'>): string {
  return canonicalStringify({
    index: entry.index,
    timestamp: entry.timestamp,
    entryType: entry.entryType,
    mint: entry.mint,
    symbol: entry.symbol,
    action: entry.action,
    requestedTradeUsd: entry.requestedTradeUsd,
    decision: entry.decision,
    violationCodes: entry.violationCodes,
    policyProfileId: entry.policyProfileId,
    policyDecisionHash: entry.policyDecisionHash,
    prevHash: entry.prevHash,
    note: entry.note,
  });
}

export interface AppendLedgerOptions {
  evaluation: PolicyEvaluationResult;
  action?: 'BUY' | 'SELL' | 'REBALANCE';
  /**
   * When false (default), DENY decisions throw PolicyExecutionBlockedError so agents cannot commit blocked trades.
   * When true, DENY decisions are recorded as BLOCKED_GUARDRAIL audit trace entries.
   */
  recordBlockedTrace?: boolean;
  note?: string;
  timestamp?: string;
}

/**
 * Appends a tamper-evident SHA-256 hash-chained entry to the audit ledger.
 */
export async function appendLedgerDecision(
  existingEntries: AuditLedgerEntry[],
  options: AppendLedgerOptions,
): Promise<{ entries: AuditLedgerEntry[]; appended: AuditLedgerEntry }> {
  const { evaluation, action = 'BUY', recordBlockedTrace = false } = options;

  if (evaluation.decision === 'DENY' && !recordBlockedTrace) {
    throw new PolicyExecutionBlockedError(evaluation);
  }

  const entryType: LedgerEntryType =
    evaluation.decision === 'ALLOW' ? 'SIMULATED_EXECUTION' : 'BLOCKED_GUARDRAIL';

  const index = existingEntries.length;
  const prevHash = index === 0 ? LEDGER_GENESIS_HASH : existingEntries[index - 1].entryHash;
  const timestamp = options.timestamp ?? new Date().toISOString();
  const note =
    options.note ??
    (entryType === 'SIMULATED_EXECUTION'
      ? `Cleared ${action} $${evaluation.requestedTradeUsd} ${evaluation.symbol} (${evaluation.estimatedImpactBps} bps impact)`
      : `Blocked ${action} $${evaluation.requestedTradeUsd} ${evaluation.symbol}: ${evaluation.violationCodes.join(', ')}`);

  const baseEntry: Omit<AuditLedgerEntry, 'entryHash'> = {
    index,
    timestamp,
    entryType,
    mint: evaluation.mint,
    symbol: evaluation.symbol,
    action,
    requestedTradeUsd: evaluation.requestedTradeUsd,
    decision: evaluation.decision,
    violationCodes: [...evaluation.violationCodes],
    policyProfileId: evaluation.policyProfileId,
    policyDecisionHash: evaluation.policyDecisionHash,
    prevHash,
    note,
  };

  const entryHash = await sha256Hex(buildEntryHashPreimage(baseEntry));
  const appended: AuditLedgerEntry = { ...baseEntry, entryHash };
  return {
    entries: [...existingEntries, appended],
    appended,
  };
}

/**
 * Cryptographically verifies every link and payload digest in the SHA-256 ledger chain.
 */
export async function verifyLedgerIntegrity(
  entries: AuditLedgerEntry[],
): Promise<LedgerVerificationResult> {
  let allowCount = 0;
  let denyCount = 0;
  let allowedVolumeUsd = 0;
  let blockedExposureUsd = 0;

  if (entries.length === 0) {
    return {
      valid: true,
      totalEntries: 0,
      allowCount: 0,
      denyCount: 0,
      allowedVolumeUsd: 0,
      blockedExposureUsd: 0,
      headHash: LEDGER_GENESIS_HASH,
      tamperedIndex: null,
    };
  }

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const expectedPrev = i === 0 ? LEDGER_GENESIS_HASH : entries[i - 1].entryHash;

    if (entry.index !== i) {
      return {
        valid: false,
        totalEntries: entries.length,
        allowCount,
        denyCount,
        allowedVolumeUsd,
        blockedExposureUsd,
        headHash: entries[entries.length - 1].entryHash,
        tamperedIndex: i,
        reason: `Index mismatch at position ${i} (found ${entry.index})`,
      };
    }

    if (entry.prevHash !== expectedPrev) {
      return {
        valid: false,
        totalEntries: entries.length,
        allowCount,
        denyCount,
        allowedVolumeUsd,
        blockedExposureUsd,
        headHash: entries[entries.length - 1].entryHash,
        tamperedIndex: i,
        reason: `Broken prevHash link at entry #${i}`,
      };
    }

    if (
      (entry.entryType === 'SIMULATED_EXECUTION' && entry.decision !== 'ALLOW') ||
      (entry.entryType === 'BLOCKED_GUARDRAIL' && entry.decision !== 'DENY')
    ) {
      return {
        valid: false,
        totalEntries: entries.length,
        allowCount,
        denyCount,
        allowedVolumeUsd,
        blockedExposureUsd,
        headHash: entries[entries.length - 1].entryHash,
        tamperedIndex: i,
        reason: `Entry #${i} violates decision-type invariant (${entry.entryType} vs ${entry.decision})`,
      };
    }

    const expectedHash = await sha256Hex(buildEntryHashPreimage(entry));
    if (entry.entryHash !== expectedHash) {
      return {
        valid: false,
        totalEntries: entries.length,
        allowCount,
        denyCount,
        allowedVolumeUsd,
        blockedExposureUsd,
        headHash: entries[entries.length - 1].entryHash,
        tamperedIndex: i,
        reason: `SHA-256 payload digest mismatch at entry #${i}`,
      };
    }

    if (entry.decision === 'ALLOW') {
      allowCount += 1;
      allowedVolumeUsd += entry.requestedTradeUsd;
    } else {
      denyCount += 1;
      blockedExposureUsd += entry.requestedTradeUsd;
    }
  }

  return {
    valid: true,
    totalEntries: entries.length,
    allowCount,
    denyCount,
    allowedVolumeUsd,
    blockedExposureUsd,
    headHash: entries[entries.length - 1].entryHash,
    tamperedIndex: null,
  };
}

export function serializeLedgerJsonl(entries: AuditLedgerEntry[]): string {
  return entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length > 0 ? '\n' : '');
}

export function parseLedgerJsonl(jsonl: string): AuditLedgerEntry[] {
  return jsonl
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as AuditLedgerEntry);
}
