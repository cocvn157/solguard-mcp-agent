import type { SolanaMintInspection, TokenProgramStandard } from '../types/solguard.ts';

export const DEFAULT_SOLANA_RPC_URL = 'https://solana-rpc.publicnode.com';
export const SPL_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

const RPC_TIMEOUT_MS = 10_000;

function getRpcEndpoint(): string {
  if (typeof process !== 'undefined' && process.env?.SOLANA_RPC_URL) {
    const custom = process.env.SOLANA_RPC_URL.trim();
    if (custom.length > 0 && !custom.includes('api.mainnet-beta.solana.com')) {
      return custom;
    }
  }
  return DEFAULT_SOLANA_RPC_URL;
}

async function rpcPost<T>(method: string, params: unknown[]): Promise<T> {
  const endpoint = getRpcEndpoint();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`Solana RPC HTTP ${res.status}`);
    }
    const payload = (await res.json()) as {
      result?: T;
      error?: { code: number; message: string };
    };
    if (payload.error) {
      throw new Error(`Solana RPC error ${payload.error.code}: ${payload.error.message}`);
    }
    if (payload.result === undefined) {
      throw new Error('Solana RPC empty result');
    }
    return payload.result;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export async function fetchSolanaSlot(): Promise<number> {
  return rpcPost<number>('getSlot', [{ commitment: 'confirmed' }]);
}

export async function fetchSolBalanceLamports(address: string): Promise<number> {
  const res = await rpcPost<{ value: number }>('getBalance', [address, { commitment: 'confirmed' }]);
  return res.value;
}

interface RawParsedAccountInfo {
  context?: { slot?: number };
  value?: {
    owner?: string;
    data?: {
      program?: string;
      parsed?: {
        type?: string;
        info?: {
          decimals?: number;
          freezeAuthority?: string | null;
          isInitialized?: boolean;
          mintAuthority?: string | null;
          supply?: string;
          extensions?: Array<{
            extension?: string;
            state?: Record<string, unknown>;
          }>;
        };
      };
    };
  } | null;
}

export function parseMintAccountInfoResponse(
  mint: string,
  rpcResponse: RawParsedAccountInfo,
  rpcEndpoint = DEFAULT_SOLANA_RPC_URL,
): SolanaMintInspection {
  const slot = rpcResponse.context?.slot ?? 0;
  const val = rpcResponse.value;

  if (!val) {
    return {
      mint,
      exists: false,
      isInitialized: false,
      programStandard: 'unknown',
      ownerProgram: '',
      decimals: 0,
      supplyRaw: '0',
      supplyUi: 0,
      mintAuthority: null,
      freezeAuthority: null,
      extensions: {
        permanentDelegate: null,
        transferHookProgram: null,
        transferFeeBps: 0,
        maxTransferFeeRaw: null,
        metadataPointer: false,
        nonTransferable: false,
        defaultAccountStateFrozen: false,
      },
      slot,
      rpcEndpoint,
      fetchedAt: new Date().toISOString(),
    };
  }

  const ownerProgram = val.owner ?? '';
  let programStandard: TokenProgramStandard = 'unknown';
  if (mint === WSOL_MINT) {
    programStandard = 'wrapped-sol';
  } else if (ownerProgram === TOKEN_2022_PROGRAM) {
    programStandard = 'token-2022';
  } else if (ownerProgram === SPL_TOKEN_PROGRAM) {
    programStandard = 'spl-token';
  }

  const parsedInfo = val.data?.parsed?.info;
  const decimals = typeof parsedInfo?.decimals === 'number' ? parsedInfo.decimals : 0;
  const supplyRaw = typeof parsedInfo?.supply === 'string' ? parsedInfo.supply : '0';
  const supplyUi = Number(supplyRaw) / Math.pow(10, decimals);

  let permanentDelegate: string | null = null;
  let transferHookProgram: string | null = null;
  let transferFeeBps = 0;
  let maxTransferFeeRaw: string | null = null;
  let metadataPointer = false;
  let nonTransferable = false;
  let defaultAccountStateFrozen = false;

  const extensions = Array.isArray(parsedInfo?.extensions) ? parsedInfo.extensions : [];
  for (const ext of extensions) {
    const extName = ext.extension ?? '';
    const state = ext.state ?? {};

    if (extName === 'permanentDelegate' && typeof state.delegate === 'string') {
      permanentDelegate = state.delegate;
    } else if (extName === 'transferHook' && typeof state.programId === 'string') {
      transferHookProgram = state.programId;
    } else if (extName === 'transferFeeConfig') {
      const newer = state.newerTransferFee as Record<string, unknown> | undefined;
      const older = state.olderTransferFee as Record<string, unknown> | undefined;
      const activeFee = newer ?? older;
      if (activeFee && typeof activeFee.transferFeeBasisPoints === 'number') {
        transferFeeBps = activeFee.transferFeeBasisPoints;
      }
      if (activeFee && activeFee.maximumFee !== undefined) {
        maxTransferFeeRaw = String(activeFee.maximumFee);
      }
    } else if (extName === 'metadataPointer') {
      metadataPointer = true;
    } else if (extName === 'nonTransferable') {
      nonTransferable = true;
    } else if (extName === 'defaultAccountState' && state.accountState === 'frozen') {
      defaultAccountStateFrozen = true;
    }
  }

  return {
    mint,
    exists: true,
    isInitialized: Boolean(parsedInfo?.isInitialized ?? true),
    programStandard,
    ownerProgram,
    decimals,
    supplyRaw,
    supplyUi: Number.isFinite(supplyUi) ? supplyUi : 0,
    mintAuthority: parsedInfo?.mintAuthority ?? null,
    freezeAuthority: parsedInfo?.freezeAuthority ?? null,
    extensions: {
      permanentDelegate,
      transferHookProgram,
      transferFeeBps,
      maxTransferFeeRaw,
      metadataPointer,
      nonTransferable,
      defaultAccountStateFrozen,
    },
    slot,
    rpcEndpoint,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Inspects a Solana mint account via getAccountInfo (jsonParsed) on publicnode RPC.
 * Never calls 403-restricted methods (getTokenLargestAccounts, getTokenAccountsByOwner, getTokenSupply).
 */
export async function inspectSolanaMint(mint: string): Promise<SolanaMintInspection> {
  const endpoint = getRpcEndpoint();
  try {
    const result = await rpcPost<RawParsedAccountInfo>('getAccountInfo', [
      mint,
      { encoding: 'jsonParsed', commitment: 'confirmed' },
    ]);
    return parseMintAccountInfoResponse(mint, result, endpoint);
  } catch (err) {
    return {
      mint,
      exists: false,
      isInitialized: false,
      programStandard: 'unknown',
      ownerProgram: '',
      decimals: 0,
      supplyRaw: '0',
      supplyUi: 0,
      mintAuthority: null,
      freezeAuthority: null,
      extensions: {
        permanentDelegate: null,
        transferHookProgram: null,
        transferFeeBps: 0,
        maxTransferFeeRaw: null,
        metadataPointer: false,
        nonTransferable: false,
        defaultAccountStateFrozen: false,
      },
      slot: 0,
      rpcEndpoint: endpoint,
      fetchedAt: new Date().toISOString(),
      error: err instanceof Error ? err.message : 'RPC inspection failed',
    };
  }
}
