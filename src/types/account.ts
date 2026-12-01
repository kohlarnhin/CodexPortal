export interface AccountUsageWindow {
  usedPercent: number | null;
  windowMinutes: number | null;
  resetsAt: number | null;
}

export interface AccountUsage {
  primary: AccountUsageWindow | null;
  secondary: AccountUsageWindow | null;
  syncedAt: string;
}

export interface Account {
  id: string;
  accountType: 'chatgpt' | 'openai_api_key';
  authMethod: 'api_key' | 'pat' | 'oauth';
  enabled: boolean;
  name: string;
  authJsonContent: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  planType: 'weekly' | 'monthly';
  usage: AccountUsage | null;
  canRefreshUsage: boolean;
  canActivate: boolean;
  nextRefreshAt?: string | null;
  chatgptPlanType?: string | null;
  hasAccessToken: boolean;
  atExpiresAt: string | null;
  resetCredits: ResetCreditsInfo | null;
}

export interface ResetCredit {
  id?: string | null;
  status?: string | null;
  resetType?: string | null;
  expiresAt?: number | null;
  grantedAt?: number | null;
  redeemedAt?: number | null;
}

export interface ResetCreditsInfo {
  availableCount: number;
  credits: ResetCredit[];
  syncedAt: string;
}

export interface AccountStore {
  activeAccountId: string | null;
  accounts: Account[];
}

export interface ScheduleAccount {
  id: string;
  remainingPercent: number;
  resetsAt: number | null;
  usable: boolean;
}

export interface ScheduleStatus {
  current: ScheduleAccount | null;
  next: ScheduleAccount | null;
  allExhausted: boolean;
  earliestRecoveryAt: number | null;
}

export interface AccountFormData {
  token: string;
  notes: string;
}

export interface TokenInfo {
  email: string;
  chatgptPlanType: string;
}

export interface RtTokenInfo {
  email: string;
  chatgptPlanType?: string | null;
  chatgptAccountId?: string | null;
  chatgptAccountIsFedramp?: boolean | null;
  idToken?: string | null;
  accessToken: string;
  refreshToken: string;
  atExpiresAt: number;
}

export interface SaveRtAccountParams {
  email: string;
  chatgptPlanType?: string | null;
  chatgptAccountId?: string | null;
  chatgptAccountIsFedramp?: boolean | null;
  idToken?: string | null;
  accessToken: string;
  refreshToken: string;
  atExpiresAt: number;
  notes?: string;
}

export interface SaveApiKeyAccountParams {
  id?: string;
  name: string;
  apiKey: string;
  notes?: string;
}

export interface OAuthLoginInfo {
  url: string;
  redirectUri: string;
}

export interface TestMessageResult {
  model: string;
  input: string;
  output: string;
}
