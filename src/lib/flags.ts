// Build-time feature flags for the internal portal.
// quickActions: every v2.1a lab action control (Overview quick actions, service actions, snapshots/rollback, quiet
// mode, silences). OFF until go-live (brian/flynn-homelab#5, plan step 7). PUBLIC_QUICK_ACTIONS=1 at build time turns
// it on for a local preview / UI audit only; the deployed build leaves it unset.
export const FLAGS = { quickActions: import.meta.env.PUBLIC_QUICK_ACTIONS === '1' } as const;
