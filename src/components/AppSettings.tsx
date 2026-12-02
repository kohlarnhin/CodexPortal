import React from 'react';
import type { useActivationModel } from '../hooks/useActivationModel';
import { useQuotaQuietHours } from '../hooks/useQuotaQuietHours';
import type { useSystemTray } from '../hooks/useSystemTray';
import type { Appearance } from '../hooks/useAppearance';
import { BUILTIN_MODELS } from '../utils/codexModels';
import ToggleSwitch from './ToggleSwitch';
import ModelSelect from './ModelSelect';
import ModelPricingModal from './ModelPricingModal';
import { useSmartSchedule } from '../hooks/useSmartSchedule';
import { errorMessage, toast } from './ui/toast';
import PageHeader from './ui/page-header';
import { Check, LoaderCircle, Monitor, Moon, Sun, Terminal } from 'lucide-react';

interface AppSettingsProps {
  appearance: Appearance;
  onChangeAppearance: (appearance: Appearance) => void;
  isEmailMaskingEnabled: boolean;
  onToggleEmailMasking: () => void;
  isAutoLaunchEnabled: boolean;
  isAutoLaunchLoading: boolean;
  isAutoLaunchReadOnly: boolean;
  onToggleAutoLaunch: (value: boolean) => void;
  systemTray: ReturnType<typeof useSystemTray>;
  activationModel: ReturnType<typeof useActivationModel>;
  appVersion: string | null;
  updateVersion: string | null;
  onOpenAbout: () => void;
}

const THEME_TILES: Array<{ id: Appearance; label: string; icon: typeof Sun; bg: string; side: string; body: string }> = [
  { id: 'light', label: '浅色', icon: Sun, bg: '#ffffff', side: '#ffffff', body: '#f4f4f5' },
  { id: 'dark', label: '深色', icon: Moon, bg: '#18181B', side: '#27272A', body: '#3F3F46' },
  { id: 'system', label: '跟随系统', icon: Monitor, bg: 'linear-gradient(90deg, #ffffff 50%, #18181B 50%)', side: '#E4E4E7', body: '#A1A1AA' },
];

function SettingLine({ title, description, children }: { title: React.ReactNode; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="dp-row">
      <div className="min-w-0 flex-1">
        <div className="dp-row-title">{title}</div>
        {description && <div className="dp-row-desc">{description}</div>}
      </div>
      {children}
    </div>
  );
}

const AppSettings: React.FC<AppSettingsProps> = ({
  appearance,
  onChangeAppearance,
  isEmailMaskingEnabled,
  onToggleEmailMasking,
  isAutoLaunchEnabled,
  isAutoLaunchLoading,
  isAutoLaunchReadOnly,
  onToggleAutoLaunch,
  systemTray,
  activationModel,
  appVersion,
  updateVersion,
  onOpenAbout,
}) => {
  const smartSchedule = useSmartSchedule();
  const quietHours = useQuotaQuietHours();
  const quietHoursDisabled = quietHours.isLoading || quietHours.isSaving || !quietHours.settings;
  const crossesMidnight = !!quietHours.settings
    && quietHours.settings.startTime > quietHours.settings.endTime;

  return (
    <div className="page-layout overflow-hidden">
      <PageHeader parent="设置" title="应用设置" />

      <div className="page-scroll">
        <div className="grid grid-cols-2 items-start gap-[var(--workspace-gap)]">
          <div className="flex min-w-0 flex-col gap-[var(--workspace-gap)]">
            <section className="@container dp-card p-[var(--card-inset)]" aria-label="外观">
              <div className="text-[15px] font-semibold text-foreground">外观</div>
              <div className="mt-4 grid grid-cols-3 gap-[clamp(6px,2.6cqw,12px)]" role="radiogroup" aria-label="外观主题">
                {THEME_TILES.map(tile => {
                  const selected = appearance === tile.id;
                  return (
                    <button
                      key={tile.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => onChangeAppearance(tile.id)}
                      className={`min-w-0 cursor-pointer rounded-[16px] border p-[clamp(5px,2.5cqw,10px)] text-left transition-shadow ${selected ? 'border-[var(--selected-line)]' : 'border-[var(--pill-line)] hover:bg-[var(--hover)]'}`}
                    >
                      <div className="flex h-[clamp(48px,16cqw,74px)] gap-1.5 rounded-[10px] border border-[var(--pill-line)] p-[clamp(4px,1.8cqw,8px)]" style={{ background: tile.bg }} aria-hidden="true">
                        <span className="w-[26%] rounded-[5px]" style={{ background: tile.side, boxShadow: 'inset 0 0 0 1px rgba(127,127,127,0.12)' }} />
                        <span className="flex-1 rounded-[5px]" style={{ background: tile.body }} />
                      </div>
                      <div className={`mt-2.5 flex min-w-0 items-center gap-1 text-[clamp(11px,3cqw,13px)] text-foreground ${selected ? 'font-semibold' : 'font-medium'}`}>
                        <tile.icon size={14} strokeWidth={2} className="shrink-0" aria-hidden="true" />
                        <span className="truncate" title={tile.label}>{tile.label}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="dp-card" aria-label="通用">
              <div className="dp-card-head pb-1.5"><h3>通用</h3></div>
              <SettingLine title="邮箱脱敏" description="在列表与托盘中隐藏邮箱中段">
                <ToggleSwitch label="邮箱脱敏" checked={isEmailMaskingEnabled} onToggle={onToggleEmailMasking} />
              </SettingLine>
              <SettingLine
                title="开机自启动"
                description={isAutoLaunchReadOnly ? '开发模式下不修改系统登录项' : '登录后在后台运行'}
              >
                <ToggleSwitch
                  label="开机自启动"
                  checked={isAutoLaunchEnabled}
                  disabled={isAutoLaunchLoading || isAutoLaunchReadOnly}
                  onToggle={() => onToggleAutoLaunch(!isAutoLaunchEnabled)}
                />
              </SettingLine>
              <SettingLine title="系统托盘" description="显示当前账号剩余额度，关闭窗口后继续在后台运行">
                <ToggleSwitch
                  label="系统托盘"
                  checked={systemTray.isEnabled}
                  disabled={systemTray.isLoading || systemTray.isSaving}
                  onToggle={() => void systemTray.toggle()}
                />
              </SettingLine>
              {systemTray.error && (
                <p role="alert" className="border-t border-[var(--card-line)] px-[22px] py-2.5 text-[12px] text-destructive">{systemTray.error}</p>
              )}
              <SettingLine title="模型价格" description="内置模型的输入、缓存输入、输出单价与计费倍率">
                <ModelPricingModal />
              </SettingLine>
            </section>
          </div>

          <div className="flex min-w-0 flex-col gap-[var(--workspace-gap)]">
            <section className="dp-card" aria-label="免打扰">
              <div className="dp-card-head pb-1.5">
                <h3>免打扰</h3>
                <ToggleSwitch
                  label="免打扰"
                  checked={quietHours.settings?.enabled ?? false}
                  disabled={quietHoursDisabled}
                  onToggle={() => void quietHours.toggleEnabled()}
                />
              </div>
              <div className="px-[var(--card-inset)] pt-2 pb-[var(--card-inset)]">
                <div className="text-[12.5px] text-muted-foreground">
                  {quietHours.isLoading ? '正在读取免打扰设置…' : '推迟到期的自动额度刷新与窗口激活'}
                </div>
                {quietHours.settings && (
                  <div className={`mt-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-[clamp(5px,.9vw,12px)] ${quietHours.settings.enabled ? '' : 'opacity-50'}`}>
                    <input
                      type="time"
                      step={60}
                      required
                      aria-label="免打扰开始时间"
                      value={quietHours.settings.startTime}
                      disabled={quietHoursDisabled || !quietHours.settings.enabled}
                      onChange={(e) => quietHours.updateSettingsDraft({ startTime: e.target.value })}
                      onBlur={(e) => void quietHours.commitTimeChange({ startTime: e.target.value })}
                      className="dp-pill h-11 w-full min-w-0 rounded-[22px] px-[clamp(5px,.65vw,9px)] text-center text-[clamp(12px,1.4vw,16px)] font-semibold tabular-nums outline-none"
                    />
                    <span className="text-[var(--text-3)]">至</span>
                    <div className="flex min-w-0 items-center gap-1">
                      <input
                        type="time"
                        step={60}
                        required
                        aria-label="免打扰结束时间"
                        value={quietHours.settings.endTime}
                        disabled={quietHoursDisabled || !quietHours.settings.enabled}
                        onChange={(e) => quietHours.updateSettingsDraft({ endTime: e.target.value })}
                        onBlur={(e) => void quietHours.commitTimeChange({ endTime: e.target.value })}
                        className="dp-pill h-11 w-full min-w-0 flex-1 rounded-[22px] px-[clamp(5px,.65vw,9px)] text-center text-[clamp(12px,1.4vw,16px)] font-semibold tabular-nums outline-none"
                      />
                      {crossesMidnight && (
                        <span className="dp-chip shrink-0 px-1.5">次日</span>
                      )}
                    </div>
                  </div>
                )}
                <div className="mt-2.5 min-h-4 text-[12px]">
                  {quietHours.validationError ? (
                    <span role="alert" className="text-destructive">{quietHours.validationError}</span>
                  ) : quietHours.isSaving ? (
                    <span className="inline-flex items-center gap-1 text-muted-foreground"><LoaderCircle size={11} strokeWidth={2.5} className="animate-spin" />保存中…</span>
                  ) : quietHours.showSavedFeedback ? (
                    <span className="inline-flex items-center gap-1 font-medium text-success animate-fade-in"><Check size={12} strokeWidth={2.5} />已保存</span>
                  ) : (
                    <span className="text-[var(--text-3)]">按电脑本地时间每日重复，时段内到期的刷新顺延至结束后 1 分钟</span>
                  )}
                </div>
                {quietHours.error && <p role="alert" className="mt-1 text-[12px] text-destructive">{quietHours.error}</p>}
              </div>
            </section>

            <section className="dp-card" aria-label="额度调度">
              <div className="dp-card-head pb-1.5"><h3>额度调度</h3></div>
              <SettingLine
                title="智能调度"
                description={smartSchedule.enabled === false ? '已关闭 · 可在账号页手动切换账号' : '额度耗尽时自动切换账号；开启后不能手动切换'}
              >
                <ToggleSwitch
                  label="智能调度"
                  checked={smartSchedule.enabled !== false}
                  disabled={smartSchedule.enabled === null || smartSchedule.isSaving}
                  onToggle={() => {
                    void smartSchedule.setSmartSchedule(smartSchedule.enabled === false).catch(error => {
                      toast.error(errorMessage(error, '智能调度设置失败'));
                    });
                  }}
                />
              </SettingLine>
              <div className="dp-row">
                <div className="min-w-0 flex-1">
                  <label htmlFor="activation-model" className="dp-row-title">窗口激活模型</label>
                  <div id="activation-model-hint" className="dp-row-desc">手动与自动激活共用，会消耗少量额度</div>
                </div>
                {activationModel.model !== null ? (
                  <div className="flex min-w-0 shrink-0 basis-[clamp(112px,47%,200px)] items-center gap-2">
                    {activationModel.isSaving && (
                      <span role="status" aria-label="正在保存激活模型" className="shrink-0 text-muted-foreground">
                        <LoaderCircle aria-hidden="true" size={13} className="animate-spin motion-reduce:animate-none" />
                      </span>
                    )}
                    <ModelSelect
                      id="activation-model"
                      describedBy="activation-model-hint"
                      value={activationModel.model}
                      onChange={value => void activationModel.saveModel(value)}
                      models={BUILTIN_MODELS}
                      selectionOnly
                      disabled={activationModel.isSaving}
                      className="min-w-0 flex-1"
                    />
                  </div>
                ) : activationModel.loadError ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <span role="alert" title={activationModel.loadError} className="text-[12px] text-destructive">读取失败</span>
                    <button type="button" className="dp-pill h-8 px-3 text-[12.5px]" onClick={activationModel.retryLoad}>重试</button>
                  </div>
                ) : (
                  <span role="status" className="text-[12px] text-muted-foreground">读取中…</span>
                )}
              </div>
            </section>

            <section className="dp-card flex items-center gap-2.5 px-[var(--card-inset)] py-[18px]" aria-label="版本">
              <span className="dp-glass grid size-9 shrink-0 place-items-center rounded-[11px] text-foreground">
                <Terminal size={17} strokeWidth={2.2} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-foreground" title={appVersion ? `Codex Portal v${appVersion}` : 'Codex Portal'}>Codex Portal {appVersion ? `v${appVersion}` : ''}</div>
                <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground">
                  {updateVersion ? `发现新版本 v${updateVersion}` : '查看版本说明与更新'}
                </div>
              </div>
              <button type="button" className="dp-pill h-8 px-3 text-[12.5px]" data-variant={updateVersion ? 'glass' : undefined} onClick={onOpenAbout}>
                {updateVersion ? '查看更新' : '检查更新'}
              </button>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AppSettings;
