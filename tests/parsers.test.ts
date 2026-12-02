import { describe, expect, it } from 'vitest';
import {
  parseTokenWithPoolsResponse,
  parseTrendingPoolsResponse,
  toNumber,
} from '../src/services/coingecko.ts';
import {
  SPL_TOKEN_PROGRAM,
  TOKEN_2022_PROGRAM,
  WSOL_MINT,
  parseMintAccountInfoResponse,
} from '../src/services/solanaRpc.ts';

describe('CoinGecko / GeckoTerminal Parsers', () => {
  it('parses trending_pools with included base_token cleanly', () => {
    const candidates = parseTrendingPoolsResponse({
      data: [
        {
          id: 'solana_PoolABC',
          type: 'pool',
          attributes: {
            address: 'PoolABC',
            name: 'TEST / SOL',
            base_token_price_usd: '0.125',
            reserve_in_usd: '340000',
            fdv_usd: '1250000',
            volume_usd: { h24: '890000' },
            price_change_percentage: { h24: '14.2' },
            transactions: { h24: { buys: 420, sells: 310 } },
          },
          relationships: {
            base_token: { data: { id: 'solana_MintXYZ', type: 'token' } },
            dex: { data: { id: 'raydium', type: 'dex' } },
          },
        },
      ],
      included: [
        {
          id: 'solana_MintXYZ',
          type: 'token',
          attributes: {
            symbol: 'TEST',
            name: 'Test Token',
            gt_score: 82.5,
          },
        },
      ],
    });

    expect(candidates).toHaveLength(1);
    expect(candidates[0].mint).toBe('MintXYZ');
    expect(candidates[0].symbol).toBe('TEST');
    expect(candidates[0].reserveUsd).toBe(340_000);
    expect(candidates[0].volume24hUsd).toBe(890_000);
    expect(candidates[0].gtScore).toBe(82.5);
  });

  it('parses token + top_pools even when optional /info payload is null', () => {
    const telemetry = parseTokenWithPoolsResponse(
      'MintXYZ',
      {
        data: {
          id: 'solana_MintXYZ',
          type: 'token',
          attributes: {
            symbol: 'TEST',
            name: 'Test Token',
            price_usd: '0.125',
            total_reserve_in_usd: '340000',
            volume_usd: { h24: '890000' },
          },
        },
        included: [
          {
            id: 'solana_PoolABC',
            type: 'pool',
            attributes: {
              address: 'PoolABC',
              name: 'TEST / SOL',
              reserve_in_usd: '340000',
              volume_usd: { h24: '890000' },
              transactions: { h24: { buys: 420, sells: 310 } },
            },
          },
        ],
      },
      null,
    );

    expect(telemetry).not.toBeNull();
    expect(telemetry?.primaryPool?.reserveUsd).toBe(340_000);
    expect(telemetry?.top10HolderPct).toBeNull();
    expect(telemetry?.source).toBe('live');
  });

  it('safely converts numeric strings and rejects invalid numbers', () => {
    expect(toNumber('42.5')).toBe(42.5);
    expect(toNumber(100)).toBe(100);
    expect(toNumber('')).toBeNull();
    expect(toNumber('NaN')).toBeNull();
    expect(toNumber(undefined)).toBeNull();
  });
});

describe('Solana RPC Mint Inspection Parser', () => {
  it('parses Token-2022 permanentDelegate, transferHook, and transferFeeConfig extensions', () => {
    const inspection = parseMintAccountInfoResponse('Token2022Mint', {
      context: { slot: 332_111_222 },
      value: {
        owner: TOKEN_2022_PROGRAM,
        data: {
          parsed: {
            type: 'mint',
            info: {
              decimals: 6,
              isInitialized: true,
              mintAuthority: 'MintAuth111',
              freezeAuthority: 'FreezeAuth111',
              supply: '5000000000',
              extensions: [
                { extension: 'permanentDelegate', state: { delegate: 'PermDel111' } },
                { extension: 'transferHook', state: { programId: 'HookProg111' } },
                {
                  extension: 'transferFeeConfig',
                  state: { newerTransferFee: { transferFeeBasisPoints: 150, maximumFee: 10000 } },
                },
              ],
            },
          },
        },
      },
    });

    expect(inspection.exists).toBe(true);
    expect(inspection.programStandard).toBe('token-2022');
    expect(inspection.extensions.permanentDelegate).toBe('PermDel111');
    expect(inspection.extensions.transferHookProgram).toBe('HookProg111');
    expect(inspection.extensions.transferFeeBps).toBe(150);
    expect(inspection.supplyUi).toBe(5000);
  });

  it('classifies Wrapped SOL and missing mint accounts accurately', () => {
    const wsol = parseMintAccountInfoResponse(WSOL_MINT, {
      context: { slot: 100 },
      value: {
        owner: SPL_TOKEN_PROGRAM,
        data: { parsed: { info: { decimals: 9, supply: '1000000000', isInitialized: true } } },
      },
    });
    expect(wsol.programStandard).toBe('wrapped-sol');

    const missing = parseMintAccountInfoResponse('MissingMint', {
      context: { slot: 101 },
      value: null,
    });
    expect(missing.exists).toBe(false);
    expect(missing.programStandard).toBe('unknown');
  });
});
