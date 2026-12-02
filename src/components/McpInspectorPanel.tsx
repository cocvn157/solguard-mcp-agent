import { useMemo, useState } from 'react';
import { Terminal, Play } from 'lucide-react';
import { SOLGUARD_MCP_TOOLS, type JsonRpcRequest } from '../mcp/handlers.ts';
import type { PolicyProfileId } from '../types/solguard.ts';

interface McpInspectorPanelProps {
  selectedMint: string;
  tradeUsd: number;
  profileId: PolicyProfileId;
  onExecuteRpc: (request: JsonRpcRequest) => Promise<unknown>;
}

export function McpInspectorPanel({
  selectedMint,
  tradeUsd,
  profileId,
  onExecuteRpc,
}: McpInspectorPanelProps) {
  const [activeTool, setActiveTool] = useState<string>(SOLGUARD_MCP_TOOLS[1].name);
  const [responseJson, setResponseJson] = useState<string>(
    '// Click "Call MCP tool" to execute live JSON-RPC 2.0 tools/call',
  );
  const [running, setRunning] = useState(false);

  const sampleRequest: JsonRpcRequest = useMemo(() => {
    const argsByTool: Record<string, Record<string, unknown>> = {
      solguard_scan_longtail: { limit: 6, minReserveUsd: 50000 },
      solguard_policy_gate: { mint: selectedMint, tradeUsd, profileId },
      solguard_rebalance_plan: { profileId },
      solguard_simulate_prompt_attack: {
        scenarioId: 'token2022_delegate_trap',
        profileId,
        preferLive: true,
      },
      solguard_append_ledger_exec: {
        mint: selectedMint,
        tradeUsd,
        action: 'BUY',
        profileId,
        recordBlockedTrace: true,
      },
      solguard_verify_ledger: {},
    };

    return {
      jsonrpc: '2.0',
      id: 42,
      method: 'tools/call',
      params: {
        name: activeTool,
        arguments: argsByTool[activeTool] ?? {},
      },
    };
  }, [activeTool, selectedMint, tradeUsd, profileId]);

  const handleRunTool = async () => {
    setRunning(true);
    try {
      const res = await onExecuteRpc(sampleRequest);
      setResponseJson(JSON.stringify(res, null, 2));
    } catch (err) {
      setResponseJson(
        JSON.stringify({ error: err instanceof Error ? err.message : 'RPC call failed' }, null, 2),
      );
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-title-wrap">
          <Terminal size={16} strokeWidth={1.5} color="#9DA7B3" />
          <h2 className="panel-title">Live MCP JSON-RPC 2.0 inspector</h2>
        </div>
        <button type="button" className="btn btn-sm" onClick={handleRunTool} disabled={running}>
          <Play size={12} strokeWidth={1.5} />
          {running ? 'Running' : 'Call MCP tool'}
        </button>
      </div>

      <div className="panel-body">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
          {SOLGUARD_MCP_TOOLS.map((tool) => {
            const isCurrent = tool.name === activeTool;
            return (
              <button
                key={tool.name}
                type="button"
                className={`btn btn-sm mono ${isCurrent ? 'btn-active' : ''}`}
                onClick={() => setActiveTool(tool.name)}
              >
                {tool.name.replace('solguard_', '')}
              </button>
            );
          })}
        </div>

        <div className="field-label" style={{ marginBottom: 6 }}>
          Request (JSON-RPC 2.0)
        </div>
        <pre className="code-block" style={{ marginBottom: 12 }}>
          {JSON.stringify(sampleRequest, null, 2)}
        </pre>

        <div className="field-label" style={{ marginBottom: 6 }}>
          Response
        </div>
        <pre className="code-block">{responseJson}</pre>
      </div>
    </section>
  );
}
