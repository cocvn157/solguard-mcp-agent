import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { AuditLedgerEntry } from '../types/solguard.ts';
import { parseLedgerJsonl, serializeLedgerJsonl } from '../engine/hashLedger.ts';
import { createMcpRouter, type JsonRpcRequest } from './handlers.ts';

const LEDGER_FILE_PATH = path.resolve(process.cwd(), '.solguard-ledger.jsonl');

function loadLedgerFromDisk(): AuditLedgerEntry[] {
  try {
    if (!fs.existsSync(LEDGER_FILE_PATH)) return [];
    const raw = fs.readFileSync(LEDGER_FILE_PATH, 'utf8');
    return parseLedgerJsonl(raw);
  } catch {
    return [];
  }
}

function saveLedgerToDisk(entries: AuditLedgerEntry[]): void {
  fs.writeFileSync(LEDGER_FILE_PATH, serializeLedgerJsonl(entries), 'utf8');
}

let inMemoryLedger: AuditLedgerEntry[] = loadLedgerFromDisk();

const handleRpc = createMcpRouter({
  getLedger: () => inMemoryLedger,
  setLedger: (next) => {
    inMemoryLedger = next;
    saveLedgerToDisk(next);
  },
});

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  try {
    const req = JSON.parse(trimmed) as JsonRpcRequest;
    const response = await handleRpc(req);
    if (response !== null) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  } catch (err) {
    const parseErr = {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32700,
        message: err instanceof Error ? err.message : 'Parse error',
      },
    };
    process.stdout.write(`${JSON.stringify(parseErr)}\n`);
  }
});
