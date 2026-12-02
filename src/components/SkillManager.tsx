import React, { memo, useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { SkillDetail, SkillInfo } from '../types/skill';
import Markdown from './Markdown';
import ConfirmModal from './ConfirmModal';
import Button from './ui/button';
import Input from './ui/input';
import PageHeader from './ui/page-header';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { FolderOpen, LoaderCircle, Plus, Search, Trash2 } from 'lucide-react';

interface SkillCardProps {
  skill: SkillInfo;
  onOpenDetail: (dirName: string) => void;
  onRequestDelete: (dirName: string) => void;
}

/** 字母方块配色（浅色底 + 同色系字），与头像同一套色相。 */
const SKILL_TINTS = [
  { bg: 'var(--usage-primary-track)', fg: '#EA580C' },
  { bg: 'var(--usage-secondary-track)', fg: '#4F46E5' },
  { bg: 'color-mix(in srgb, #10B981 18%, transparent)', fg: '#059669' },
  { bg: 'color-mix(in srgb, #EC4899 16%, transparent)', fg: '#DB2777' },
  { bg: 'color-mix(in srgb, #0EA5E9 16%, transparent)', fg: '#0284C7' },
  { bg: 'color-mix(in srgb, #F59E0B 18%, transparent)', fg: '#D97706' },
];

function tintOf(key: string) {
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  return SKILL_TINTS[hash % SKILL_TINTS.length];
}

const SkillCard = memo(function SkillCard({ skill, onOpenDetail, onRequestDelete }: SkillCardProps) {
  const tint = tintOf(skill.dirName);
  const letter = (skill.name || skill.dirName).trim().charAt(0).toUpperCase() || 'S';
  return (
    <div className="dp-card group relative flex min-h-[clamp(166px,16vw,190px)] min-w-0 flex-col p-[var(--card-inset)] [contain:layout_style]">
      <div className="flex items-start justify-between gap-3">
        <span
          className="grid size-10 shrink-0 place-items-center rounded-[12px] text-[17px] font-[650]"
          style={{ background: tint.bg, color: tint.fg }}
          aria-hidden="true"
        >
          {letter}
        </span>
        <button
          type="button"
          onClick={() => onRequestDelete(skill.dirName)}
          title="删除 Skill"
          aria-label={`删除 Skill ${skill.name}`}
          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 size={14} strokeWidth={2.2} />
        </button>
      </div>
      <div className="mt-3.5 flex min-w-0 items-center gap-2">
        <h3 className="min-w-0 truncate text-[15px] font-semibold text-foreground" title={skill.name}>{skill.name}</h3>
        {skill.isSymlink && <span className="dp-chip shrink-0">链接</span>}
      </div>
      <p className="mt-[5px] line-clamp-2 text-[12.5px] leading-[1.55] [overflow-wrap:anywhere] text-muted-foreground" title={skill.description}>
        {skill.description || '（无描述）'}
      </p>
      <div className="mt-auto flex items-center justify-between gap-3 pt-3 text-[12px] text-[var(--text-3)]">
        <span className="min-w-0 truncate font-mono" title={skill.path}>SKILL.md</span>
        <button type="button" onClick={() => onOpenDetail(skill.dirName)} className="shrink-0 cursor-pointer font-medium hover:text-foreground">
          查看说明
        </button>
      </div>
    </div>
  );
});

const SkillManager: React.FC = () => {
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [addPath, setAddPath] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [deleteName, setDeleteName] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const data = await invoke<SkillInfo[]>('list_skills');
      setSkills(data);
    } catch (err: any) {
      setError(err?.toString() || '加载 Skill 列表失败');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = useCallback(async (name: string) => {
    setDetailLoading(true);
    setError(null);
    try {
      const data = await invoke<SkillDetail>('get_skill_detail', { name });
      setDetail(data);
    } catch (err: any) {
      setError(err?.toString() || '加载 Skill 详情失败');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleOpenDetail = useCallback((dirName: string) => {
    void openDetail(dirName);
  }, [openDetail]);

  const handleRequestDelete = useCallback((dirName: string) => {
    setDeleteName(dirName);
  }, []);

  const handleAdd = async () => {
    const path = addPath.trim();
    if (!path) {
      setAddError('请输入源目录路径');
      return;
    }
    setIsAdding(true);
    setAddError(null);
    try {
      await invoke<SkillInfo>('add_skill', { sourcePath: path });
      setIsAddOpen(false);
      setAddPath('');
      void load();
    } catch (err: any) {
      setAddError(err?.toString() || '添加失败');
    } finally {
      setIsAdding(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteName) return;
    setIsDeleting(true);
    try {
      await invoke('delete_skill', { name: deleteName });
      setDeleteName(null);
      void load();
    } catch (err: any) {
      setError(err?.toString() || '删除失败');
      setDeleteName(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const keyword = query.trim().toLowerCase();
  const visibleSkills = keyword
    ? skills.filter(skill => skill.name.toLowerCase().includes(keyword) || skill.description.toLowerCase().includes(keyword))
    : skills;
  const openAdd = () => {
    setIsAddOpen(true);
    setAddError(null);
    setAddPath('');
  };

  return (
    <div className="page-layout">
      <PageHeader
        parent="Skill"
        title="~/.agents/skills"
        badge={skills.length > 0 && <span className="text-[12.5px] text-muted-foreground tabular-nums">{skills.length} 项</span>}
        actions={
          <>
            {skills.length > 0 && (
              <label className="dp-pill w-[clamp(142px,18vw,200px)] min-w-0 cursor-text justify-start text-[var(--text-3)]">
                <Search size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                <input
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  placeholder="搜索 Skill"
                  aria-label="搜索 Skill"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-[var(--text-3)]"
                />
              </label>
            )}
            <button type="button" className="dp-pill" data-variant="glass" onClick={openAdd}>
              <Plus size={15} strokeWidth={2.2} aria-hidden="true" />
              从目录添加
            </button>
          </>
        }
      />

      {error && (
        <div className="mb-3 shrink-0 px-[var(--workspace-inset-inline)]">
          <div role="alert" className="bento-tip" data-tone="warning">{error}</div>
        </div>
      )}

      <div className="page-scroll flex flex-col">
        {isLoading ? (
          <div className="grid grid-cols-3 gap-[var(--workspace-gap)]">
            {[1, 2, 3].map(i => <div key={i} className="h-[190px] animate-pulse rounded-[24px] bg-[var(--track)]" />)}
          </div>
        ) : (
          <>
            {visibleSkills.length > 0 && (
              <div className="grid grid-cols-3 gap-[var(--workspace-gap)]">
                {visibleSkills.map(skill => (
                  <SkillCard key={skill.dirName} skill={skill} onOpenDetail={handleOpenDetail} onRequestDelete={handleRequestDelete} />
                ))}
              </div>
            )}
            {keyword && visibleSkills.length === 0 ? (
              <div className="bento-empty mt-4 py-12">
                <p className="max-w-full truncate text-[13px] text-muted-foreground" title={query.trim()}>没有匹配「{query.trim()}」的 Skill</p>
              </div>
            ) : (
              <button
                type="button"
                onClick={openAdd}
                className={`flex h-[120px] w-full cursor-pointer items-center justify-center gap-2.5 rounded-[22px] border-[1.5px] border-dashed border-[var(--switch-off)] text-[13.5px] text-muted-foreground transition-colors hover:bg-[var(--hover)] hover:text-foreground ${visibleSkills.length ? 'mt-4' : ''}`}
              >
                <FolderOpen size={18} strokeWidth={1.8} aria-hidden="true" />
                {skills.length === 0 ? '~/.agents/skills 下暂无 Skill · 选择包含 SKILL.md 的目录添加' : '添加包含 SKILL.md 的目录'}
              </button>
            )}
          </>
        )}
      </div>

      {/* 详情弹窗 */}
      <Dialog open={!!detail} onOpenChange={(open) => { if (!open) setDetail(null); }}>
        <DialogContent className="flex max-h-[82vh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 border-b border-[var(--hairline-divider)] px-6 py-4 pr-14">
            <div className="flex items-center gap-2">
              <DialogTitle className="truncate" title={detail?.name}>{detail?.name}</DialogTitle>
              {detail?.isSymlink && (
                <span className="shrink-0 rounded-full bg-[var(--button-fill)] px-2 py-0.5 text-caption font-medium text-muted-foreground">
                  链接
                </span>
              )}
            </div>
            <DialogDescription className="truncate font-mono text-caption">
              {detail?.path} · {detail?.fileCount} 个文件
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            {detail && <Markdown content={detail.content} />}
          </div>
        </DialogContent>
      </Dialog>

      {detailLoading && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[var(--dialog-overlay)]">
          <div className="bento-popup flex items-center gap-2.5 px-5 py-3.5 text-body text-muted-foreground">
            <LoaderCircle className="animate-spin" size={14} strokeWidth={2.5} />
            加载详情中…
          </div>
        </div>
      )}

      {/* 添加弹窗 */}
      <Dialog open={isAddOpen} onOpenChange={(open) => { if (!open && !isAdding) setIsAddOpen(false); }}>
        <DialogContent className="max-w-md gap-4 p-6" showCloseButton={!isAdding}>
          <DialogHeader>
            <DialogTitle>添加 Skill</DialogTitle>
            <DialogDescription>
              输入包含 <code className="font-mono text-foreground">SKILL.md</code> 的本地目录路径，将复制到{' '}
              <code className="font-mono">~/.agents/skills/</code>。
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <Input
              value={addPath}
              onChange={e => {
                setAddPath(e.target.value);
                setAddError(null);
              }}
              placeholder="例如：/Users/you/projects/my-skill"
              className="font-mono text-body"
            />
            {addError && (
              <div className="rounded-[9px] bg-destructive/8 px-3 py-2 text-label text-destructive break-all">
                {addError}
              </div>
            )}
          </div>

          <DialogFooter className="border-t border-[var(--hairline-divider)] pt-3">
            <Button variant="outline" size="sm" onClick={() => setIsAddOpen(false)} disabled={isAdding}>
              取消
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => void handleAdd()}
              disabled={isAdding}
              className="min-w-[84px]"
            >
              {isAdding && <LoaderCircle className="animate-spin" size={12} strokeWidth={2.5} />}
              {isAdding ? '添加中…' : '添加'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmModal
        isOpen={deleteName !== null}
        title="删除 Skill"
        message={`确定删除 Skill "${deleteName}" 吗？将同时删除 ~/.agents/skills/${deleteName} 目录。`}
        confirmDisabled={isDeleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => { if (!isDeleting) setDeleteName(null); }}
      />
    </div>
  );
};

export default SkillManager;
