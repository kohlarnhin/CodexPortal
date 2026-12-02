import { useState, useMemo } from 'react';
import { useConfig, MCPServer, notifyConfigWritten } from '../hooks/useConfig';
import { cn } from '../lib/utils';
import Button from './ui/button';
import Input from './ui/input';
import { ActionTooltip } from './ui/tooltip';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import ToggleSwitch from './ToggleSwitch';
import SegmentedControl from './SegmentedControl';
import ConfirmModal from './ConfirmModal';
import DiffModal, { DiffItem } from './DiffModal';
import { BuiltinMcpCard } from './BuiltinMcpCard';
import { Copy, Globe, PenLine, Plus, RefreshCcw, Search, Terminal, Trash2, X } from 'lucide-react';
import { errorMessage, toast } from './ui/toast';
import PageHeader from './ui/page-header';

const isServerEnabled = (server: MCPServer) => server.enabled !== false;

const FIELDS_REJECTED_BY_STDIO = [
  'url', 'bearer_token', 'bearer_token_env_var', 'http_headers', 'env_http_headers',
  'http_headers_helper', 'oauth', 'oauth_resource', 'auth',
];
const FIELDS_REJECTED_BY_HTTP = ['command', 'args', 'env', 'env_vars', 'cwd', 'bearer_token'];

export default function MCPManager() {
  const { config, saveConfig, isLoading, error } = useConfig();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [copyingKey, setCopyingKey] = useState<string | null>(null);
  const [deleteConfirmKey, setDeleteConfirmKey] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [showDiffModal, setShowDiffModal] = useState(false);
  const [pendingDiffs, setPendingDiffs] = useState<DiffItem[]>([]);
  const [pendingConfig, setPendingConfigState] = useState<any>(null);
  // 预览时一并记住合并基线，确认时用同一对快照合并，避免撤销期间写入的其他改动（如内置 MCP 安装）。
  const [pendingBase, setPendingBase] = useState<any>(null);
  const setPendingConfig = (next: any) => {
    setPendingConfigState(next);
    setPendingBase(next ? config : null);
  };
  const [isSaving, setIsSaving] = useState(false);

  const [formName, setFormName] = useState('');
  const [formType, setFormType] = useState<'stdio' | 'http'>('stdio');
  const [formCommand, setFormCommand] = useState('');
  const [formArgs, setFormArgs] = useState('');
  const [formUrl, setFormUrl] = useState('');
  const [formEnv, setFormEnv] = useState<{ id: number; key: string; value: string }[]>([]);

  const servers = useMemo(() => config?.mcp_servers || {}, [config]);
  const serverKeys = useMemo(() => Object.keys(servers), [servers]);
  const serverName = formName.trim();
  const nameExists = serverName !== editingKey && Object.prototype.hasOwnProperty.call(servers, serverName);

  const activeCount = useMemo(
    () => serverKeys.filter((k) => servers[k] && isServerEnabled(servers[k])).length,
    [serverKeys, servers]
  );
  const legacyDisabledKeys = useMemo(
    () => serverKeys.filter((k) => servers[k]?.disabled === true && isServerEnabled(servers[k])),
    [serverKeys, servers]
  );

  const filteredKeys = useMemo(() => {
    if (!searchQuery.trim()) return serverKeys;
    const q = searchQuery.trim().toLowerCase();
    return serverKeys.filter((key) => {
      const s = servers[key];
      if (!s) return false;
      return (
        key.toLowerCase().includes(q) ||
        (s.url && s.url.toLowerCase().includes(q)) ||
        (s.command && s.command.toLowerCase().includes(q)) ||
        (s.args && s.args.some((a) => a.toLowerCase().includes(q)))
      );
    });
  }, [serverKeys, servers, searchQuery]);

  if (isLoading) {
    return (
      <div className="page-layout">
        <div className="page-header">
          <div className="h-6 w-28 rounded-md bg-[var(--button-fill)] animate-pulse" />
        </div>
        <div className="page-body">
          <div className="grid grid-cols-2 gap-[var(--workspace-gap)]">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-[148px] rounded-[14px] bg-[var(--button-fill)]/70 animate-pulse" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  const handleToggle = (key: string) => {
    if (!config) return;
    const currentServer = servers[key];
    const enabled = isServerEnabled(currentServer);
    const nextServer: MCPServer = { ...currentServer };
    delete nextServer.disabled;
    if (enabled) nextServer.enabled = false;
    else delete nextServer.enabled;
    const newConfig = { ...config, mcp_servers: { ...config.mcp_servers, [key]: nextServer } };

    const diffs: DiffItem[] = [{ key: `mcp_servers.${key}.enabled`, oldVal: enabled, newVal: !enabled }];
    if (currentServer.disabled !== undefined) {
      diffs.push({ key: `mcp_servers.${key}.disabled`, oldVal: currentServer.disabled, newVal: undefined });
    }
    setPendingDiffs(diffs);
    setPendingConfig(newConfig);
    setShowDiffModal(true);
  };

  const applyLegacyDisabled = () => {
    if (!config) return;
    const newConfig = { ...config, mcp_servers: { ...config.mcp_servers } };
    const diffs: DiffItem[] = [];
    for (const key of legacyDisabledKeys) {
      const nextServer: MCPServer = { ...servers[key], enabled: false };
      delete nextServer.disabled;
      newConfig.mcp_servers[key] = nextServer;
      diffs.push(
        { key: `mcp_servers.${key}.enabled`, oldVal: true, newVal: false },
        { key: `mcp_servers.${key}.disabled`, oldVal: true, newVal: undefined },
      );
    }
    setPendingDiffs(diffs);
    setPendingConfig(newConfig);
    setShowDiffModal(true);
  };

  const executeDelete = (key: string) => {
    if (!config) return;
    const newConfig = { ...config, mcp_servers: { ...config.mcp_servers } };
    const oldServer = newConfig.mcp_servers[key];
    delete newConfig.mcp_servers[key];

    setPendingDiffs([{ key: `mcp_servers.${key}`, oldVal: oldServer, newVal: undefined }]);
    setPendingConfig(newConfig);
    setShowDiffModal(true);
  };

  const openAddModal = () => {
    setEditingKey(null);
    setCopyingKey(null);
    setFormName('');
    setFormType('stdio');
    setFormCommand('');
    setFormArgs('');
    setFormUrl('');
    setFormEnv([]);
    setIsModalOpen(true);
  };

  const openServerModal = (key: string, server: MCPServer, mode: 'edit' | 'copy') => {
    setEditingKey(mode === 'edit' ? key : null);
    setCopyingKey(mode === 'copy' ? key : null);
    let name = key;
    if (mode === 'copy') {
      name = `${key}_copy`;
      let suffix = 2;
      while (Object.prototype.hasOwnProperty.call(servers, name)) {
        name = `${key}_copy_${suffix++}`;
      }
    }
    setFormName(name);
    if (server.url) {
      setFormType('http');
      setFormUrl(server.url);
      setFormCommand('');
      setFormArgs('');
      setFormEnv([]);
    } else {
      setFormType('stdio');
      setFormCommand(server.command || '');
      setFormArgs(server.args ? server.args.join('\n') : '');
      const envArr = server.env
        ? Object.entries(server.env).map(([k, v], idx) => ({ id: idx, key: k, value: v }))
        : [];
      setFormEnv(envArr);
      setFormUrl('');
    }
    setIsModalOpen(true);
  };

  const handleSaveModal = async () => {
    if (!serverName || nameExists || !config) return;

    const sourceKey = editingKey ?? copyingKey;
    const sourceServer = sourceKey !== null ? servers[sourceKey] : undefined;
    const newServer: MCPServer = { ...sourceServer };
    if (formType === 'http') {
      if (!formUrl.trim()) return;
      FIELDS_REJECTED_BY_HTTP.forEach((field) => delete newServer[field]);
      newServer.url = formUrl.trim();
    } else {
      if (!formCommand.trim()) return;
      FIELDS_REJECTED_BY_STDIO.forEach((field) => delete newServer[field]);
      newServer.command = formCommand.trim();
      if (!sourceServer || formArgs !== (sourceServer.args?.join('\n') ?? '')) {
        const args = formArgs
          .split('\n')
          .map((a) => a.trim())
          .filter(Boolean);
        if (args.length > 0) newServer.args = args;
        else delete newServer.args;
      }
      const envObj: Record<string, string> = {};
      formEnv.forEach((e) => {
        if (e.key.trim()) envObj[e.key.trim()] = e.value;
      });
      if (Object.keys(envObj).length > 0) newServer.env = envObj;
      else delete newServer.env;
    }

    const newConfig = { ...config, mcp_servers: { ...config.mcp_servers } };
    if (editingKey && editingKey !== serverName) {
      delete newConfig.mcp_servers[editingKey];
    }
    newConfig.mcp_servers[serverName] = newServer;

    const diffs: DiffItem[] = [];
    if (editingKey && editingKey !== serverName) {
      diffs.push({ key: `mcp_servers.${editingKey}`, oldVal: config.mcp_servers?.[editingKey], newVal: undefined });
    }
    diffs.push({ key: `mcp_servers.${serverName}`, oldVal: config.mcp_servers?.[serverName], newVal: newServer });

    setPendingDiffs(diffs);
    setPendingConfig(newConfig);
    setIsModalOpen(false);
    setShowDiffModal(true);
  };

  const confirmSave = async () => {
    if (!pendingConfig || isSaving) return;
    setIsSaving(true);
    try {
      await saveConfig(pendingConfig, pendingBase ?? undefined);
      setShowDiffModal(false);
      setPendingConfig(null);
    } catch (err: any) {
      toast.error(errorMessage(err), { title: 'MCP 配置保存失败' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="page-layout">
      <PageHeader
        parent="MCP"
        title={`${serverKeys.length} 个服务`}
        badge={serverKeys.length > 0 && (
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground tabular-nums">
            <span className="bento-status-dot" data-tone={activeCount > 0 ? 'running' : 'idle'} aria-hidden="true" />
            {activeCount} 个已启用
          </span>
        )}
        actions={
          <>
            {serverKeys.length > 2 && (
              <label className="dp-pill w-[clamp(142px,18vw,200px)] min-w-0 cursor-text justify-start text-[var(--text-3)]">
                <Search size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                <input
                  value={searchQuery}
                  onChange={event => setSearchQuery(event.target.value)}
                  placeholder="搜索名称或命令"
                  aria-label="搜索 MCP 服务器"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-[var(--text-3)]"
                />
              </label>
            )}
            <button type="button" className="dp-pill" data-variant="glass" onClick={openAddModal} disabled={!config} aria-label="新增 MCP 配置">
              <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
              新增 MCP
            </button>
          </>
        }
      />

      <div className="page-scroll">
        <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] items-start gap-[var(--workspace-gap)]">
          <section className="@container dp-card min-w-0" aria-label="MCP 服务">
            {error ? (
              <div role="alert" className="p-[22px] text-[13px]">
                <p className="mb-1 font-semibold text-destructive">读取 Codex 配置失败</p>
                <p className="mb-3 break-words text-muted-foreground">{error}</p>
                <button type="button" className="dp-pill" onClick={notifyConfigWritten}>重新读取本地配置</button>
              </div>
            ) : serverKeys.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="dp-ib mb-3.5 size-11 rounded-[12px]"><Globe size={20} /></div>
                <h3 className="mb-1 text-[14px] font-semibold text-foreground">暂无 MCP 配置</h3>
                <p className="mb-5 text-[12.5px] text-muted-foreground">添加你的第一个 Model Context Protocol 服务器。</p>
                <button type="button" className="dp-pill" data-variant="glass" onClick={openAddModal}>
                  <Plus size={15} strokeWidth={2.2} />新增 MCP
                </button>
              </div>
            ) : filteredKeys.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
                <p className="mb-3 max-w-full truncate text-[13px] text-muted-foreground" title={searchQuery}>未找到包含 &quot;{searchQuery}&quot; 的 MCP 服务器</p>
                <button type="button" className="dp-pill" onClick={() => setSearchQuery('')}>清除搜索</button>
              </div>
            ) : (
              filteredKeys.map(key => {
                const server = servers[key];
                if (!server) return null;
                const isActive = isServerEnabled(server);
                const isHttp = !!server.url;
                const commandDisplay = isHttp ? server.url : [server.command, ...(server.args || [])].filter(Boolean).join(' ');
                const envCount = server.env ? Object.keys(server.env).length : 0;
                return (
                  <div key={key} className="dp-row group min-h-[76px]">
                    <span className={cn('dp-ib transition-opacity', !isActive && 'opacity-55')}>
                      {isHttp ? <Globe size={17} strokeWidth={1.8} /> : <Terminal size={17} strokeWidth={1.8} />}
                    </span>
                    <div className={cn('min-w-0 flex-1 transition-opacity', !isActive && 'opacity-55 group-hover:opacity-85')}>
                      <div className="flex min-w-0 items-center gap-[clamp(4px,1.7cqw,8px)] [&_.dp-chip]:shrink-0 [&_.dp-chip]:px-[clamp(4px,1.65cqw,8px)]">
                        <span className="dp-row-title min-w-0 truncate" title={key}>{key}</span>
                        <span className="dp-chip" data-tone={isHttp ? 'info' : undefined}>{isHttp ? 'HTTP' : 'STDIO'}</span>
                        {envCount > 0 && <span className="dp-chip">{envCount} env</span>}
                        {!isActive && <span className="dp-chip">已停用</span>}
                      </div>
                      <p className="mt-1 truncate font-mono text-[12.5px] text-muted-foreground select-text" title={commandDisplay}>
                        {commandDisplay}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center [&_button]:size-[clamp(23px,5.6cqw,28px)]">
                      <ActionTooltip label="编辑配置">
                        <Button variant="ghost" size="icon-sm" onClick={() => openServerModal(key, server, 'edit')} aria-label="编辑配置">
                          <PenLine size={14} />
                        </Button>
                      </ActionTooltip>
                      <ActionTooltip label="复制配置">
                        <Button type="button" variant="ghost" size="icon-sm" onClick={() => openServerModal(key, server, 'copy')} aria-label={`复制 ${key} 配置`}>
                          <Copy aria-hidden="true" size={14} />
                        </Button>
                      </ActionTooltip>
                      <ActionTooltip label="删除配置">
                        <Button variant="ghost" size="icon-sm" onClick={() => setDeleteConfirmKey(key)} aria-label="删除配置" className="hover:bg-destructive/10 hover:text-destructive">
                          <Trash2 size={14} />
                        </Button>
                      </ActionTooltip>
                    </div>
                    <ToggleSwitch label={`切换启用 ${key}`} checked={isActive} onToggle={() => handleToggle(key)} />
                  </div>
                );
              })
            )}
          </section>

          <div className="flex min-w-0 flex-col gap-[var(--workspace-gap)]">
            <BuiltinMcpCard />
            {legacyDisabledKeys.length > 0 && (
              <section role="status" className="dp-card flex items-center gap-2.5 px-[var(--card-inset)] py-[18px]">
                <span className="dp-ib border-[color-mix(in_srgb,var(--warning)_35%,transparent)] bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] text-warning">
                  <RefreshCcw size={16} strokeWidth={2} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-foreground">发现 {legacyDisabledKeys.length} 处旧版 disabled 字段</div>
                  <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground" title={legacyDisabledKeys.join('、')}>
                    Codex 不识别该字段，{legacyDisabledKeys.join('、')} 实际仍在运行
                  </div>
                </div>
                <button type="button" className="dp-pill h-[30px] shrink-0 px-3 text-[12.5px]" onClick={applyLegacyDisabled}>迁移</button>
              </section>
            )}
          </div>
        </div>
      </div>

      <ConfirmModal
        isOpen={!!deleteConfirmKey}
        title="确认删除 MCP 服务器？"
        message={`确定要删除 "${deleteConfirmKey}" 吗？此操作将从配置中移除该服务器。`}
        onConfirm={() => {
          if (deleteConfirmKey) {
            executeDelete(deleteConfirmKey);
            setDeleteConfirmKey(null);
          }
        }}
        onCancel={() => setDeleteConfirmKey(null)}
      />

      <Dialog
        open={isModalOpen}
        onOpenChange={(open) => {
          if (!open) setIsModalOpen(false);
        }}
      >
        <DialogContent className="flex max-h-[88vh] max-w-[490px] flex-col gap-4 overflow-hidden p-6">
          <DialogHeader>
            <DialogTitle>
              {editingKey ? '编辑 MCP 配置' : copyingKey ? '复制 MCP 配置' : '添加 MCP 配置'}
            </DialogTitle>
            <DialogDescription>
              {editingKey
                ? `修改 ${editingKey} 的服务协议与运行参数配置。`
                : copyingKey
                  ? `复制 ${copyingKey} 的配置，可修改后保存为新的 MCP 服务器。`
                  : '新增一个 Model Context Protocol 服务器。'}
            </DialogDescription>
          </DialogHeader>

          <div className="flex-1 space-y-4 overflow-y-auto pr-1 -mr-1">
            <div>
              <label htmlFor="mcp-server-name" className="mb-1.5 block text-label font-medium text-foreground">
                服务器名称 <span className="text-destructive">*</span>
              </label>
              <Input
                id="mcp-server-name"
                type="text"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="例如: notion, context7, apcp..."
                className="font-mono text-body"
                aria-invalid={nameExists}
                aria-describedby={nameExists ? 'mcp-server-name-error' : undefined}
              />
              {nameExists && (
                <p id="mcp-server-name-error" role="alert" className="mt-1.5 text-label text-destructive">
                  已存在同名 MCP，请使用不同的名称。
                </p>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-label font-medium text-foreground">
                通信协议
              </label>
              <SegmentedControl<'stdio' | 'http'>
                value={formType}
                onChange={setFormType}
                className="w-full [&>button]:flex-1"
                options={[
                  { id: 'stdio', label: 'STDIO (命令行进程)' },
                  { id: 'http', label: 'HTTP (远程 URL)' },
                ]}
              />
            </div>

            {formType === 'http' ? (
              <div>
                <label className="mb-1.5 block text-label font-medium text-foreground">
                  服务 URL <span className="text-destructive">*</span>
                </label>
                <Input
                  type="text"
                  value={formUrl}
                  onChange={(e) => setFormUrl(e.target.value)}
                  placeholder="https://example.com/mcp"
                  className="font-mono text-body"
                />
              </div>
            ) : (
              <>
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-label font-medium text-foreground">
                      执行命令 <span className="text-destructive">*</span>
                    </label>
                    <span className="text-caption text-[var(--label)]">程序可执行文件或脚本</span>
                  </div>
                  <Input
                    type="text"
                    value={formCommand}
                    onChange={(e) => setFormCommand(e.target.value)}
                    placeholder="例如: npx 或 /usr/local/bin/node"
                    className="font-mono text-body"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-label font-medium text-foreground">
                      命令参数 (Args)
                    </label>
                    <span className="text-caption text-[var(--label)]">每行一个参数</span>
                  </div>
                  <textarea
                    value={formArgs}
                    onChange={(e) => setFormArgs(e.target.value)}
                    placeholder="-y&#10;@upstash/context7-mcp@latest"
                    rows={3}
                    className="bento-field w-full resize-none px-3 py-2 font-mono text-body leading-relaxed placeholder:text-[var(--label)]"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <label className="text-label font-medium text-foreground">环境变量 (Env)</label>
                      {formEnv.length > 0 && (
                        <span className="font-mono text-caption text-[var(--label)]">({formEnv.length})</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setFormEnv([...formEnv, { id: Date.now(), key: '', value: '' }])}
                      className="bento-tag text-muted-foreground hover:text-foreground"
                    >
                      <Plus size={11} strokeWidth={2.5} />
                      添加变量
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {formEnv.length === 0 && (
                      <div className="rounded-[10px] border border-dashed border-[var(--hairline-control)] py-2.5 text-center text-label text-[var(--label)]">
                        暂无环境变量配置
                      </div>
                    )}
                    {formEnv.map((env, i) => (
                      <div
                        key={env.id}
                        className="bento-field flex items-center overflow-hidden"
                      >
                        <input
                          type="text"
                          value={env.key}
                          onChange={(e) => {
                            const newEnv = [...formEnv];
                            newEnv[i].key = e.target.value;
                            setFormEnv(newEnv);
                          }}
                          placeholder="KEY (如 API_KEY)"
                          className="w-2/5 bg-transparent px-2.5 py-1.5 font-mono text-label font-medium text-foreground outline-none placeholder:text-[var(--label)]"
                        />
                        <div className="h-4 w-px shrink-0 bg-[var(--hairline-divider)] select-none" />
                        <input
                          type="text"
                          value={env.value}
                          onChange={(e) => {
                            const newEnv = [...formEnv];
                            newEnv[i].value = e.target.value;
                            setFormEnv(newEnv);
                          }}
                          placeholder="VALUE"
                          className="flex-1 bg-transparent px-2.5 py-1.5 font-mono text-label text-foreground outline-none placeholder:text-[var(--label)]"
                        />
                        <button
                          type="button"
                          onClick={() => setFormEnv(formEnv.filter((_, idx) => idx !== i))}
                          className="cursor-pointer px-2.5 py-1.5 text-[var(--label)] transition-colors hover:text-destructive"
                          aria-label="删除此变量"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <DialogFooter className="mt-1 border-t border-[var(--hairline-divider)] pt-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsModalOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={handleSaveModal}
              disabled={
                !serverName || nameExists ||
                (formType === 'http' ? !formUrl.trim() : !formCommand.trim())
              }
              className="min-w-[84px]"
            >
              {copyingKey ? '保存为新 MCP' : '保存配置'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DiffModal
        isOpen={showDiffModal}
        onClose={() => { if (!isSaving) setShowDiffModal(false); }}
        onConfirm={() => void confirmSave()}
        diffs={pendingDiffs}
        confirmDisabled={isSaving}
      />
    </div>
  );
}
