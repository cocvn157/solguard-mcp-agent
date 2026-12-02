import { useState } from 'react';
import { X, Copy, Check, KeyRound } from 'lucide-react';
import { setInMemoryCoinGeckoKey } from '../services/coingecko.ts';

interface McpConfigModalProps {
  open: boolean;
  onClose: () => void;
}

const MCP_STDIO_SNIPPET = `{
  "mcpServers": {
    "solguard-mcp": {
      "command": "npx",
      "args": ["tsx", "src/mcp/server.ts"],
      "cwd": "/path/to/solguard-mcp-agent",
      "env": {
        "SOLANA_RPC_URL": "https://solana-rpc.publicnode.com"
      }
    }
  }
}`;

export function McpConfigModal({ open, onClose }: McpConfigModalProps) {
  const [copied, setCopied] = useState(false);
  const [cgKeyInput, setCgKeyInput] = useState('');
  const [keySaved, setKeySaved] = useState(false);

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(MCP_STDIO_SNIPPET);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveKey = () => {
    setInMemoryCoinGeckoKey(cgKeyInput);
    setKeySaved(true);
    setTimeout(() => setKeySaved(false), 1800);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="MCP Server Configuration">
      <div className="modal-card">
        <div className="panel-header">
          <div className="panel-title-wrap">
            <h2 className="panel-title">MCP stdio server configuration</h2>
            <span className="panel-subtitle mono">protocolVersion 2024-11-05</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close modal">
            <X size={14} strokeWidth={1.5} />
            Close
          </button>
        </div>

        <div className="panel-body">
          <p style={{ margin: '0 0 12px', color: 'var(--ink-secondary)', fontSize: 13 }}>
            Connect Claude Desktop, Cursor, or any MCP-compatible Solana agent runtime over stdio.
            All 6 SolGuard tools execute directly against live CoinGecko DEX endpoints and Solana
            Mainnet RPC.
          </p>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 6,
            }}
          >
            <span className="field-label">mcp_config.json</span>
            <button type="button" className="btn btn-sm" onClick={handleCopy}>
              {copied ? <Check size={13} strokeWidth={1.5} /> : <Copy size={13} strokeWidth={1.5} />}
              {copied ? 'Copied' : 'Copy JSON'}
            </button>
          </div>
          <pre className="code-block" style={{ marginBottom: 16 }}>
            {MCP_STDIO_SNIPPET}
          </pre>

          <div style={{ borderTop: '1px solid var(--border-hairline)', paddingTop: 14 }}>
            <div className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <KeyRound size={14} strokeWidth={1.5} />
              Optional CoinGecko Demo API key (in-memory only)
            </div>
            <p style={{ margin: '4px 0 10px', fontSize: 12, color: 'var(--ink-muted)' }}>
              Public CoinGecko and GeckoTerminal endpoints work with zero key. If you supply a
              Demo key here, it stays in RAM for this tab only and is never written to storage.
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="password"
                className="input"
                style={{ flex: 1 }}
                placeholder="CG-..."
                value={cgKeyInput}
                onChange={(e) => setCgKeyInput(e.target.value)}
              />
              <button type="button" className="btn" onClick={handleSaveKey}>
                {keySaved ? 'Applied' : 'Set key'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
