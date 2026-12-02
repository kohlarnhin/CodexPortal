import * as React from 'react';
import { cn } from '../../lib/utils';

interface PageHeaderProps {
  title: React.ReactNode;
  /** 面包屑上级（默认 Codex Portal） */
  parent?: React.ReactNode;
  description?: React.ReactNode;
  /** 标题右侧的附加内容（如状态点与同步说明） */
  badge?: React.ReactNode;
  /** 中间区域（可选，如分段切换控件） */
  center?: React.ReactNode;
  /** 右侧操作区 */
  actions?: React.ReactNode;
  className?: string;
}

/** 设计稿顶栏：面包屑「上级 / 当前页」，同时作为窗口拖拽区；右侧胶囊操作。 */
export function PageHeader({ title, parent = 'Codex Portal', description, badge, center, actions, className }: PageHeaderProps) {
  return (
    <header data-tauri-drag-region className={cn('page-header', className)}>
      <div data-tauri-drag-region className="min-w-0 flex-1">
        <div data-tauri-drag-region className="flex min-w-0 items-center gap-2.5">
          <h2 data-tauri-drag-region className="page-crumb flex items-center select-none">
            <span data-tauri-drag-region className="shrink-0">{parent}</span>
            <i data-tauri-drag-region className="shrink-0" aria-hidden="true">/</i>
            <b data-tauri-drag-region className="truncate" title={typeof title === 'string' ? title : undefined}>{title}</b>
          </h2>
          {badge && <div className="shrink-0 whitespace-nowrap">{badge}</div>}
        </div>
        {description && (
          <p data-tauri-drag-region className="mt-1 text-label text-muted-foreground leading-snug">
            {description}
          </p>
        )}
      </div>
      {center && <div className="no-drag flex min-w-0 items-center">{center}</div>}
      {actions && <div className="no-drag flex min-w-0 items-center gap-[clamp(6px,.8vw,10px)]">{actions}</div>}
    </header>
  );
}

export default PageHeader;
