/**
 * Barrel re-export of workspace-scoped automation domain modules
 * (types, settings, portal accounts, card mappings, ordering rules,
 * attempts history, and candidate nomination).
 * Submodules import only from `./automation-types`, never from this barrel.
 */
export * from './automation-types';
export * from './automation-settings';
export * from './automation-accounts';
export * from './automation-mappings';
export * from './automation-rules';
export * from './automation-attempts';
export * from './automation-candidates';
