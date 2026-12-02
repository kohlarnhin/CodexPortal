import type { Account } from '../types/account';

const PLAN_LABEL: Record<string, string> = {
  openai_api_key: 'API Key',
  team: 'Team',
  business: 'Business',
  enterprise: 'Enterprise',
  pro: 'Pro',
  plus: 'Plus',
  free: 'Free',
  edu: 'Edu',
};

/** 高阶订阅用玻璃 chip，其余用中性 chip（设计稿 v11）。 */
const GLASS_PLANS = new Set(['pro', 'team', 'business', 'enterprise']);

export function getPlanLabel(planType?: string | null, accountType?: Account['accountType']): string | null {
  const key = accountType === 'openai_api_key' ? accountType : (planType || '').toLowerCase();
  return PLAN_LABEL[key] ?? (planType || null);
}

export default function PlanBadge({ planType, accountType }: { planType?: string | null; accountType?: Account['accountType'] }) {
  const key = accountType === 'openai_api_key' ? accountType : (planType || '').toLowerCase();
  const label = getPlanLabel(planType, accountType);
  if (!label) return null;
  return (
    <span className="dp-chip min-w-0" data-tone={GLASS_PLANS.has(key) ? 'glass' : undefined}>
      <span className="truncate" title={label}>{label}</span>
    </span>
  );
}

const AUTH_LABEL: Record<Account['authMethod'], string> = {
  oauth: 'OAuth',
  pat: 'PAT',
  api_key: '按量计费',
};

/** 认证方式 chip */
export function AuthBadge({ account }: { account: Pick<Account, 'authMethod'> }) {
  return <span className="dp-chip shrink-0">{AUTH_LABEL[account.authMethod] ?? account.authMethod}</span>;
}
